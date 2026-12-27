// Per-document reading positions (v0.3.1).
//
// An anchor is expressed in document coordinates, never raw pixels: the source
// line of the block at the viewport top (data-source-line), its child index as
// a fallback, and the fraction of that block scrolled past. That survives
// rotation, font-size/width changes and a later session where the old Element
// reference no longer exists.

export interface ReadingAnchor {
  line: number
  index: number
  fraction: number
}

export type ReadingPositionMap = Record<string, ReadingAnchor>

export const READING_POSITIONS_STORAGE_KEY = 'mdview.readingPositions'
export const MAX_READING_POSITIONS = 100

export function positionKey(filePath: string): string {
  return filePath || 'untitled'
}

function sanitizeAnchor(raw: unknown): ReadingAnchor | null {
  if (!raw || typeof raw !== 'object') return null
  const src = raw as Record<string, unknown>
  const line = typeof src.line === 'number' && Number.isFinite(src.line) ? Math.max(0, Math.trunc(src.line)) : 0
  const index = typeof src.index === 'number' && Number.isFinite(src.index) ? Math.max(0, Math.trunc(src.index)) : 0
  const fraction =
    typeof src.fraction === 'number' && Number.isFinite(src.fraction)
      ? Math.min(4, Math.max(-4, src.fraction))
      : 0
  return { line, index, fraction }
}

export function parseReadingPositions(raw: string | null): ReadingPositionMap {
  if (!raw) return {}
  let parsed: unknown
  try {
    parsed = JSON.parse(raw)
  } catch {
    return {}
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {}
  const out: ReadingPositionMap = {}
  for (const [key, value] of Object.entries(parsed as Record<string, unknown>)) {
    const anchor = sanitizeAnchor(value)
    if (anchor) out[key] = anchor
  }
  return out
}

export function serializeReadingPositions(map: ReadingPositionMap): string {
  return JSON.stringify(map)
}

export function getReadingPosition(map: ReadingPositionMap, key: string): ReadingAnchor | null {
  return map[key] || null
}

/** Insert/refresh one document, keeping insertion order as LRU and bounding size. */
export function putReadingPosition(
  map: ReadingPositionMap,
  key: string,
  anchor: ReadingAnchor,
  cap: number = MAX_READING_POSITIONS,
): ReadingPositionMap {
  const next: ReadingPositionMap = { ...map }
  delete next[key]
  next[key] = sanitizeAnchor(anchor) || { line: 0, index: 0, fraction: 0 }
  const keys = Object.keys(next)
  while (keys.length > cap) {
    const oldest = keys.shift()
    if (oldest !== undefined) delete next[oldest]
  }
  return next
}

export function moveReadingPosition(map: ReadingPositionMap, oldKey: string, newKey: string): ReadingPositionMap {
  if (oldKey === newKey || !map[oldKey]) return map
  const anchor = map[oldKey]
  const next = putReadingPosition(map, newKey, anchor)
  delete next[oldKey]
  return next
}

/**
 * Choose the child block closest to a stored anchor. Source-line anchors are
 * preferred (they follow edits and reflow); the index is only a fallback.
 */
export function pickAnchorIndex(lines: number[], anchor: ReadingAnchor): number {
  if (!lines.length) return -1
  if (anchor.line > 0) {
    let before = -1
    let after = -1
    for (let i = 0; i < lines.length; i++) {
      const line = lines[i]
      if (line <= 0) continue
      if (line <= anchor.line) before = i
      else if (after < 0) after = i
    }
    if (before >= 0) return before
    if (after >= 0) return after
  }
  const idx = Math.max(0, Math.trunc(anchor.index))
  return Math.min(lines.length - 1, idx)
}
