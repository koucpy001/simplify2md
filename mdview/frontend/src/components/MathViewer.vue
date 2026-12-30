<script lang="ts" setup>
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { wheelZoomFactor } from '../lib/lightbox'
import {
  clampMathState,
  clampMathZoom,
  fitMathScale,
  mathContentTransform,
  mathScalePercent,
  panMathBy,
  toggleMathZoom,
  zoomMathAt,
  type MathViewerState,
} from '../lib/math-viewer'

const props = defineProps<{
  source: string
  html: string
  error: string
  line: number
}>()

const emit = defineEmits<{
  (e: 'close'): void
  (e: 'locate', payload: { source: string; line: number }): void
}>()

const contentEl = ref<HTMLElement | null>(null)
const closeBtn = ref<HTMLButtonElement | null>(null)
const view = ref({ width: window.innerWidth, height: window.innerHeight })
const natural = ref({ width: 1, height: 1 })
const state = ref<MathViewerState>({ zoom: 1, x: 0, y: 0 })
const showSource = ref(Boolean(props.error))
const copyStatus = ref('')
let copyTimer: ReturnType<typeof setTimeout> | null = null
let pointers = new Map<number, { x: number; y: number }>()
let drag: { x: number; y: number; state: MathViewerState } | null = null
let pinch: { dist: number; state: MathViewerState; mid: { x: number; y: number } } | null = null
let lastTap = { t: 0, x: 0, y: 0 }
let touchHandledAt = 0

const isError = computed(() => Boolean(props.error))
const fit = computed(() =>
  fitMathScale(natural.value, {
    width: Math.max(80, view.value.width - 32),
    height: Math.max(120, view.value.height - 190),
  }),
)
const scaledBase = computed(() => ({
  width: natural.value.width * fit.value,
  height: natural.value.height * fit.value,
}))
const percent = computed(() => mathScalePercent(fit.value, state.value))
const transform = computed(() => mathContentTransform(fit.value, state.value))

function measure() {
  const el = contentEl.value
  if (!el) return
  const width = Math.max(el.scrollWidth, el.offsetWidth, 1)
  const height = Math.max(el.scrollHeight, el.offsetHeight, 1)
  natural.value = { width, height }
  state.value = clampMathState(state.value, scaledBase.value, view.value)
}

function resetView() {
  state.value = { zoom: 1, x: 0, y: 0 }
}

function zoomBy(factor: number) {
  if (isError.value) return
  const target = clampMathZoom(state.value.zoom * factor)
  state.value = zoomMathAt(
    state.value,
    target,
    { x: view.value.width / 2, y: view.value.height / 2 },
    scaledBase.value,
    view.value,
  )
}

function onWheel(e: WheelEvent) {
  if (isError.value) return
  state.value = zoomMathAt(
    state.value,
    state.value.zoom * wheelZoomFactor(e.deltaY),
    { x: e.clientX, y: e.clientY },
    scaledBase.value,
    view.value,
  )
}

function onDblClick(e: MouseEvent) {
  if (isError.value) return
  if (Date.now() - touchHandledAt < 500) return
  state.value = toggleMathZoom(state.value, { x: e.clientX, y: e.clientY }, scaledBase.value, view.value)
}

let tapCandidate = false
function onPointerDown(e: PointerEvent) {
  tapCandidate = pointers.size === 0
  if (isError.value) return
  if (e.pointerType === 'mouse' && e.button !== 0) return
  try {
    ;(e.currentTarget as HTMLElement).setPointerCapture(e.pointerId)
  } catch {
    /* synthetic pointer events in tests are not active pointers */
  }
  pointers.set(e.pointerId, { x: e.clientX, y: e.clientY })
  if (pointers.size === 1) {
    drag = { x: e.clientX, y: e.clientY, state: { ...state.value } }
    pinch = null
  } else if (pointers.size === 2) {
    const pts = [...pointers.values()]
    pinch = {
      dist: Math.hypot(pts[0].x - pts[1].x, pts[0].y - pts[1].y),
      state: { ...state.value },
      mid: { x: (pts[0].x + pts[1].x) / 2, y: (pts[0].y + pts[1].y) / 2 },
    }
    drag = null
  }
}

function onPointerMove(e: PointerEvent) {
  if (!pointers.has(e.pointerId)) return
  pointers.set(e.pointerId, { x: e.clientX, y: e.clientY })
  if (pointers.size >= 2 && pinch) {
    const pts = [...pointers.values()]
    const dist = Math.hypot(pts[0].x - pts[1].x, pts[0].y - pts[1].y)
    if (pinch.dist <= 0) return
    state.value = zoomMathAt(
      pinch.state,
      pinch.state.zoom * (dist / pinch.dist),
      pinch.mid,
      scaledBase.value,
      view.value,
    )
  } else if (pointers.size === 1 && drag) {
    if (Math.hypot(e.clientX - drag.x, e.clientY - drag.y) > 10) tapCandidate = false
    state.value = panMathBy(
      drag.state,
      e.clientX - drag.x,
      e.clientY - drag.y,
      scaledBase.value,
      view.value,
    )
  }
}

function onPointerUp(e: PointerEvent) {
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
    if (!tapCandidate) lastTap.t = 0
    if (tapCandidate && e.pointerType !== 'mouse') {
      const now = Date.now()
      if (
        now - lastTap.t < 320 &&
        Math.hypot(e.clientX - lastTap.x, e.clientY - lastTap.y) < 30
      ) {
        state.value = toggleMathZoom(
          state.value,
          { x: e.clientX, y: e.clientY },
          scaledBase.value,
          view.value,
        )
        touchHandledAt = now
        lastTap = { t: 0, x: 0, y: 0 }
      } else {
        lastTap = { t: now, x: e.clientX, y: e.clientY }
      }
    }
    drag = null
    pinch = null
  } else if (pointers.size === 1) {
    const p = [...pointers.values()][0]
    drag = { x: p.x, y: p.y, state: { ...state.value } }
    pinch = null
  }
}

async function copySource() {
  try {
    if (!navigator.clipboard?.writeText) throw new Error('clipboard unavailable')
    await navigator.clipboard.writeText(props.source)
    copyStatus.value = '已复制'
  } catch {
    copyStatus.value = '复制失败'
  }
  if (copyTimer) clearTimeout(copyTimer)
  copyTimer = setTimeout(() => { copyStatus.value = '' }, 2000)
}

function onResize() {
  view.value = { width: window.innerWidth, height: window.innerHeight }
  state.value = clampMathState(state.value, scaledBase.value, view.value)
}

watch(
  () => props.source,
  () => {
    showSource.value = Boolean(props.error)
    resetView()
    nextTick(measure)
  },
)

onMounted(() => {
  window.addEventListener('resize', onResize)
  nextTick(() => {
    measure()
    closeBtn.value?.focus({ preventScroll: true })
  })
})

onBeforeUnmount(() => {
  window.removeEventListener('resize', onResize)
  if (copyTimer) clearTimeout(copyTimer)
})
</script>

<template>
  <div class="math-viewer" role="dialog" aria-modal="true" aria-label="公式查看器" @wheel.prevent="onWheel">
    <div class="math-viewer-head">
      <span class="math-viewer-title">{{ isError ? '公式渲染失败' : '公式查看' }}</span>
      <span v-if="!isError" class="math-viewer-pct" aria-live="polite">{{ percent }}%</span>
      <button ref="closeBtn" type="button" class="math-viewer-close" aria-label="关闭公式" title="关闭 (Esc)" @click="emit('close')">关闭</button>
    </div>
    <div
      v-if="!isError"
      class="math-viewer-stage"
      @dblclick.prevent="onDblClick"
      @pointerdown="onPointerDown"
      @pointermove="onPointerMove"
      @pointerup="onPointerUp"
      @pointercancel="onPointerUp"
    >
      <div class="math-viewer-content" :style="{ transform }">
        <div ref="contentEl" class="math-viewer-formula" v-html="html"></div>
      </div>
    </div>
    <div v-else class="math-viewer-error" role="alert">
      <div class="math-viewer-error-title">无法渲染此公式</div>
      <pre class="math-viewer-error-text">{{ error }}</pre>
    </div>
    <div v-if="isError" class="math-viewer-error-actions">
      <button type="button" class="primary" @click="emit('locate', { source, line })">定位源码</button>
    </div>
    <div v-if="showSource || isError" class="math-viewer-source">
      <div class="math-viewer-source-label">LaTeX 源码</div>
      <pre tabindex="0">{{ source }}</pre>
    </div>
    <div class="math-viewer-bar" role="toolbar" aria-label="公式操作">
      <button v-if="!isError" type="button" aria-label="缩小公式" title="缩小" @click="zoomBy(1 / 1.25)">−</button>
      <button v-if="!isError" type="button" aria-label="放大公式" title="放大" @click="zoomBy(1.25)">＋</button>
      <button v-if="!isError" type="button" title="恢复默认缩放" @click="resetView">重置</button>
      <button type="button" :aria-pressed="showSource" @click="showSource = !showSource">源码</button>
      <button type="button" title="复制 LaTeX 源码" @click="copySource">复制源码</button>
      <span class="math-viewer-copy-status" aria-live="polite">{{ copyStatus }}</span>
    </div>
  </div>
</template>

<style scoped>
.math-viewer {
  position: fixed;
  inset: 0;
  z-index: 1100;
  display: flex;
  flex-direction: column;
  background: var(--bg);
  color: var(--fg);
  touch-action: none;
  user-select: none;
  overflow: hidden;
}
.math-viewer-head {
  display: flex;
  align-items: center;
  gap: 10px;
  padding: max(10px, env(safe-area-inset-top)) 14px 8px;
  border-bottom: 1px solid var(--border);
  background: var(--panel);
  flex: none;
}
.math-viewer-title { font-size: 13px; font-weight: 600; }
.math-viewer-pct { margin-left: auto; font-size: 12px; color: var(--muted); font-variant-numeric: tabular-nums; }
.math-viewer-head button,
.math-viewer-bar button,
.math-viewer-error-actions button {
  min-height: 36px;
  padding: 0 12px;
  border: 1px solid var(--border);
  border-radius: 6px;
  background: var(--bg);
  color: var(--fg);
}
.math-viewer-close { margin-left: 0; }
.math-viewer-pct + .math-viewer-close { margin-left: 0; }
.math-viewer-stage {
  position: relative;
  flex: 1;
  min-height: 0;
  display: flex;
  align-items: center;
  justify-content: center;
  overflow: hidden;
  cursor: grab;
  touch-action: none;
}
.math-viewer-stage:active { cursor: grabbing; }
.math-viewer-content {
  transform-origin: center center;
  will-change: transform;
  flex: none;
}
.math-viewer-formula {
  display: inline-block;
  width: max-content;
  max-width: none;
  padding: 8px;
  color: var(--fg);
}
.math-viewer-formula :deep(.katex-display) { margin: 0; overflow: visible; max-width: none; }
.math-viewer-formula :deep(.katex) { max-width: none; }
.math-viewer-error {
  flex: 1;
  min-height: 0;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 10px;
  padding: 20px;
  overflow: auto;
  user-select: text;
}
.math-viewer-error-title { color: var(--danger); font-weight: 600; }
.math-viewer-error-text {
  margin: 0;
  max-width: min(760px, 92vw);
  white-space: pre-wrap;
  overflow-wrap: anywhere;
  padding: 10px 12px;
  border: 1px solid var(--border);
  border-radius: 6px;
  background: var(--panel);
  color: var(--fg);
  font-size: 13px;
}
.math-viewer-error-actions { display: flex; justify-content: center; gap: 8px; padding: 0 14px 10px; flex: none; }
.math-viewer-error-actions .primary { background: var(--accent); border-color: var(--accent-border); color: var(--accent-border); font-weight: 600; }
.math-viewer-source {
  flex: none;
  max-height: 28vh;
  overflow: auto;
  padding: 8px 14px 10px;
  border-top: 1px solid var(--border);
  background: var(--panel);
  user-select: text;
}
.math-viewer-source-label { font-size: 12px; color: var(--muted); margin-bottom: 4px; }
.math-viewer-source pre {
  margin: 0;
  white-space: pre-wrap;
  overflow-wrap: anywhere;
  font-family: "Cascadia Code", Consolas, monospace;
  font-size: 13px;
  color: var(--fg);
}
.math-viewer-bar {
  flex: none;
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: center;
  gap: 6px;
  padding: 8px 12px max(10px, env(safe-area-inset-bottom));
  border-top: 1px solid var(--border);
  background: var(--panel);
}
.math-viewer-copy-status { min-width: 0; font-size: 12px; color: var(--ok); }
@media (pointer: coarse), (max-width: 640px) {
  .math-viewer-head button,
  .math-viewer-bar button,
  .math-viewer-error-actions button { min-height: 48px; min-width: 48px; }
  .math-viewer-source { max-height: 22vh; }
}
</style>
