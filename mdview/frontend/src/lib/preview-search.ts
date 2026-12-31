// v0.4.0 P1-04: rendered-preview search helpers.
//
// Reading-mode search matches visible text inside each block (so a phrase split
// by <strong>/<em> still matches) and wraps the matched ranges in <mark>
// elements. Only a bounded number of marks are created so huge documents do not
// rebuild thousands of DOM nodes on every keystroke.
import {
  MAX_SEARCH_MATCHES,
  compileSearchRegex,
  findMatchesWithRegex,
  type SearchOptions,
  type TextMatch,
} from './search'

export interface PreviewTextNode {
  node: Text
  start: number
  end: number
}

export interface PreviewBlock {
  el: HTMLElement
  text: string
  nodes: PreviewTextNode[]
}

export interface PreviewMatch extends TextMatch {
  blockIndex: number
  globalIndex: number
}

export interface PreviewSearchOutcome {
  matches: PreviewMatch[]
  error: string
  capped: boolean
  blocks: PreviewBlock[]
}

export const MAX_PREVIEW_MARKS = 500

const BLOCK_SELECTOR = 'p,li,h1,h2,h3,h4,h5,h6,td,th,pre,blockquote,figcaption,dt,dd'
const SKIP_SELECTOR =
  'annotation,script,style,noscript,template,mark,.katex-mathml,.copy-btn,.img-error,button,input,select,textarea'

/** Collect visible text per block in DOM order. Call before wrapping marks. */
export function collectPreviewBlocks(root: HTMLElement): PreviewBlock[] {
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, {
    acceptNode(node: Node) {
      const value = node.nodeValue
      if (!value) return NodeFilter.FILTER_REJECT
      const parent = (node as Text).parentElement
      if (!parent || parent.closest(SKIP_SELECTOR)) return NodeFilter.FILTER_REJECT
      return NodeFilter.FILTER_ACCEPT
    },
  })
  const byEl = new Map<HTMLElement, PreviewBlock>()
  const blocks: PreviewBlock[] = []
  let n: Node | null
  while ((n = walker.nextNode())) {
    const textNode = n as Text
    const parent = textNode.parentElement
    if (!parent) continue
    let blockEl = parent.closest<HTMLElement>(BLOCK_SELECTOR)
    if (!blockEl || !root.contains(blockEl)) {
      const top = parent.closest<HTMLElement>('[data-source-line]')
      blockEl = top || (root.contains(parent) ? parent : root)
    }
    let block = byEl.get(blockEl)
    if (!block) {
      block = { el: blockEl, text: '', nodes: [] }
      byEl.set(blockEl, block)
      blocks.push(block)
    }
    const value = textNode.nodeValue || ''
    const start = block.text.length
    block.text += value
    block.nodes.push({ node: textNode, start, end: start + value.length })
  }
  return blocks
}

export function findPreviewMatches(
  blocks: PreviewBlock[],
  query: string,
  options: SearchOptions,
  limit = MAX_SEARCH_MATCHES,
): PreviewSearchOutcome {
  if (!query) return { matches: [], error: '', capped: false, blocks }
  const compiled = compileSearchRegex(query, options)
  if (!compiled.ok) {
    return { matches: [], error: compiled.error, capped: false, blocks }
  }
  const matches: PreviewMatch[] = []
  let capped = false
  for (let bi = 0; bi < blocks.length; bi++) {
    const remaining = limit - matches.length
    if (remaining <= 0) {
      capped = true
      break
    }
    const out = findMatchesWithRegex(blocks[bi].text, compiled.regex, remaining + 1)
    if (out.capped) capped = true
    const take = Math.min(out.matches.length, limit - matches.length)
    if (out.matches.length > take) capped = true
    for (let i = 0; i < take; i++) {
      matches.push({ ...out.matches[i], blockIndex: bi, globalIndex: matches.length })
    }
  }
  return { matches, error: '', capped, blocks }
}

/** Same block texts, but matching runs through an externally computed regex
 *  (used by the async regex worker on the main thread). */
export function mapBlockMatchResults(
  blocks: PreviewBlock[],
  perBlock: { matches: TextMatch[]; capped: boolean }[],
  limit = MAX_SEARCH_MATCHES,
  error = '',
): PreviewSearchOutcome {
  const matches: PreviewMatch[] = []
  let capped = false
  for (let bi = 0; bi < blocks.length && bi < perBlock.length; bi++) {
    const res = perBlock[bi]
    if (res.capped) capped = true
    for (const m of res.matches) {
      if (matches.length >= limit) {
        capped = true
        break
      }
      matches.push({ ...m, blockIndex: bi, globalIndex: matches.length })
    }
    if (matches.length >= limit) break
  }
  return { matches, error: '', capped, blocks }
}

// The incremental renderer replaces edited groups and retains untouched ones.
const painted = new WeakMap<Element, { query: string; sensitive: boolean; count: number; limit: number }>()

export function highlightGroups(root: HTMLElement, query: string, opts: SearchOptions) {
  let remaining = MAX_PREVIEW_MARKS
  for (const group of Array.from(root.children) as HTMLElement[]) {
    const old = painted.get(group)
    if (old && old.query === query && old.sensitive === opts.caseSensitive && old.limit === remaining) {
      remaining -= old.count
      continue
    }
    clearPreviewHighlights(group)
    const count = remaining ? applyPreviewHighlights(group,
      findPreviewMatches(collectPreviewBlocks(group), query, opts, remaining), -1, remaining) : 0
    painted.set(group, {query, sensitive:opts.caseSensitive, count, limit:remaining})
    remaining -= count
  }
}

export function clearPreviewHighlights(root: HTMLElement | null): void {
  if (!root) return
  if (!root.classList.contains('preview-group')) {
    root.querySelectorAll('.preview-group').forEach(group => painted.delete(group))
  }
  root.querySelectorAll('mark.find-hit').forEach((mark) => {
    const parent = mark.parentNode
    if (!parent) return
    while (mark.firstChild) parent.insertBefore(mark.firstChild, mark)
    mark.remove()
    parent.normalize()
  })
}

function locateTextOffset(block: PreviewBlock, offset: number, isEnd: boolean): { node: Text; offset: number } | null {
  if (!block.nodes.length) return null
  for (let i = 0; i < block.nodes.length; i++) {
    const entry = block.nodes[i]
    if (isEnd) {
      if (offset <= entry.end || i === block.nodes.length - 1) {
        if (offset >= entry.start && offset <= entry.end) {
          return { node: entry.node, offset: offset - entry.start }
        }
      }
    } else if (offset >= entry.start && offset < entry.end) {
      return { node: entry.node, offset: offset - entry.start }
    }
  }
  return null
}

/** Wrap up to MAX_PREVIEW_MARKS matches; returns the number of marks created. */
export function applyPreviewHighlights(
  root: HTMLElement,
  outcome: PreviewSearchOutcome,
  currentIndex: number,
  markLimit = MAX_PREVIEW_MARKS,
): number {
  clearPreviewHighlights(root)
  if (!outcome.matches.length) return 0
  const first = currentIndex >= markLimit ? Math.max(0, currentIndex - Math.floor(markLimit / 2)) : 0
  const endIndex = Math.min(outcome.matches.length, first + markLimit)
  // Apply in reverse document order so earlier stored nodes/offsets stay valid.
  let created = 0
  for (let i = endIndex - 1; i >= first; i--) {
    const match = outcome.matches[i]
    const block = outcome.blocks[match.blockIndex]
    if (!block) continue
    const start = locateTextOffset(block, match.from, false)
    const end = locateTextOffset(block, match.to, true)
    if (!start || !end) continue
    if (!start.node.isConnected || !end.node.isConnected) continue
    try {
      const range = document.createRange()
      range.setStart(start.node, start.offset)
      range.setEnd(end.node, end.offset)
      const mark = document.createElement('mark')
      mark.className = i === currentIndex ? 'find-hit find-current' : 'find-hit'
      mark.dataset.findIndex = String(i)
      const frag = range.extractContents()
      mark.appendChild(frag)
      range.insertNode(mark)
      created++
    } catch {
      // Live DOM can shift between renders; a missed mark is safe (count stays).
    }
  }
  return created
}

/** Repaint current-match classes without rebuilding marks. */
export function markPreviewCurrent(root: HTMLElement, currentIndex: number): boolean {
  const marks = Array.from(root.querySelectorAll<HTMLElement>('mark.find-hit'))
  if (!marks.length) return false
  let current: HTMLElement | null = null
  for (const mark of marks) {
    const isCurrent = mark.dataset.findIndex === String(currentIndex)
    mark.classList.toggle('find-current', isCurrent)
    if (isCurrent) current = mark
  }
  if (current) {
    current.scrollIntoView({ block: 'center' })
    return true
  }
  return false
}

/** Fallback scroll target when the current match is past the mark cap. */
export function scrollPreviewMatchTarget(outcome: PreviewSearchOutcome, index: number): boolean {
  const match = outcome.matches[index]
  if (!match) return false
  const block = outcome.blocks[match.blockIndex]
  if (!block) return false
  block.el.scrollIntoView({ block: 'center' })
  return true
}
