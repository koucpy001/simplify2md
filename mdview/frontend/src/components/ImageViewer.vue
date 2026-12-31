<script lang="ts" setup>
import { computed, nextTick, onMounted, ref, watch } from 'vue'
import {
  clampLightboxState,
  clampLightboxZoom,
  originalLightboxZoom,
  panLightboxBy,
  toggleLightboxZoom,
  wheelZoomFactor,
  zoomLightboxAt,
  type LightboxState,
} from '../lib/lightbox'
import {
  imageRotationTransform,
  rotateClockwise,
  rotateCounterClockwise,
  rotatedViewerSize,
  type Rotation,
} from '../lib/image-viewer'
import { formatFileSize } from '../lib/file-safety'

export interface ImageViewerItem {
  src: string
  alt: string
  local: boolean
  size?: number | null
}

const props = defineProps<{
  items: ImageViewerItem[]
  index: number
  url: string
  loading: boolean
  error: string
  canReveal: boolean
}>()

const emit = defineEmits<{
  (e: 'close'): void
  (e: 'prev'): void
  (e: 'next'): void
  (e: 'retry'): void
  (e: 'notice', message: string): void
  (e: 'save'): void
  (e: 'reveal'): void
}>()

const imgEl = ref<HTMLImageElement | null>(null)
const closeBtn = ref<HTMLButtonElement | null>(null)
const state = ref<LightboxState>({ zoom: 1, x: 0, y: 0 })
const rotation = ref<Rotation>(0)
const base = ref({ width: 0, height: 0 })
const natural = ref({ width: 0, height: 0 })
const decodeFailed = ref(false)
let pointers = new Map<number, { x: number; y: number }>()
let drag: { x: number; y: number; state: LightboxState } | null = null
let pinch: { dist: number; state: LightboxState; mid: { x: number; y: number } } | null = null
let lastTap = { t: 0, x: 0, y: 0 }
let touchHandledAt = 0
let gestureStart: { x: number; y: number; pointerType: string; id: number } | null = null
let moved = false
let pinchUsed = false

const currentItem = computed<ImageViewerItem | null>(() => props.items[props.index] || null)
const hasPrev = computed(() => props.index > 0)
const hasNext = computed(() => props.index < props.items.length - 1)
const showImage = computed(() => Boolean(props.url) && !props.error && !decodeFailed.value)
const isReady = computed(() => showImage.value && !props.loading)
const rotatedBase = computed(() => rotatedViewerSize(base.value, rotation.value))
const imageStyle = computed(() => imageRotationTransform(state.value, rotation.value))
const lightboxPct = computed(() => {
  const bw = base.value.width
  const nw = natural.value.width
  const zoom = state.value.zoom
  if (!bw || !nw) return Math.round(zoom * 100)
  return Math.round(((zoom * bw) / nw) * 100)
})
const resolutionLabel = computed(() => {
  if (!natural.value.width || !natural.value.height) return ''
  return `${natural.value.width} × ${natural.value.height}`
})
const sizeLabel = computed(() => {
  const size = currentItem.value?.size
  if (typeof size !== 'number' || !Number.isFinite(size) || size <= 0) return ''
  return formatFileSize(size)
})

function lightboxViewSize() {
  return { width: window.innerWidth, height: window.innerHeight }
}

function measureImage() {
  const img = imgEl.value
  if (!img) return
  if (img.naturalWidth > 0 && img.naturalHeight > 0) {
    natural.value = { width: img.naturalWidth, height: img.naturalHeight }
  }
  const rect = img.getBoundingClientRect()
  // offsetWidth/Height ignore CSS transforms, so the base stays unrotated and
  // unzoomed even after rotate/scale are applied.
  const width = img.offsetWidth || rect.width / (state.value.zoom || 1)
  const height = img.offsetHeight || rect.height / (state.value.zoom || 1)
  if (width > 0 && height > 0) {
    base.value = { width, height }
  }
}

function clampCurrent() {
  state.value = clampLightboxState(state.value, rotatedBase.value, lightboxViewSize())
}

function onImgLoad() {
  decodeFailed.value = false
  measureImage()
  clampCurrent()
}

function onImgError() {
  decodeFailed.value = true
}

function resetTransform() {
  state.value = { zoom: 1, x: 0, y: 0 }
  rotation.value = 0
  pointers = new Map()
  drag = null
  pinch = null
  lastTap = { t: 0, x: 0, y: 0 }
  gestureStart = null
  moved = false
  pinchUsed = false
}

watch(
  () => props.index,
  () => {
    resetTransform()
    decodeFailed.value = false
    nextTick(() => {
      if (imgEl.value && imgEl.value.complete && imgEl.value.naturalWidth > 0) {
        measureImage()
        clampCurrent()
      }
    })
  },
)

watch(
  () => props.url,
  (url) => {
    decodeFailed.value = false
    if (!url) {
      base.value = { width: 0, height: 0 }
      natural.value = { width: 0, height: 0 }
    }
  },
)

function zoomBy(factor: number) {
  const b = rotatedBase.value
  if (!b.width) return
  const view = lightboxViewSize()
  state.value = zoomLightboxAt(
    state.value,
    clampLightboxZoom(state.value.zoom * factor),
    { x: view.width / 2, y: view.height / 2 },
    b,
    view,
  )
}

function resetView() {
  state.value = { zoom: 1, x: 0, y: 0 }
  clampCurrent()
}

function viewOriginal() {
  const b = rotatedBase.value
  const nat = natural.value
  if (!b.width || !nat.width) return
  const view = lightboxViewSize()
  state.value = zoomLightboxAt(
    state.value,
    originalLightboxZoom(nat, base.value),
    { x: view.width / 2, y: view.height / 2 },
    b,
    view,
  )
}

function rotate(clockwise: boolean) {
  if (!isReady.value) return
  rotation.value = clockwise ? rotateClockwise(rotation.value) : rotateCounterClockwise(rotation.value)
  clampCurrent()
}

function onWheel(e: WheelEvent) {
  if (!isReady.value) return
  const b = rotatedBase.value
  if (!b.width) return
  const view = lightboxViewSize()
  state.value = zoomLightboxAt(
    state.value,
    state.value.zoom * wheelZoomFactor(e.deltaY),
    { x: e.clientX, y: e.clientY },
    b,
    view,
  )
}

function onDblClick(e: MouseEvent) {
  if (!isReady.value) return
  if (Date.now() - touchHandledAt < 500) return
  const b = rotatedBase.value
  if (!b.width) return
  state.value = toggleLightboxZoom(state.value, { x: e.clientX, y: e.clientY }, b, lightboxViewSize())
}

function onPointerDown(e: PointerEvent) {
  if (!isReady.value) return
  if (e.pointerType === 'mouse' && e.button !== 0) return
  try {
    ;(e.currentTarget as HTMLElement).setPointerCapture(e.pointerId)
  } catch {
    /* ignore */
  }
  pointers.set(e.pointerId, { x: e.clientX, y: e.clientY })
  if (pointers.size === 1) {
    drag = { x: e.clientX, y: e.clientY, state: { ...state.value } }
    pinch = null
    pinchUsed = false
    moved = false
    gestureStart = { x: e.clientX, y: e.clientY, pointerType: e.pointerType, id: e.pointerId }
  } else if (pointers.size === 2) {
    const pts = [...pointers.values()]
    pinch = {
      dist: Math.hypot(pts[0].x - pts[1].x, pts[0].y - pts[1].y),
      state: { ...state.value },
      mid: { x: (pts[0].x + pts[1].x) / 2, y: (pts[0].y + pts[1].y) / 2 },
    }
    drag = null
    pinchUsed = true
    moved = true
  }
}

function onPointerMove(e: PointerEvent) {
  if (!pointers.has(e.pointerId)) return
  pointers.set(e.pointerId, { x: e.clientX, y: e.clientY })
  const b = rotatedBase.value
  if (!b.width) return
  const view = lightboxViewSize()
  if (gestureStart && Math.hypot(e.clientX - gestureStart.x, e.clientY - gestureStart.y) > 12) {
    moved = true
  }
  if (pointers.size >= 2 && pinch) {
    const pts = [...pointers.values()]
    const dist = Math.hypot(pts[0].x - pts[1].x, pts[0].y - pts[1].y)
    if (pinch.dist <= 0) return
    state.value = zoomLightboxAt(
      pinch.state,
      pinch.state.zoom * (dist / pinch.dist),
      pinch.mid,
      b,
      view,
    )
  } else if (pointers.size === 1 && drag) {
    state.value = panLightboxBy(
      drag.state,
      e.clientX - drag.x,
      e.clientY - drag.y,
      b,
      view,
    )
  }
}

function onPointerUp(e: PointerEvent) {
  const wasSingle = pointers.size === 1
  if (!pointers.delete(e.pointerId)) return
  if (e.type === 'pointercancel') {
    state.value = pinch?.state ?? drag?.state ?? state.value
    pointers.clear()
    drag = null
    pinch = null
    lastTap = { t: 0, x: 0, y: 0 }
    return
  }
  if (pointers.size === 0) {
    const start = gestureStart
    if (
      wasSingle &&
      start &&
      e.pointerType !== 'mouse' &&
      start.pointerType !== 'mouse' &&
      !pinchUsed &&
      state.value.zoom <= 1.02
    ) {
      const dx = e.clientX - start.x
      const dy = e.clientY - start.y
      if (Math.abs(dx) > 60 && Math.abs(dx) > Math.abs(dy) * 1.5) {
        if (dx < 0) emit('next')
        else emit('prev')
        // A swipe is never a tap/double-tap.
        lastTap = { t: 0, x: 0, y: 0 }
        drag = null
        pinch = null
        gestureStart = null
        return
      }
    }
    if (e.pointerType !== 'mouse' && !moved) {
      const now = Date.now()
      if (
        now - lastTap.t < 320 &&
        Math.hypot(e.clientX - lastTap.x, e.clientY - lastTap.y) < 30
      ) {
        const b = rotatedBase.value
        if (b.width) {
          state.value = toggleLightboxZoom(
            state.value,
            { x: e.clientX, y: e.clientY },
            b,
            lightboxViewSize(),
          )
        }
        touchHandledAt = now
        lastTap = { t: 0, x: 0, y: 0 }
      } else {
        lastTap = { t: now, x: e.clientX, y: e.clientY }
      }
    }
    drag = null
    pinch = null
    gestureStart = null
  } else if (pointers.size === 1) {
    const p = [...pointers.values()][0]
    drag = { x: p.x, y: p.y, state: { ...state.value } }
    pinch = null
    // After a pinch, the remaining finger becomes a pan-only drag.
    gestureStart = null
    moved = true
  }
}

async function convertToPng(img: HTMLImageElement): Promise<Blob> {
  const canvas = document.createElement('canvas')
  canvas.width = img.naturalWidth
  canvas.height = img.naturalHeight
  const ctx = canvas.getContext('2d')
  if (!ctx) throw new Error('canvas unavailable')
  ctx.drawImage(img, 0, 0)
  return await new Promise<Blob>((resolve, reject) => {
    // A busy WebView can defer the idle encoder indefinitely. Keep the synchronous
    // fallback bounded so large photos never allocate an extra base64 copy.
    const timer = setTimeout(() => {
      if (canvas.width * canvas.height > 2_000_000) {
        reject(new Error('PNG encoding timed out'))
        return
      }
      try {
        const bytes = atob(canvas.toDataURL('image/png').split(',')[1])
        if (!bytes) throw new Error('empty PNG')
        resolve(new Blob([Uint8Array.from(bytes, c => c.charCodeAt(0))], { type: 'image/png' }))
      } catch (error) {
        reject(error)
      }
    }, canvas.width * canvas.height > 2_000_000 ? 15000 : 2000)
    canvas.toBlob(blob => {
      clearTimeout(timer)
      if (blob) resolve(blob)
      else reject(new Error('toBlob failed'))
    }, 'image/png')
  })
}

async function copyImage() {
  try {
    if (!isReady.value || !imgEl.value) throw new Error('image not ready')
    if (!navigator.clipboard?.write || typeof ClipboardItem === 'undefined') {
      throw new Error('clipboard image API unavailable')
    }
    // Snapshot the displayed frame before awaiting anything. A gallery switch
    // can reuse the same image element while a second fetch is in flight.
    const img = imgEl.value
    if (!img.complete || !img.naturalWidth) throw new Error('image not decoded')
    const blob = await convertToPng(img)
    await navigator.clipboard.write([new ClipboardItem({ 'image/png': blob })])
    emit('notice', '已复制图片')
  } catch {
    emit('notice', '复制失败：无法写入剪贴板')
  }
}

onMounted(() => {
  nextTick(() => {
    if (imgEl.value && imgEl.value.complete && imgEl.value.naturalWidth > 0) {
      onImgLoad()
    }
    closeBtn.value?.focus({ preventScroll: true })
  })
})
</script>

<template>
  <div class="img-lightbox" role="dialog" aria-modal="true" aria-label="图片查看器" @click="emit('close')" @wheel.prevent="onWheel">
    <div class="img-lightbox-info" @click.stop>
      <span class="img-lightbox-index">{{ items.length ? index + 1 : 0 }} / {{ items.length }}</span>
      <span v-if="resolutionLabel" class="img-lightbox-meta">{{ resolutionLabel }}</span>
      <span v-if="sizeLabel" class="img-lightbox-meta">{{ sizeLabel }}</span>
    </div>
    <div class="img-lightbox-stage">
      <img
        v-if="showImage"
        ref="imgEl"
        class="img-lightbox-img"
        :class="{ zoomed: state.zoom > 1, rotated: rotation !== 0 }"
        :src="url"
        :alt="currentItem?.alt || ''"
        :style="{ transform: imageStyle }"
        draggable="false"
        @load="onImgLoad"
        @error="onImgError"
        @click.stop
        @dblclick.prevent="onDblClick"
        @dragstart.prevent
        @pointerdown="onPointerDown"
        @pointermove="onPointerMove"
        @pointerup="onPointerUp"
        @pointercancel="onPointerUp"
      />
      <div v-else class="img-lightbox-state" role="status" @click.stop>
        <template v-if="loading">正在加载图片…</template>
        <template v-else-if="error || decodeFailed">
          <span>图片加载失败：{{ error || '格式不支持或已损坏' }}</span>
          <button type="button" @click="emit('retry')">重试</button>
        </template>
        <template v-else>暂无图片</template>
      </div>
    </div>
    <div class="img-lightbox-bar" role="toolbar" aria-label="图片查看" @click.stop>
      <button type="button" aria-label="上一张" title="上一张 (←)" :disabled="!hasPrev" @click="emit('prev')">‹</button>
      <button type="button" aria-label="下一张" title="下一张 (→)" :disabled="!hasNext" @click="emit('next')">›</button>
      <button type="button" aria-label="缩小" title="缩小" :disabled="!isReady" @click="zoomBy(1 / 1.25)">−</button>
      <span class="img-lightbox-pct" aria-live="polite">{{ lightboxPct }}%</span>
      <button type="button" aria-label="放大" title="放大" :disabled="!isReady" @click="zoomBy(1.25)">＋</button>
      <button type="button" :disabled="!isReady" @click="viewOriginal">原图</button>
      <button type="button" :disabled="!isReady" @click="resetView">适应</button>
      <button type="button" aria-label="逆时针旋转" title="逆时针旋转" :disabled="!isReady" @click="rotate(false)">↺</button>
      <button type="button" aria-label="顺时针旋转" title="顺时针旋转" :disabled="!isReady" @click="rotate(true)">↻</button>
      <button type="button" title="复制图片" :disabled="!isReady" @click="copyImage">复制</button>
      <button
        type="button"
        title="图片另存为"
        :disabled="!isReady || !currentItem?.local"
        @click="emit('save')"
      >另存为</button>
      <button
        v-if="canReveal"
        type="button"
        title="在文件管理器中打开所在目录"
        :disabled="!isReady || !currentItem?.local"
        @click="emit('reveal')"
      >打开所在目录</button>
      <button ref="closeBtn" type="button" aria-label="关闭图片" title="关闭 (Esc)" @click="emit('close')">关闭</button>
    </div>
  </div>
</template>

<style scoped>
.img-lightbox {
  position: fixed;
  inset: 0;
  background: rgba(0, 0, 0, .86);
  display: flex;
  align-items: center;
  justify-content: center;
  z-index: 1000;
  overflow: hidden;
  touch-action: none;
  user-select: none;
}
.img-lightbox-stage {
  position: absolute;
  inset: 0;
  display: flex;
  align-items: center;
  justify-content: center;
  pointer-events: none;
}
.img-lightbox-img {
  pointer-events: auto;
  max-width: 92vw;
  max-height: 92vh;
  border-radius: 4px;
  box-shadow: 0 8px 40px rgba(0, 0, 0, .5);
  cursor: grab;
  transform-origin: center center;
  will-change: transform;
  touch-action: none;
  background-color: #fff;
  background-image: repeating-conic-gradient(var(--checker-a, #f4f6fa) 0% 25%, var(--checker-b, #dfe4ec) 0% 50%);
  background-size: 16px 16px;
  background-position: 50%;
}
.img-lightbox-img:active { cursor: grabbing; }
.img-lightbox-info {
  position: fixed;
  left: 50%;
  top: max(10px, env(safe-area-inset-top));
  transform: translateX(-50%);
  display: flex;
  align-items: center;
  gap: 10px;
  max-width: calc(100vw - 16px);
  padding: 4px 12px;
  border-radius: 999px;
  background: rgba(20, 28, 45, .88);
  color: #fff;
  font-size: 12px;
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
  z-index: 1001;
  overflow: hidden;
}
.img-lightbox-index { font-weight: 600; }
.img-lightbox-meta { color: #d5deee; }
.img-lightbox-state {
  pointer-events: auto;
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 10px;
  padding: 16px 20px;
  border-radius: 10px;
  background: rgba(20, 28, 45, .92);
  color: #fff;
  font-size: 14px;
  max-width: calc(100vw - 32px);
  overflow-wrap: anywhere;
}
.img-lightbox-state button {
  min-height: 36px;
  padding: 0 14px;
  border: 1px solid rgba(255, 255, 255, .35);
  border-radius: 6px;
  color: #fff;
}
.img-lightbox-bar {
  position: fixed;
  left: 50%;
  bottom: max(14px, env(safe-area-inset-bottom));
  transform: translateX(-50%);
  display: flex;
  flex-wrap: wrap;
  justify-content: center;
  align-items: center;
  gap: 4px;
  max-width: calc(100vw - 12px);
  padding: 4px 6px;
  border-radius: 10px;
  background: rgba(20, 28, 45, .9);
  color: #fff;
  box-shadow: 0 4px 18px rgba(0, 0, 0, .35);
  z-index: 1001;
}
.img-lightbox-bar button {
  color: #fff;
  min-height: 36px;
  min-width: 40px;
  padding: 0 10px;
  border-radius: 6px;
  white-space: nowrap;
}
.img-lightbox-bar button:disabled { opacity: .4; }
.img-lightbox-pct { min-width: 48px; text-align: center; font-size: 12px; font-variant-numeric: tabular-nums; }
@media (hover: hover) { .img-lightbox-bar button:enabled:hover, .img-lightbox-state button:hover { background: rgba(255, 255, 255, .14); } }
@media (pointer: coarse), (max-width: 640px) {
  .img-lightbox-bar { gap: 2px; padding: 3px 4px; }
  .img-lightbox-bar button { min-height: 44px; min-width: 44px; padding: 0 7px; font-size: 12px; }
  .img-lightbox-pct { min-width: 42px; }
  .img-lightbox-state button { min-height: 48px; min-width: 48px; }
}
</style>
