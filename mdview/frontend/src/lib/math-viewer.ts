// v0.4.0 P1-02: pure math viewer helpers (source transport, fit/zoom/pan
// transform, source locating). The component only wires DOM events on top.

export interface MathViewerState {
  zoom: number
  x: number
  y: number
}

export interface Size {
  width: number
  height: number
}

export const MATH_MIN_ZOOM = 0.5
export const MATH_MAX_ZOOM = 12

export function encodeMathSource(source: string): string {
  return encodeURIComponent(source)
}

export function decodeMathSource(raw: string | null | undefined): string {
  if (!raw) return ''
  try {
    return decodeURIComponent(raw)
  } catch {
    return raw
  }
}

export function clampMathZoom(zoom: number): number {
  if (!Number.isFinite(zoom)) return 1
  return Math.min(MATH_MAX_ZOOM, Math.max(MATH_MIN_ZOOM, zoom))
}

export function clampMathState(state: MathViewerState, base: Size, view: Size): MathViewerState {
  const zoom = clampMathZoom(state.zoom)
  const boundX = Math.max(0, (base.width * zoom - view.width) / 2)
  const boundY = Math.max(0, (base.height * zoom - view.height) / 2)
  const x = Number.isFinite(state.x) ? Math.min(boundX, Math.max(-boundX, state.x)) : 0
  const y = Number.isFinite(state.y) ? Math.min(boundY, Math.max(-boundY, state.y)) : 0
  return { zoom, x: x === 0 ? 0 : x, y: y === 0 ? 0 : y }
}

/**
 * Scale that fits the natural formula box inside `view` (never upscaled);
 * zoom 1 is the default "fit" view, so reset returns to the full formula.
 */
export function fitMathScale(natural: Size, view: Size): number {
  if (natural.width <= 0 || natural.height <= 0) return 1
  if (view.width <= 0 || view.height <= 0) return 1
  const fit = Math.min(1, view.width / natural.width, view.height / natural.height)
  if (!Number.isFinite(fit) || fit <= 0) return 1
  return Math.max(0.05, fit)
}

export function zoomMathAt(
  state: MathViewerState,
  targetZoom: number,
  pointer: { x: number; y: number },
  base: Size,
  view: Size,
): MathViewerState {
  const zoom = clampMathZoom(targetZoom)
  const px = pointer.x - view.width / 2
  const py = pointer.y - view.height / 2
  const imageX = (px - state.x) / state.zoom
  const imageY = (py - state.y) / state.zoom
  return clampMathState({ zoom, x: px - imageX * zoom, y: py - imageY * zoom }, base, view)
}

export function panMathBy(
  state: MathViewerState,
  dx: number,
  dy: number,
  base: Size,
  view: Size,
): MathViewerState {
  return clampMathState({ zoom: state.zoom, x: state.x + dx, y: state.y + dy }, base, view)
}

export function toggleMathZoom(
  state: MathViewerState,
  pointer: { x: number; y: number },
  base: Size,
  view: Size,
): MathViewerState {
  if (state.zoom > 1.01) return { zoom: 1, x: 0, y: 0 }
  return zoomMathAt(state, 2, pointer, base, view)
}

export function mathContentTransform(fit: number, state: MathViewerState): string {
  const scale = (Number.isFinite(fit) ? fit : 1) * clampMathZoom(state.zoom)
  return `translate(${state.x}px, ${state.y}px) scale(${scale})`
}

export function mathScalePercent(fit: number, state: MathViewerState): number {
  const scale = (Number.isFinite(fit) ? fit : 1) * clampMathZoom(state.zoom)
  return Math.round(scale * 100)
}

export interface SourceLocation {
  from: number
  to: number
  line: number
  exact: boolean
}

/**
 * Locate a formula's raw source inside the Markdown document. Prefers an exact
 * match of the preserved LaTeX; falls back to the token's source line so the
 * locate action always lands somewhere meaningful.
 */
export function locateMathSource(source: string, raw: string, tokenLine: number, occurrence = 0): SourceLocation {
  const text = source || ''
  const lines = text.split('\n')
  const line = Math.min(lines.length, Math.max(1, Number.isFinite(tokenLine) ? Math.floor(tokenLine) : 1))
  let from = 0
  for (let i = 0; i < line - 1; i++) from += lines[i].length + 1
  const candidates = [raw, raw ? raw.trim() : '']
  for (const candidate of candidates) {
    if (!candidate) continue
    let idx = text.indexOf(candidate, from)
    // Inline tokens share a paragraph line. Skip ordinary prose and earlier copies.
    const inline = '$' + candidate + '$'
    let wrapped = text.indexOf(inline, from)
    for (let i = 0; i < occurrence && wrapped >= 0; i++) {
      wrapped = text.indexOf(inline, wrapped + inline.length)
    }
    if (wrapped >= 0 && (idx < 0 || !text.slice(from, idx).includes('\n') || occurrence > 0)) {
      idx = wrapped + 1
    }
    if (idx >= 0) {
      return {
        from: idx,
        to: idx + candidate.length,
        line: text.slice(0, idx).split('\n').length,
        exact: true,
      }
    }
  }
  return { from, to: from + (lines[line - 1]?.length || 0), line, exact: false }
}
