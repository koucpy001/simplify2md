// v0.4.0 P1-03: pure helpers for the image gallery viewer (index navigation,
// rotation bounds, save-as naming). Zoom/pan math stays in lightbox.ts.

export type Rotation = 0 | 90 | 180 | 270

export interface ViewerSize {
  width: number
  height: number
}

export interface GalleryItem {
  /** Markdown src exactly as referenced by the document. */
  src: string
  alt: string
  local: boolean
  /** File size in bytes when the host reported one. */
  size?: number | null
}

export function nextGalleryIndex(current: number, total: number, delta: number): number {
  if (!Number.isFinite(total) || total <= 0) return 0
  const count = Math.trunc(total)
  const cur = Math.min(count - 1, Math.max(0, Number.isFinite(current) ? Math.trunc(current) : 0))
  return Math.min(count - 1, Math.max(0, cur + delta))
}

export function rotateClockwise(rotation: Rotation): Rotation {
  return (((rotation + 90) % 360) + 360) % 360 as Rotation
}

export function rotateCounterClockwise(rotation: Rotation): Rotation {
  return (((rotation - 90) % 360) + 360) % 360 as Rotation
}

/** Bounding box of the unrotated base size after rotating by a multiple of 90°. */
export function rotatedViewerSize(base: ViewerSize, rotation: Rotation): ViewerSize {
  if (rotation === 90 || rotation === 270) {
    return { width: base.height, height: base.width }
  }
  return { width: base.width, height: base.height }
}

export function imageRotationTransform(
  state: { zoom: number; x: number; y: number },
  rotation: Rotation,
): string {
  return `translate(${state.x}px, ${state.y}px) rotate(${rotation}deg) scale(${state.zoom})`
}

/** Default file name for "save image as": basename of src, sanitized. */
export function imageSaveName(src: string, index: number): string {
  let raw = (src || '').split('#')[0].split('?')[0]
  try {
    raw = decodeURIComponent(raw)
  } catch {
    /* keep raw */
  }
  let base = raw.split(/[\\/]/).pop() || ''
  base = base.replace(/[\\/:*?"<>|\u0000-\u001f]/g, '_').trim()
  if (!base || base === '.' || base === '..') base = `image-${index + 1}.png`
  return base
}

/** True for local document images (the only ones Save/Reveal may operate on). */
export function isLocalImageSrc(src: string): boolean {
  const s = (src || '').trim()
  if (!s) return false
  return !/^(https?:|data:|blob:)/i.test(s)
}
