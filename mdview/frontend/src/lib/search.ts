// v0.4.0 P1-04: pure find/replace engine shared by the editor and preview
// search paths. Zero-length matches are skipped so patterns such as `a*` or
// `^` can never loop forever or spray insertions during "replace all".

export interface SearchOptions {
  caseSensitive: boolean
  regex: boolean
}

export interface TextMatch {
  from: number
  to: number
  text: string
  groups: string[]
}

export interface SearchOutcome {
  matches: TextMatch[]
  error: string
  capped: boolean
}

export const MAX_SEARCH_MATCHES = 10000

export type CompiledSearch =
  | { ok: true; regex: RegExp }
  | { ok: false; error: string }

function escapeRegex(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

export function compileSearchRegex(query: string, options: SearchOptions): CompiledSearch {
  if (!query) return { ok: false, error: '' }
  const source = options.regex ? query : escapeRegex(query)
  const flags = 'g' + (options.caseSensitive ? '' : 'i') + 'm'
  try {
    return { ok: true, regex: new RegExp(source, flags) }
  } catch (e: unknown) {
    const message = e instanceof Error ? e.message : String(e)
    return { ok: false, error: `正则表达式无效：${message}` }
  }
}

export function findMatchesWithRegex(
  text: string,
  regex: RegExp,
  limit = MAX_SEARCH_MATCHES,
): { matches: TextMatch[]; capped: boolean } {
  const matches: TextMatch[] = []
  let capped = false
  let guard = 0
  const guardLimit = Math.max(limit * 4, 1000) + text.length
  regex.lastIndex = 0
  while (true) {
    const m = regex.exec(text)
    if (!m) break
    if (++guard > guardLimit) {
      capped = true
      break
    }
    if (m[0].length === 0) {
      // Skip zero-length matches but always advance so `^`, `$`, `a*` end.
      const nextIndex = regex.lastIndex + 1
      if (nextIndex > text.length) break
      regex.lastIndex = nextIndex
      continue
    }
    if (matches.length >= limit) {
      capped = true
      break
    }
    matches.push({
      from: m.index,
      to: m.index + m[0].length,
      text: m[0],
      groups: m.slice(1).map((g) => g ?? ''),
    })
    if (regex.lastIndex <= m.index) regex.lastIndex = m.index + 1
  }
  regex.lastIndex = 0
  return { matches, capped }
}

export function findMatchesInText(
  text: string,
  query: string,
  options: SearchOptions,
  limit = MAX_SEARCH_MATCHES,
): SearchOutcome {
  if (!query) return { matches: [], error: '', capped: false }
  const compiled = compileSearchRegex(query, options)
  if (!compiled.ok) return { matches: [], error: compiled.error, capped: false }
  const { matches, capped } = findMatchesWithRegex(text, compiled.regex, limit)
  return { matches, error: '', capped }
}

export function expandReplacement(
  template: string,
  match: Pick<TextMatch, 'text' | 'groups'>,
  regexMode: boolean,
): string {
  if (!regexMode) return template
  let out = ''
  for (let i = 0; i < template.length; i++) {
    const ch = template[i]
    if (ch !== '$' || i + 1 >= template.length) {
      out += ch
      continue
    }
    const next = template[i + 1]
    if (next === '$') {
      out += '$'
      i++
      continue
    }
    if (next === '&') {
      out += match.text
      i++
      continue
    }
    if (next >= '0' && next <= '9') {
      let digits = next
      if (i + 2 < template.length && template[i + 2] >= '0' && template[i + 2] <= '9') {
        digits += template[i + 2]
      }
      const groupIndex = Number(digits)
      if (groupIndex > 0) {
        const value = match.groups[groupIndex - 1]
        if (value !== undefined) {
          out += value
          i += digits.length
          continue
        }
      }
      // Unknown / out-of-range group: keep `$n` literally.
    }
    out += ch
  }
  return out
}

export interface ReplaceEdit {
  from: number
  to: number
  insert: string
}

export function replacementEdits(
  matches: TextMatch[],
  replacement: string,
  regexMode: boolean,
): ReplaceEdit[] {
  return matches
    .filter((m) => m.to > m.from)
    .map((m) => ({
      from: m.from,
      to: m.to,
      insert: expandReplacement(replacement, m, regexMode),
    }))
}

export function replaceSingleText(
  text: string,
  match: TextMatch,
  replacement: string,
  regexMode: boolean,
): string {
  if (match.to <= match.from) return text
  return (
    text.slice(0, match.from) +
    expandReplacement(replacement, match, regexMode) +
    text.slice(match.to)
  )
}

export function replaceAllText(
  text: string,
  matches: TextMatch[],
  replacement: string,
  regexMode: boolean,
): string {
  const edits = replacementEdits(matches, replacement, regexMode)
  if (!edits.length) return text
  let out = ''
  let cursor = 0
  for (const edit of edits) {
    if (edit.from < cursor) continue
    out += text.slice(cursor, edit.from) + edit.insert
    cursor = edit.to
  }
  return out + text.slice(cursor)
}

export type SearchScopeMode = 'preview' | 'edit' | 'split'

/** Search scope differs by mode: preview searches rendered text, edit/split source. */
export function searchScope(mode: SearchScopeMode): 'rendered' | 'source' {
  return mode === 'preview' ? 'rendered' : 'source'
}

export function replaceAllowed(mode: SearchScopeMode, readonly: boolean): boolean {
  return mode !== 'preview' && !readonly
}

export function replaceBlockedReason(mode: SearchScopeMode, readonly: boolean): string {
  if (mode === 'preview') return '替换作用于源码：请切换到编辑或分屏模式'
  if (readonly) return '只读文档不可直接替换，请使用另存为'
  return ''
}
