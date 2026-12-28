<script lang="ts" setup>
import { computed, nextTick, onBeforeUnmount, onMounted, reactive, ref, watch } from 'vue'
import {
  defaultPdfSettings,
  exportDefaultName,
  normalizePdfSettings,
  wrapPdfDocument,
  type ExportPdfSettings,
} from '../lib/export-doc'
import { paginatePdf } from '../lib/pdf-paginate'

const props = defineProps<{
  title: string
  sourceName: string
  bodyHtml: string
  baseCss: string
  busy: boolean
  error: string
  notice: string
}>()

const emit = defineEmits<{
  (e: 'close'): void
  (e: 'change'): void
  (e: 'export', payload: { html: string; defaultName: string }): void
}>()

const settings = reactive<ExportPdfSettings>(defaultPdfSettings(props.title))
const pages = ref<string[]>([])
const pageCount = ref(0)
const loading = ref(true)
const renderError = ref('')
const stageEl = ref<HTMLElement | null>(null)
const scale = ref(0.6)

const PAGE_WIDTH_MM = 210
const PAGE_HEIGHT_MM = 296.8
const PX_PER_MM = 96 / 25.4

const sheetStyle = computed(() => ({
  width: `${PAGE_WIDTH_MM * PX_PER_MM * scale.value}px`,
  height: `${PAGE_HEIGHT_MM * PX_PER_MM * scale.value}px`,
}))
const scalerStyle = computed(() => ({ transform: `scale(${scale.value})` }))
const canExport = computed(
  () => !props.busy && !loading.value && !renderError.value && pageCount.value > 0 && pages.value.length > 0,
)

let seq = 0
let debounceTimer: ReturnType<typeof setTimeout> | null = null
let observer: ResizeObserver | null = null

function updateScale() {
  const el = stageEl.value
  if (!el) return
  const available = Math.max(120, el.clientWidth - 24)
  const raw = available / (PAGE_WIDTH_MM * PX_PER_MM)
  scale.value = Math.max(0.18, Math.min(1, raw || 0.5))
}

async function refresh() {
  const mySeq = ++seq
  loading.value = true
  renderError.value = ''
  try {
    const result = await paginatePdf(props.bodyHtml, {
      title: props.title,
      settings: normalizePdfSettings({ ...settings }, props.title),
    })
    if (mySeq !== seq) return
    pages.value = result.pages
    pageCount.value = result.pageCount
  } catch (e: unknown) {
    if (mySeq !== seq) return
    pages.value = []
    pageCount.value = 0
    renderError.value = `预览生成失败：${e instanceof Error ? e.message : String(e)}`
  } finally {
    if (mySeq === seq) {
      loading.value = false
      await nextTick()
      updateScale()
    }
  }
}

function scheduleRefresh() {
  // Do not submit a previous layout while new settings are being debounced.
  seq++
  loading.value = true
  if (debounceTimer) clearTimeout(debounceTimer)
  debounceTimer = setTimeout(() => {
    debounceTimer = null
    emit('change')
    void refresh()
  }, 120)
}

watch(settings, scheduleRefresh, { deep: true })

function submit() {
  if (!canExport.value) return
  const html = wrapPdfDocument({
    title: props.title,
    pagesHtml: pages.value.join('\n'),
    baseCss: props.baseCss,
  })
  emit('export', { html, defaultName: exportDefaultName(props.sourceName, 'pdf') })
}

onMounted(async () => {
  await nextTick()
  updateScale()
  window.addEventListener('resize', updateScale)
  if (stageEl.value && typeof ResizeObserver !== 'undefined') {
    observer = new ResizeObserver(updateScale)
    observer.observe(stageEl.value)
  }
  await refresh()
})

onBeforeUnmount(() => {
  seq++
  if (debounceTimer) clearTimeout(debounceTimer)
  window.removeEventListener('resize', updateScale)
  observer?.disconnect()
  observer = null
})
</script>

<template>
  <div class="modal-mask pdf-dialog-mask" role="dialog" aria-modal="true" aria-label="导出 PDF">
    <div class="pdf-dialog">
      <header class="pdf-dialog-head">
        <div class="pdf-dialog-title">导出 PDF</div>
        <span class="pdf-page-count" aria-live="polite">{{ loading ? '正在生成预览…' : `共 ${pageCount} 页 · A4` }}</span>
        <button type="button" class="pdf-dialog-close" aria-label="关闭导出 PDF" :disabled="busy" @click="emit('close')">✕</button>
      </header>
      <div class="pdf-dialog-body">
        <aside class="pdf-options" aria-label="PDF 选项">
          <label class="pdf-option">
            <span>页边距</span>
            <select v-model.number="settings.marginMm" aria-label="页边距" :disabled="busy">
              <option :value="10">10 mm</option>
              <option :value="15">15 mm</option>
              <option :value="20">20 mm</option>
            </select>
          </label>
          <label class="pdf-check">
            <input v-model="settings.headerEnabled" type="checkbox" aria-label="页眉" :disabled="busy" />
            <span>页眉</span>
          </label>
          <input
            v-model="settings.headerText"
            class="pdf-text"
            aria-label="页眉文字"
            placeholder="页眉文字"
            :disabled="busy || !settings.headerEnabled"
          />
          <label class="pdf-check">
            <input v-model="settings.footerEnabled" type="checkbox" aria-label="页脚" :disabled="busy" />
            <span>页脚</span>
          </label>
          <input
            v-model="settings.footerText"
            class="pdf-text"
            aria-label="页脚文字"
            placeholder="页脚文字（可选）"
            :disabled="busy || !settings.footerEnabled"
          />
          <label class="pdf-check">
            <input v-model="settings.pageNumbers" type="checkbox" aria-label="页码" :disabled="busy" />
            <span>页码</span>
          </label>
          <p class="pdf-option-hint">A4 · 210 × 297 mm。图片与公式按块分页，长表格跨页重复表头，宽表格适配纸张。</p>
        </aside>
        <div class="pdf-preview-pane">
          <div ref="stageEl" class="pdf-preview-stage" aria-label="PDF 预览">
            <div v-if="renderError" class="pdf-export-error" role="alert">{{ renderError }}</div>
            <div v-else-if="loading && !pages.length" class="pdf-preview-loading">正在生成预览…</div>
            <div v-for="(page, i) in pages" :key="i" class="pdf-preview-sheet" :style="sheetStyle">
              <div class="pdf-preview-scaler" :class="{ stale: loading }" :style="scalerStyle" v-html="page"></div>
            </div>
          </div>
        </div>
      </div>
      <footer class="pdf-dialog-foot">
        <span v-if="error" class="pdf-export-error" role="alert">{{ error }}</span>
        <span v-else-if="notice" class="pdf-export-notice" role="status">{{ notice }}</span>
        <span class="pdf-dialog-spacer"></span>
        <button type="button" class="pdf-btn" :disabled="busy" @click="emit('close')">取消</button>
        <button type="button" class="pdf-btn primary" :disabled="!canExport" @click="submit">
          {{ busy ? '导出中…' : '导出 PDF' }}
        </button>
      </footer>
    </div>
  </div>
</template>

<style>
.pdf-dialog-mask { z-index: 120; padding: 12px; }
.pdf-dialog { display: flex; flex-direction: column; width: min(1120px, 100%); height: min(860px, calc(100vh - 24px)); background: var(--bg); color: var(--fg); border: 1px solid var(--border); border-radius: 10px; box-shadow: 0 12px 40px rgba(0,0,0,.32); overflow: hidden; }
.pdf-dialog-head { display: flex; align-items: center; gap: 12px; padding: 10px 14px; border-bottom: 1px solid var(--border); flex: none; }
.pdf-dialog-title { font-weight: 600; font-size: 15px; }
.pdf-page-count { color: var(--muted); font-size: 12px; margin-right: auto; white-space: nowrap; }
.pdf-dialog-close { min-width: 34px; min-height: 34px; border-radius: 6px; }
.pdf-dialog-body { display: grid; grid-template-columns: 260px minmax(0, 1fr); flex: 1; min-height: 0; }
.pdf-options { padding: 14px; border-right: 1px solid var(--border); background: var(--panel); overflow: auto; display: flex; flex-direction: column; gap: 8px; }
.pdf-option { display: flex; align-items: center; gap: 10px; font-size: 13px; }
.pdf-option > span { width: 56px; flex: none; color: var(--muted); }
.pdf-option select, .pdf-text { min-height: 34px; padding: 5px 8px; border: 1px solid var(--border); border-radius: 6px; background: var(--bg); color: var(--fg); font: inherit; min-width: 0; }
.pdf-option select { flex: 1; }
.pdf-text { width: 100%; }
.pdf-text:disabled { opacity: .55; }
.pdf-check { display: flex; align-items: center; gap: 8px; min-height: 28px; font-size: 13px; }
.pdf-check input { width: 17px; height: 17px; accent-color: var(--accent-border); margin: 0; }
.pdf-option-hint { margin: 6px 0 0; font-size: 12px; line-height: 1.55; color: var(--muted); }
.pdf-preview-pane { min-width: 0; min-height: 0; background: var(--paper); overflow: hidden; display: flex; }
.pdf-preview-stage { flex: 1; overflow: auto; padding: 16px 12px 20px; display: flex; flex-direction: column; align-items: center; gap: 16px; }
.pdf-preview-sheet { flex: none; overflow: hidden; background: #fff; }
.pdf-preview-scaler { width: 210mm; transform-origin: top left; }
.pdf-preview-scaler.stale { opacity: .7; }
.pdf-preview-loading { padding: 40px 16px; color: var(--muted); font-size: 13px; }
.pdf-dialog-foot { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; padding: 10px 14px; border-top: 1px solid var(--border); flex: none; }
.pdf-dialog-spacer { flex: 1; }
.pdf-btn { min-height: 36px; padding: 6px 14px; border: 1px solid var(--border); border-radius: 6px; background: var(--bg); color: var(--fg); font-size: 13px; }
.pdf-btn.primary { background: var(--accent); color: var(--accent-border); border-color: var(--accent-border); font-weight: 600; }
.pdf-export-error { color: var(--danger); font-size: 13px; overflow-wrap: anywhere; }
.pdf-export-notice { color: var(--muted); font-size: 13px; }
@media (max-width: 720px) {
  .pdf-dialog-mask { padding: 0; }
  .pdf-dialog { width: 100%; height: 100%; border-radius: 0; border: 0; }
  .pdf-dialog-body { grid-template-columns: 1fr; grid-template-rows: auto minmax(0, 1fr); }
  .pdf-options { border-right: 0; border-bottom: 1px solid var(--border); max-height: 38vh; }
  .pdf-dialog-foot .pdf-export-error, .pdf-dialog-foot .pdf-export-notice { flex: 1 1 100%; order: -1; }
  .pdf-btn, .pdf-dialog-close { min-height: 48px; }
  .pdf-dialog-close { min-width: 48px; }
}
</style>
