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
