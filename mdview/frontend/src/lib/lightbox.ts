// Image viewer transform math (v0.3.1): zoom around a pointer, clamp panning
// so the image edges can be reached but never leave a gap, and original-size
// (1:1 pixel) zoom. Pure functions so wheel/pinch/double-tap behaviour is
// testable without a browser.

export interface LightboxState {
  zoom: number
  x: number
  y: number
}

export interface Size {
  width: number
  height: number
}

export const LIGHTBOX_MIN_ZOOM = 1
export const LIGHTBOX_MAX_ZOOM = 8
export const LIGHTBOX_DOUBLE_ZOOM = 2

export function clampLightboxZoom(zoom: number): number {
  if (!Number.isFinite(zoom)) return LIGHTBOX_MIN_ZOOM
  return Math.min(LIGHTBOX_MAX_ZOOM, Math.max(LIGHTBOX_MIN_ZOOM, zoom))
}

export function clampLightboxState(state: LightboxState, base: Size, view: Size): LightboxState {
  const zoom = clampLightboxZoom(state.zoom)
  const boundX = Math.max(0, (base.width * zoom - view.width) / 2)
  const boundY = Math.max(0, (base.height * zoom - view.height) / 2)
  const x = Number.isFinite(state.x) ? Math.min(boundX, Math.max(-boundX, state.x)) : 0
  const y = Number.isFinite(state.y) ? Math.min(boundY, Math.max(-boundY, state.y)) : 0
  return { zoom, x: x === 0 ? 0 : x, y: y === 0 ? 0 : y }
}

/**
 * Zoom to `targetZoom` keeping the image point under `pointer` (viewport
 * coordinates) fixed, then clamp so the image can be dragged exactly to its
 * edges. `state.x/y` are offsets of the image centre from the viewport centre.
 */
export function zoomLightboxAt(
  state: LightboxState,
  targetZoom: number,
  pointer: { x: number; y: number },
  base: Size,
  view: Size,
): LightboxState {
  const zoom = clampLightboxZoom(targetZoom)
  const px = pointer.x - view.width / 2
  const py = pointer.y - view.height / 2
  const imageX = (px - state.x) / state.zoom
  const imageY = (py - state.y) / state.zoom
  return clampLightboxState(
    { zoom, x: px - imageX * zoom, y: py - imageY * zoom },
    base,
    view,
  )
}

export function panLightboxBy(state: LightboxState, dx: number, dy: number, base: Size, view: Size): LightboxState {
  return clampLightboxState({ zoom: state.zoom, x: state.x + dx, y: state.y + dy }, base, view)
}

/** Double-click / double-tap: toggle between fit (1x) and 2x around the tap. */
export function toggleLightboxZoom(
  state: LightboxState,
  pointer: { x: number; y: number },
  base: Size,
  view: Size,
): LightboxState {
  if (state.zoom > 1.01) return { zoom: 1, x: 0, y: 0 }
  return zoomLightboxAt(state, LIGHTBOX_DOUBLE_ZOOM, pointer, base, view)
}

/** Zoom factor that displays the image at its natural 1:1 pixel size. */
export function originalLightboxZoom(natural: Size, base: Size): number {
  if (base.width <= 0 || natural.width <= 0) return 1
  return clampLightboxZoom(natural.width / base.width)
}

/** Wheel delta -> multiplicative zoom factor (smooth, direction-correct). */
export function wheelZoomFactor(deltaY: number): number {
  if (!Number.isFinite(deltaY)) return 1
  return Math.exp(-deltaY * 0.0015)
}
