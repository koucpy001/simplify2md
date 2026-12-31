<script lang="ts" setup>
import { createDocumentSession, documentKey, useDocumentSessions, type DocumentSession } from './lib/document-session'
import { ref, computed, watch, nextTick, onMounted, onBeforeUnmount, shallowRef } from 'vue'
import { renderMarkdownDocument, extractImageRoot, extractOutline, type RenderedMarkdown } from './lib/markdown'
import { resolveRelativeMdLink } from './lib/rel-link'
import { probeDomEnvironment } from './lib/web-env'
import type { OutlineItem } from './lib/markdown'
import markdownWorkerUrl from 'virtual:markdown-worker-url'
import {
  OpenFile,
  SaveFile,
  PickSavePath,
  LoadImageForSrc,
  ReadFileAt,
  GetRecents,
  GetStartupFile,
  RemoveRecent,
  SetDirty,
  SetWorkspaceDocuments,
  SetTitle,
  ConfirmExit,
  CheckForUpdate,
  SaveDraft,
  LoadDraft,
  ListDrafts,
  ClearDraft,
  ClearRecents,
  GetFileState,
  CreateBackup,
  ListBackups,
  LoadBackup,
  SetImmersive,
  SaveImageAs,
  RevealImage,
  SaveHtmlExport,
  SavePdfExport,
  SaveZipExport,
  EventsOn,
  notifyBridgeReady,
  BrowserOpenURL,
  type ImageDataLike,
  type OpenResultLike,
  type RecentEntryLike,
  type BackupInfoLike,
  type BackupContentLike,
} from '@bridge'
import ToolbarIcon from './ToolbarIcon.vue'
import MathViewer from './components/MathViewer.vue'
import ImageViewer from './components/ImageViewer.vue'
import exportToolsUrl from 'virtual:export-tools-url'
import type { ExportImageFailure } from './lib/export-doc'
type ExportTools = typeof import('./lib/export-tools')
const PdfExportDialog = shallowRef<ExportTools['PdfExportDialog']>()
let exportTools: ExportTools | undefined
let exportAttempt = 0
async function loadExportTools(): Promise<ExportTools> {
  if (exportTools) return exportTools
  try {
    // Chromium caches failed imports. Retry with a fresh URL from the build manifest.
    exportTools = exportAttempt
      ? await import(/* @vite-ignore */ exportToolsUrl + '?retry=' + exportAttempt) as ExportTools
      : await import('./lib/export-tools')
    return exportTools
  } catch {
    exportAttempt++
    throw new Error('导出模块加载失败，请重试')
  }
}
import { EditorView } from '@codemirror/view'
import {
  createMarkdownState,
  setEditorHighlight,
  setEditorSearchMarks,
  clearEditorSearchMarks,
} from './lib/cm-editor'
import { LruCache } from './lib/lru'
import { remedyForToken } from './lib/encoding-token'
import { classifyImageFailure, imageStatusHint } from './lib/image-token'
import { saveAction } from './lib/save-policy'
import {
  AUTO_BACKUP_STORAGE_KEY,
  BACKUP_RETENTION,
  planSaveTarget,
  saveCompletion,
  describeReadError,
  describeSaveError,
  draftPreview,
  formatFileSize,
  parseAutoBackup,
  serializeAutoBackup,
  type FileConflictKind,
} from './lib/file-safety'
import { baseName, selectDisplayName } from './lib/paths'
import { compareLines, locate, type Place } from './lib/workspace-tools'
import WorkspacePane from './components/WorkspacePane.vue'
import { readSession, sameFile, sessionKey, tabName } from './lib/workspace'
import type { WorkspaceEntry } from './lib/bridge.types'
import WorkspaceAccess from './components/WorkspaceAccess.vue'
import { decideDraftTarget } from './lib/draft-binding'
import {
  registerBridgeEvents,
  createStartupReadyGate,
  IME_HEIGHT_CSS_VAR,
  type OpenTextPayload,
} from './lib/bridge-events'
import {
  initialViewMode,
  coerceViewModeForPhone,
  initialThemeMode,
  resolveTheme,
  type ViewMode,
  type Theme,
  type ThemeMode,
} from './lib/mobile-ui'
import {
  DEFAULT_READING_SETTINGS,
  READING_FONTS,
  READING_LIMITS,
  READING_SETTINGS_STORAGE_KEY,
  parseReadingSettings,
  readingSettingsCssVars,
  serializeReadingSettings,
  type ReadingSettings,
} from './lib/reading-settings'
import {
  READING_POSITIONS_STORAGE_KEY,
  getReadingPosition,
  moveReadingPosition,
  parseReadingPositions,
  pickAnchorIndex,
  putReadingPosition,
  serializeReadingPositions,
  type ReadingAnchor,
  type ReadingPositionMap,
} from './lib/reading-position'
import {
  IMMERSIVE_PREFS_STORAGE_KEY,
  computeReadingMetrics,
  currentChapterName,
  formatReadingPercent,
  parseImmersivePrefs,
  serializeImmersivePrefs,
  type ImmersivePrefs,
} from './lib/reading-progress'
import { decodeMathSource, locateMathSource } from './lib/math-viewer'
import {
  imageSaveName,
  isLocalImageSrc,
  nextGalleryIndex,
  type GalleryItem,
} from './lib/image-viewer'
import {
  MAX_SEARCH_MATCHES,
  expandReplacement,
  findMatchesInText,
  replacementEdits,
  replaceAllowed,
  replaceBlockedReason,
  searchScope,
  type SearchOptions,
  type TextMatch,
} from './lib/search'
import { searchTextsAsync } from './lib/search-async'
import {
  applyPreviewHighlights,
  clearPreviewHighlights,
  highlightGroups,
  collectPreviewBlocks,
  findPreviewMatches,
  mapBlockMatchResults,
  markPreviewCurrent,
  scrollPreviewMatchTarget,
  type PreviewSearchOutcome,
} from './lib/preview-search'

const { active, field, activate } = useDocumentSessions()
const source = field('source')
const filePath = field('filePath')
const fileEnc = field('fileEnc')
const fileNewline = field('fileNewline')
const readonly = field('readonly')
const currentName = field('currentName')
const imageRoot = field('imageRoot')
const status = ref('')
const dirty = field('dirty')
const recents = ref<RecentEntryLike[]>([])
const previewEl = ref<HTMLElement | null>(null)
const editorHost = ref<HTMLElement | null>(null)
let editorView: EditorView | null = null
// Image cache: LRU with a dual budget (64 items AND 256MB total base64 bytes).
// '' means a known-failed load — the entry counts toward the budget and is
// never retried, so a missing image isn't re-read from disk on every re-render.
const imageCache = new LruCache()
const imageInFlight = new Map<string, Promise<void>>()
// v0.3.1: why a cached-failed image failed (keyed like imageCache) so the
// in-place placeholder can show missing / permission / unsupported + retry.
const imageFailures = new Map<string, string>()
// P1-03: byte size reported by LoadImageForSrc for the current document keyed
// like imageCache, so the viewer can show it when available without re-reading.
const imageSizes = new Map<string, number>()
// Per-document generation for relative-image resolution (plan todo 13, D5):
// applyLoaded bumps it on every document switch, so a late result from the
// previous document is discarded instead of being matched by lazy id + lazySrc
// against the new document's nodes (cross-wiring) or polluting the cache.
let imageGeneration = 0
let renderTimer: ReturnType<typeof setTimeout> | null = null
let loadingFile = false
// Pure edit mode defers the invisible preview render (v0.3.1 long-doc perf).
let previewStale = false
// Preserve untouched DOM nodes and their image/copy-button state across edits.
let previewBlocks: string[] = []
let groupedParagraphs: NodeListOf<HTMLElement> | null = null
let pendingPreviewFullReplace = true
// Background markdown parse (v0.3.1): edits parse off the main thread while
// the preview debounce runs; stale epochs/versions are discarded before applying.
const previewDelayMs = 120
let renderWorker: Worker | null = null
let workerBusy = false
let workerSeq = 0
let workerEpoch = 0
let workerInFlight: { epoch: number; seq: number; source: string } | null = null
let workerPending: { epoch: number; source: string } | null = null
let workerReadyResult: { epoch: number; source: string; rendered: RenderedMarkdown } | null = null
let workerSyncFallback = false
let previewDue = false
const exitConfirmVisible = ref(false)
const fileChangedVisible = ref(false)
const switchConfirmVisible = ref(false)
const saveAsUtf8ConfirmVisible = ref(false)
const pendingSwitchAction = ref<(() => void) | null>(null)
const stats = ref({ words: 0, chars: 0 })
// P0-02/P0-03: save-conflict prompt, content-hash baseline, backup history.
const conflictVisible = ref(false)
const conflictInfo = ref<{ kind: FileConflictKind; message: string; path: string; expected?: string; utf8: boolean } | null>(null)
const autoBackup = ref(parseAutoBackup(localStorage.getItem(AUTO_BACKUP_STORAGE_KEY)))
const workspaceVisible = ref(false)
const backupSettingsVisible = ref(false)
const backupList = ref<BackupInfoLike[]>([])
const backupListLoading = ref(false)
const backupSettingsError = ref('')
const restoringBackupId = ref('')
let openRequest = 0
let documentSession = 0
let retryUtf8 = false

// ---- update check (todo 4) ----
const updateTipVisible = ref(false)
const updateTipText = ref('')
const updateTipUrl = ref('')
const checkingUpdate = ref(false)

// Startup update check + draft recovery. MUST run on BOTH startup paths (the
// GetStartupFile branch returns early, so the recents-restore tail never runs
// in that case — ORACLE-M1): called once before that early return and once at
// the end of the recents branch. Auto-path failures are silent; the manual
// toolbar button surfaces them in the status bar.
async function postStartup() {
  // Startup-ready gate (todo 17): ready must NOT fire while the draft-recovery
  // modal is pending, so hold across recoverLatestDraft and only release when
  // no modal appeared (the modal's confirm/reject handlers release otherwise).
  startupHoldOpen = true
  startupReadyGate.hold()
  // Startup draft recovery (todo 10): only AFTER the startup load has settled
  // (resolve or reject) so we never prompt over a still-loading document.
  await recoverLatestDraft()
  if (!draftRecoverVisible.value) releaseStartupHold()
  // Fire-and-forget update check; never blocks or fails the startup chain.
  try {
    const info = await CheckForUpdate()
    if (info && info.hasUpdate && info.htmlURL) {
      updateTipText.value = `新版本 ${info.latestTag} 可用，点击下载`
      updateTipUrl.value = info.htmlURL
      updateTipVisible.value = true
    }
  } catch {
    // Silent: automatic check failures give no feedback (ORACLE-M1).
  }
}

// Manual "检查更新" toolbar action: loading state + all three outcomes shown
// explicitly (has-update tip bar / up-to-date / check failed in status bar).
async function manualCheckUpdate() {
  if (checkingUpdate.value) return
  checkingUpdate.value = true
  try {
    const info = await CheckForUpdate()
    if (info && info.hasUpdate && info.htmlURL) {
      updateTipText.value = `新版本 ${info.latestTag} 可用，点击下载`
      updateTipUrl.value = info.htmlURL
      updateTipVisible.value = true
      status.value = `发现新版本 ${info.latestTag}`
    } else {
      status.value = '已是最新版本'
    }
  } catch (e: unknown) {
    // Manual path failures MUST be visible (METIS#8).
    status.value = '检查更新失败: ' + (e instanceof Error ? e.message : String(e))
  } finally {
    checkingUpdate.value = false
  }
}

function openUpdateUrl() {
  if (!updateTipUrl.value) return
  // wailsjs types BrowserOpenURL as void but it returns a promise at runtime.
  Promise.resolve(BrowserOpenURL(updateTipUrl.value)).catch(() => {})
}

function dismissUpdateTip() {
  updateTipVisible.value = false
}

function errorMessage(e: unknown): string {
  return e instanceof Error ? e.message : String(e)
}

// ---- offline HTML / PDF export (v0.4.0 P1-05/P1-06) ----
interface ExportSnapshot {
  source: string
  newline: string
  path: string
  imageRoot: string
  name: string
  generation: number
}

function captureExportSnapshot(): ExportSnapshot {
  return {
    source: source.value,
    newline: fileNewline.value,
    path: filePath.value,
    imageRoot: extractImageRoot(source.value) || '',
    name: displayPath.value || currentName.value || '未命名文档',
    generation: imageGeneration,
  }
}

function arrayBufferToBase64(buf: ArrayBuffer | Uint8Array): string {
  const bytes = buf instanceof Uint8Array ? buf : new Uint8Array(buf)
  const native = bytes as Uint8Array & { toBase64?: () => string }
  if (native.toBase64) return native.toBase64()
  let bin = ''
  const chunk = 0x8000
  for (let i = 0; i < bytes.length; i += chunk) {
    bin += String.fromCharCode(...bytes.subarray(i, i + chunk))
  }
  return btoa(bin)
}

function isAndroidMediaUrl(url: string): boolean {
  return /^https:\/\/appassets\.androidplatform\.net\/media\//i.test(url)
}

function verifyDataImage(dataUrl: string): Promise<boolean> {
  return new Promise((resolve) => {
    const img = new Image()
    let settled = false
    const finish = (ok: boolean) => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      resolve(ok)
    }
    const timer = setTimeout(() => finish(false), 15000)
    img.onload = () => finish(true)
    img.onerror = () => finish(false)
    img.src = dataUrl
  })
}

function askContinueExport(failures: ExportImageFailure[]): Promise<boolean> {
  exportFailures.value = failures
  exportFailuresVisible.value = true
  return new Promise<boolean>((resolve) => {
    exportFailureResolver = resolve
  })
}

function resolveExportFailures(cont: boolean) {
  const resolve = exportFailureResolver
  if (!resolve) return
  exportFailureResolver = null
  exportFailuresVisible.value = false
  resolve(cont)
}

function decodeZipImage(encoded: string) {
  const decode = (Uint8Array as typeof Uint8Array & {fromBase64?: (s: string) => Uint8Array<ArrayBuffer>}).fromBase64
  if (decode) return decode(encoded)
  const binary = atob(encoded)
  const bytes = new Uint8Array(binary.length)
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i)
  return bytes
}

async function prepareExportContent(snap: ExportSnapshot, zipImages?: Map<string, Uint8Array>) {
  const doc = await loadExportTools()
  const rendered = renderMarkdownDocument(snap.source)
  const rawHtml = 'html' in rendered ? rendered.html : rendered.blocks.join('')
  const root = document.createElement('div')
  root.innerHTML = doc.sanitizeExportHtml(rawHtml)
  doc.cleanupExportRoot(root)

  const bySrc = new Map<string, HTMLImageElement[]>()
  for (const img of Array.from(root.querySelectorAll<HTMLImageElement>('img'))) {
    const src = img.getAttribute('src') || ''
    if (!src) {
      img.remove()
      continue
    }
    const list = bySrc.get(src)
    if (list) list.push(img)
    else bySrc.set(src, [img])
  }

  const failures: ExportImageFailure[] = []
  const inline = (src: string, url: string) => {
    for (const img of bySrc.get(src) || []) img.src = url
  }
  const fail = (src: string, kind: string, reason: string) => {
    const count = bySrc.get(src)?.length || 1
    failures.push({ src, kind, reason, count })
  }
  for (const src of bySrc.keys()) {
    if (zipImages && /^data:image\//i.test(src)) continue // already embedded in Markdown
    const entry = zipImages && doc.zipImagePath(src, snap.imageRoot)
    if (entry && zipImages?.has(entry)) continue
    if (snap.generation !== imageGeneration) {
      status.value = '文档已切换，已取消导出'
      return null
    }
    if (/^data:/i.test(src)) {
      if (!/^data:image\//i.test(src)) {
        fail(src, 'unsupported', '不支持的图片格式')
        continue
      }
      if (await verifyDataImage(src)) inline(src, src)
      else fail(src, 'decode', '图片无法解码')
      continue
    }
    if (/^https?:/i.test(src)) {
      fail(src, 'remote', '远程图片（离线导出不下载）')
      continue
    }
    if (/^blob:/i.test(src)) {
      fail(src, 'other', '临时图片无法导出')
      continue
    }
    try {
      const res: ImageDataLike = await LoadImageForSrc(src, snap.path, snap.imageRoot)
      if (snap.generation !== imageGeneration) {
        status.value = '文档已切换，已取消导出'
        return null
      }
      let dataUrl = ''
      let mediaBytes: Uint8Array<ArrayBuffer> | undefined
      if (zipImages && res?.b64 && res.mime?.startsWith('image/')) {
        mediaBytes = decodeZipImage(res.b64)
      } else if (res?.b64) {
        const mime = res.mime && /^image\//i.test(res.mime) ? res.mime : 'application/octet-stream'
        dataUrl = `data:${mime};base64,${res.b64}`
      } else if (res?.url && /^data:image\//i.test(res.url)) {
        dataUrl = res.url
      } else if (res?.url && isAndroidMediaUrl(res.url)) {
        // Android streams images through a temporary /media/<token> URL; fetch
        // it once through the existing authorization and inline the real bytes.
        const resp = await fetch(res.url)
        if (!resp.ok) throw new Error(`image-load-failed: status ${resp.status}`)
        const buf = await resp.arrayBuffer()
        if (zipImages) mediaBytes = new Uint8Array(buf)
        const mime = res.mime && /^image\//i.test(res.mime) ? res.mime : 'image/png'
        if (!zipImages) dataUrl = `data:${mime};base64,${arrayBufferToBase64(buf)}`
      } else if (res?.url && /^https?:/i.test(res.url)) {
        fail(src, 'remote', '远程图片（离线导出不下载）')
        continue
      } else {
        throw new Error('image-load-failed: empty image result')
      }
      if (entry && zipImages && mediaBytes) {
        const url = URL.createObjectURL(new Blob([mediaBytes], { type: res.mime || 'image/png' }))
        try {
          if (await verifyDataImage(url)) zipImages.set(entry, mediaBytes)
          else fail(src, 'decode', '图片无法解码')
        } finally {
          URL.revokeObjectURL(url)
        }
        continue
      }
      if (!/^data:image\//i.test(dataUrl)) {
        fail(src, 'unsupported', '不支持的图片格式')
        continue
      }
      if (!(await verifyDataImage(dataUrl))) {
        fail(src, 'decode', '图片无法解码')
        continue
      }
      if (entry && zipImages) {
        const encoded = dataUrl.split(',', 2)[1]
        zipImages.set(entry, decodeZipImage(encoded))
      } else inline(src, dataUrl)
    } catch (e: unknown) {
      const info = doc.classifyExportImageFailure(errorMessage(e))
      fail(src, info.kind, info.reason)
    }
  }
  if (snap.generation !== imageGeneration) {
    status.value = '文档已切换，已取消导出'
    return null
  }
  if (zipImages) {
    if (failures.length) throw new Error('图片未能打包：' + failures.map(f => f.src + '（' + f.reason + '）').join('、'))
    return { title: doc.exportTitleFromName(snap.name), root, doc }
  }
  if (failures.length) {
    const cont = await askContinueExport(failures)
    if (!cont) {
      status.value = '已取消导出'
      return null
    }
    for (const f of failures) {
      for (const img of bySrc.get(f.src) || []) doc.replaceMissingImage(img, f.reason)
    }
  }
  for (const img of Array.from(root.querySelectorAll<HTMLImageElement>('img'))) {
    const src = img.getAttribute('src') || ''
    if (!/^data:image\//i.test(src)) doc.replaceMissingImage(img, '无法嵌入')
  }
  return { title: doc.exportTitleFromName(snap.name), root, doc }
}

async function startZipExport() {
  if (exportBusy.value) return
  exportBusy.value = true
  const snap = captureExportSnapshot()
  status.value = '正在打包 Markdown 和图片…'
  try {
    const images = new Map<string, Uint8Array>()
    const prep = await prepareExportContent(snap, images)
    if (!prep) return
    if (snap.generation !== imageGeneration) {
      status.value = '文档已切换，已取消导出'
      return
    }
    const text = snap.newline === 'crlf' ? snap.source.replace(/\r?\n/g, '\r\n') : snap.source
    const bytes = prep.doc.packDocument(prep.title + '.md', text, images)
    images.clear()
    const name = prep.title + '.zip'
    const dest = await SaveZipExport(name, bytes, snap.path, async part => {
      const encoded = await prep.doc.archiveBase64(part)
      if (snap.generation !== imageGeneration) throw Error('文档已切换，已取消导出')
      return encoded
    })
    status.value = dest ? '已导出 ZIP：' + name : '已取消导出'
  } catch (e) {
    status.value = '打包失败：' + errorMessage(e)
  } finally {
    exportBusy.value = false
  }
}

async function startHtmlExport() {
  if (exportBusy.value) return
  exportBusy.value = true
  status.value = '正在准备导出…'
  try {
    const snap = captureExportSnapshot()
    const prep = await prepareExportContent(snap)
    if (!prep) return
    status.value = '正在生成 HTML…'
    const { doc } = prep
    const baseCss = await doc.collectBaseCss()
    if (snap.generation !== imageGeneration) {
      status.value = '文档已切换，已取消导出'
      return
    }
    const html = doc.buildStandaloneHtml({
      title: prep.title,
      bodyHtml: prep.root.innerHTML,
      baseCss,
      dark: theme.value === 'dark',
    })
    status.value = '等待选择保存位置…'
    const exportName = doc.exportDefaultName(snap.name, 'html')
    const dest = await SaveHtmlExport(exportName, html, snap.path)
    status.value = dest
      ? `已导出 HTML：${/^content:\/\//i.test(dest) ? exportName : baseName(dest)}`
      : '已取消导出 HTML'
  } catch (e: unknown) {
    status.value = exportTools?.describeExportError(errorMessage(e), 'html') ?? errorMessage(e)
  } finally {
    exportBusy.value = false
  }
}

async function startPdfExport() {
  if (exportBusy.value) return
  exportBusy.value = true
  status.value = '正在准备 PDF 导出…'
  try {
    const snap = captureExportSnapshot()
    const prep = await prepareExportContent(snap)
    if (!prep) return
    const { doc } = prep
    PdfExportDialog.value = doc.PdfExportDialog
    const baseCss = await doc.collectBaseCss()
    if (snap.generation !== imageGeneration) {
      status.value = '文档已切换，已取消导出'
      return
    }
    pdfExportError.value = ''
    pdfExportNotice.value = ''
    status.value = ''
    pdfSession.value = {
      title: prep.title,
      sourceName: snap.name,
      bodyHtml: prep.root.innerHTML,
      baseCss,
      sourcePath: snap.path,
    }
  } catch (e: unknown) {
    status.value = exportTools?.describeExportError(errorMessage(e), 'pdf') ?? errorMessage(e)
  } finally {
    exportBusy.value = false
  }
}

async function savePdfExport(payload: { html: string; defaultName: string }) {
  if (pdfExporting.value || !pdfSession.value) return
  pdfExporting.value = true
  pdfExportError.value = ''
  pdfExportNotice.value = ''
  try {
    const dest = await SavePdfExport(payload.defaultName, payload.html, pdfSession.value.sourcePath)
    if (dest) {
      const shown = /^content:\/\//i.test(dest) ? payload.defaultName : baseName(dest)
      status.value = `已导出 PDF：${shown}`
      pdfSession.value = null
    } else {
      pdfExportNotice.value = '已取消导出'
      status.value = '已取消导出 PDF'
    }
  } catch (e: unknown) {
    pdfExportError.value = exportTools?.describeExportError(errorMessage(e), 'pdf') ?? errorMessage(e)
  } finally {
    pdfExporting.value = false
  }
}

function closePdfDialog() {
  if (pdfExporting.value) return
  pdfSession.value = null
  pdfExportError.value = ''
  pdfExportNotice.value = ''
}

// ---- draft recovery (P0-02) ----
// List every stored draft with a preview; the user may restore one, discard
// one (ClearDraft), or defer all of them. Restoring never writes the original.
async function recoverLatestDraft() {
  try {
    const drafts = (await ListDrafts()) || []
    if (!drafts.length) return
    const items: DraftRecoverItem[] = []
    for (const d of drafts) {
      try {
        const content = await LoadDraft(d.key)
        if (typeof content !== 'string') continue
        items.push({
          key: d.key,
          content,
          name: await draftDisplayName(d.key),
          modTime: d.modTime,
          excerpt: draftPreview(content, 80),
        })
      } catch {
        // Skip one unreadable draft; the rest stay selectable.
      }
    }
    if (!items.length) return
    draftRecoverItems.value = items
    draftRecoverKey.value = items[0].key
    draftRecoverVisible.value = true
  } catch {
    // No drafts / binding failure — nothing to recover, stay silent.
  }
}

// The key is sha1(path) — not reversible. Best effort: match it against the
// recents list; untitled has the literal key.
async function draftDisplayName(key: string): Promise<string> {
  if (key === 'untitled') return '无标题'
  for (const entry of recents.value) {
    if ((await sha1Hex(entry.id)) === key) return entry.name
  }
  return '未命名或已移动文档 · ' + key.slice(0, 6)
}

async function confirmRecoverDraft() {
  const info = selectedDraft.value
  draftRecoverVisible.value = false
  draftRecoverItems.value = []
  draftRecoverKey.value = ''
  if (!info) {
    releaseStartupHold()
    return
  }
  // Bind the draft to the currently loaded document, or make it untitled.
  // sha1(uri) is irreversible, so the only safe test is key equality against
  // the open document. An unbound draft clears filePath: otherwise it would
  // inherit the startup-restored recents[0] and saving would overwrite that
  // file with the draft's content (review M2/D4 data-loss guard).
  const session = documentSession
  const target = decideDraftTarget({
    draftKey: info.key,
    currentDraftKey: await draftKey(filePath.value),
    currentFilePath: filePath.value,
  })
  if (session !== documentSession) {
    releaseStartupHold()
    return
  }
  const originalDigest = await recoveredBaseline(info.key, info.content)
  if (session !== documentSession || dirty.value) { releaseStartupHold(); return }
  if (multi.value) {
    let recovered: DocumentSession | undefined
    for (const doc of tabs.value) {
      if (doc.filePath && await draftKey(doc.filePath) === info.key) { recovered = doc; break }
    }
    if (session !== documentSession || dirty.value || recovered?.dirty) { releaseStartupHold(); return }
    if (!recovered) {
      recovered = createDocumentSession(undefined, info.key)
      tabs.value = [...tabs.value.filter(d => d.filePath || d.dirty), recovered]
    }
    activateDocument(recovered)
    if (recovered.mode) viewMode.value = isPhone.value ? coerceViewModeForPhone(recovered.mode) : recovered.mode
  } else if (target.kind === 'untitled') activateDocument(createDocumentSession(undefined, info.key))
  else activateDocument(active.value)
  loadingFile = true
  if (filePath.value) active.value.recoveredFrom = originalDigest
  loadEditorDocument(info.content)
  // The recovered edits stay dirty so a follow-up autosave re-persists them
  // under the original key, even for an unbound recovery.
  markDirty()
  renderDocument()
  void nextTick(() => { loadingFile = false })
  status.value = '已恢复未保存的草稿'
  releaseStartupHold()
}

function rejectRecoverDraft() {
  // 暂不: keep every draft on disk for a later recovery.
  draftRecoverVisible.value = false
  draftRecoverItems.value = []
  draftRecoverKey.value = ''
  releaseStartupHold()
}

async function discardSelectedDraft() {
  const info = selectedDraft.value
  if (!info) return
  try {
    await removeDraft(info.key)
  } catch (e: unknown) {
    status.value = '放弃草稿失败：' + errorMessage(e)
    return
  }
  draftRecoverItems.value = draftRecoverItems.value.filter((d) => d.key !== info.key)
  if (draftRecoverItems.value.length) {
    if (!draftRecoverItems.value.some((d) => d.key === draftRecoverKey.value)) {
      draftRecoverKey.value = draftRecoverItems.value[0].key
    }
    status.value = '已放弃所选草稿'
    return
  }
  draftRecoverVisible.value = false
  draftRecoverKey.value = ''
  status.value = '已放弃草稿'
  releaseStartupHold()
}

// Leave headroom for the native write within the 2 s idle / 5 s continuous budgets.
const DRAFT_IDLE_MS = 1000
const DRAFT_INTERVAL_MS = 4000
const draftError = ref('')
let draftSaveTimer: ReturnType<typeof setTimeout> | null = null
let draftIdleTimer: ReturnType<typeof setTimeout> | null = null
let draftSnapshot: { owner: DocumentSession; path: string; content: string } | null = null
let draftInFlight: Promise<void> | null = null
let draftAbandonToken = 0
let clearingDraft = Promise.resolve()
// Outline collapse (todo 7): folding LEVEL N hides every same-level sub-tree.
const collapsedLevels = field('folds')
// Reading progress (todo 7): 0..100, shown in preview/split modes.
const progressPct = ref(0)
// Per-document reading positions (v0.3.1): line anchor + fraction persisted in
// localStorage; survives rotation, font/width changes and app restarts.
let readingPositions: ReadingPositionMap = parseReadingPositions(
  localStorage.getItem(READING_POSITIONS_STORAGE_KEY),
)
let readingSaveTimer: ReturnType<typeof setTimeout> | null = null
let pendingAnchorRestore: ReadingAnchor | null = null
let pendingScrollReset = false
// Image gallery viewer (v0.4.0 P1-03): on-demand loading of the current image,
// gallery order mirrors preview DOM order, transforms live in ImageViewer.vue.
const galleryVisible = ref(false)
const galleryItems = ref<GalleryItem[]>([])
const galleryIndex = ref(0)
const galleryUrl = ref('')
const galleryLoading = ref(false)
const galleryError = ref('')
// v0.4.0 P1-05/P1-06: self-contained HTML / paginated PDF export state.
const exportBusy = ref(false)
const exportFailuresVisible = ref(false)
const exportFailures = ref<ExportImageFailure[]>([])
let exportFailureResolver: ((cont: boolean) => void) | null = null
const pdfSession = ref<{
  title: string
  sourceName: string
  bodyHtml: string
  baseCss: string
  sourcePath: string
} | null>(null)
const pdfExporting = ref(false)
const pdfExportError = ref('')
const pdfExportNotice = ref('')
let galleryGen = 0
// Math formula viewer (v0.4.0 P1-02).
const mathViewer = ref<{ source: string; html: string; error: string; line: number; occurrence: number } | null>(null)
// Immersive reading (v0.4.0 P1-01).
const immersive = ref(false)
const chromeVisible = ref(true)
const immersivePrefs = ref<ImmersivePrefs>(
  parseImmersivePrefs(localStorage.getItem(IMMERSIVE_PREFS_STORAGE_KEY)),
)
const previewScrollTop = ref(0)
const previewScrollHeight = ref(0)
const previewClientHeight = ref(0)
let preImmersive: { viewMode: ViewMode; outlineVisible: boolean } | null = null
let suppressViewPersist = false
let previewPointerDown: { x: number; y: number; pointerType: string } | null = null
// Draft recovery prompt (P0-02): lists every stored draft with a preview so
// multiple documents never get silently mixed; restore keeps the original file
// untouched until an explicit save.
interface DraftRecoverItem {
  key: string
  content: string
  name: string
  modTime: number
  excerpt: string
}
const draftRecoverVisible = ref(false)
const draftRecoverItems = ref<DraftRecoverItem[]>([])
const draftRecoverKey = ref('')
const selectedDraft = computed(
  () => draftRecoverItems.value.find((d) => d.key === draftRecoverKey.value) || draftRecoverItems.value[0] || null,
)
const selectedDraftPreview = computed(() =>
  selectedDraft.value ? draftPreview(selectedDraft.value.content, 4000) : '',
)

// Startup-ready gate (todo 17): notifyBridgeReady fires at most once, only after
// the draft-recovery modal (if any) has settled. Desktop's notifyBridgeReady is
// a no-op, so this changes nothing on Windows.
const startupReadyGate = createStartupReadyGate(() => notifyBridgeReady())
let startupHoldOpen = false
function releaseStartupHold() {
  if (!startupHoldOpen) return
  startupHoldOpen = false
  startupReadyGate.release()
}

// View mode / outline / theme, persisted per-app via localStorage.
// Mobile adaptation (plan android-gui-mobile): the initial values and the
// split-mode guard are decided by the pure policies in lib/mobile-ui.ts.
// `isPhone` mirrors the CSS breakpoint (@media max-width: 640px). It is a
// REACTIVE ref driven by matchMedia, not a plain function: the template reads
// it (drawer class, scrim, click routing), so a resize / rotation must
// re-render the JS side or it silently disagrees with the CSS breakpoint.
const MOBILE_BREAKPOINT = 640
const phoneMediaQuery =
  typeof window !== 'undefined' && typeof window.matchMedia === 'function'
    ? window.matchMedia(`(max-width: ${MOBILE_BREAKPOINT}px)`)
    : null
const isPhone = ref<boolean>(
  phoneMediaQuery
    ? phoneMediaQuery.matches
    : typeof window !== 'undefined' && window.innerWidth < MOBILE_BREAKPOINT,
)
function onPhoneMediaChange(e: MediaQueryListEvent) {
  isPhone.value = e.matches
  // A live 'split' must never survive into a phone layout (D4).
  if (isPhone.value && viewMode.value === 'split') viewMode.value = 'preview'
}
const viewMode = ref<ViewMode>(
  initialViewMode({ isPhoneLayout: isPhone.value, stored: localStorage.getItem('mdview.viewMode') }),
)
// A docked outline can persist, but a phone drawer must open only on request.
let layoutWidth = window.innerWidth
const outlineVisible = ref(layoutWidth > 790 && localStorage.getItem('mdview.outline') === '1')
watch(isPhone, (phone) => {
  if (phone) outlineVisible.value = false
})
// D5 + v0.3.1: follow the system by default, allow a manual light/dark choice,
// and allow switching back to system at any time. The legacy v0.3.0 stored
// manual choice is honoured as a manual choice when no v0.3.1 mode is stored.
const systemDarkQuery =
  typeof window !== 'undefined' && typeof window.matchMedia === 'function'
    ? window.matchMedia('(prefers-color-scheme: dark)')
    : null
const systemPrefersDark = ref<boolean>(systemDarkQuery ? systemDarkQuery.matches : false)
const themeMode = ref<ThemeMode>(
  initialThemeMode({
    stored: localStorage.getItem('mdview.themeMode'),
    legacyStored: localStorage.getItem('mdview.theme'),
    systemPrefersDark: systemDarkQuery ? systemDarkQuery.matches : null,
  }),
)
const theme = computed<Theme>(() => resolveTheme(themeMode.value, systemPrefersDark.value))
const themeLabel = computed(() => (theme.value === 'dark' ? '亮色' : '暗色'))
function toggleTheme() {
  themeMode.value = theme.value === 'dark' ? 'light' : 'dark'
}
function followSystemTheme() {
  themeMode.value = 'system'
}

// v0.3.1 reading settings: font / size / line height / body width.
const readingSettings = ref<ReadingSettings>(
  parseReadingSettings(localStorage.getItem(READING_SETTINGS_STORAGE_KEY)),
)
const readingSettingsVisible = ref(false)
const readingStyle = computed(() => readingSettingsCssVars(readingSettings.value))
function openReadingSettings() {
  closeMenu()
  readingSettingsVisible.value = true
}
function resetReadingSettings() {
  readingSettings.value = { ...DEFAULT_READING_SETTINGS }
  themeMode.value = 'system'
  immersivePrefs.value = parseImmersivePrefs(null)
  autoBackup.value = parseAutoBackup(null)
}

// ---- v0.4.0 P1-01: reading metrics + immersive reading ---------------------
function syncPreviewMetrics() {
  const pv = previewEl.value
  if (!pv) return
  previewScrollTop.value = pv.scrollTop
  previewScrollHeight.value = pv.scrollHeight
  previewClientHeight.value = pv.clientHeight
  const max = pv.scrollHeight - pv.clientHeight
  progressPct.value = max > 0 ? Math.min(100, Math.max(0, (pv.scrollTop / max) * 100)) : 0
}
const readingMetrics = computed(() =>
  computeReadingMetrics({
    scrollTop: previewScrollTop.value,
    scrollHeight: previewScrollHeight.value,
    clientHeight: previewClientHeight.value,
    totalWords: stats.value.words,
  }),
)
const readingPercentDisplay = computed(() => formatReadingPercent(readingMetrics.value.percent))
const activeChapter = computed(() => currentChapterName(outline.value, activeOutlineLine.value))

function applyNativeImmersive() {
  SetImmersive(immersive.value, immersivePrefs.value.keepAwake).catch(() => {})
}
function overlayBlocksChromeHide(): boolean {
  return Boolean(
    menu.value ||
      readingSettingsVisible.value ||
      workspaceVisible.value ||
      backupSettingsVisible.value ||
      conflictVisible.value ||
      draftRecoverVisible.value ||
      exitConfirmVisible.value ||
      fileChangedVisible.value ||
      switchConfirmVisible.value ||
      saveAsUtf8ConfirmVisible.value ||
      mathViewer.value ||
      galleryVisible.value,
  )
}
async function enterImmersive() {
  if (immersive.value) return
  closeMenu()
  flushCurrentReadingPosition()
  const anchor = active.value.anchor
  preImmersive = { viewMode: viewMode.value, outlineVisible: outlineVisible.value }
  immersive.value = true
  chromeVisible.value = false
  if (viewMode.value !== 'preview' || outlineVisible.value) {
    suppressViewPersist = true
    viewMode.value = 'preview'
    outlineVisible.value = false
    await nextTick()
    suppressViewPersist = false
  }
  applyNativeImmersive()
  await nextTick()
  const pv = previewEl.value
  if (pv) {
    if (pendingAnchorRestore) {
      restoreReadingAnchor(pv, pendingAnchorRestore)
      active.value.anchor = pendingAnchorRestore
      pendingAnchorRestore = null
    } else if (anchor) {
      restoreReadingAnchor(pv, anchor)
    }
    syncPreviewMetrics()
  }
}
async function exitImmersive() {
  if (!immersive.value) return
  flushCurrentReadingPosition()
  const anchor = active.value.anchor
  const prev = preImmersive
  preImmersive = null
  immersive.value = false
  chromeVisible.value = true
  if (prev && (viewMode.value !== prev.viewMode || outlineVisible.value !== prev.outlineVisible)) {
    suppressViewPersist = true
    viewMode.value = prev.viewMode
    outlineVisible.value = prev.outlineVisible
    await nextTick()
    suppressViewPersist = false
  }
  applyNativeImmersive()
  await nextTick()
  if (viewMode.value !== 'edit') {
    const pv = previewEl.value
    if (pv && anchor) restoreReadingAnchor(pv, anchor)
    syncPreviewMetrics()
  }
}
function toggleImmersive() {
  if (immersive.value) void exitImmersive()
  else void enterImmersive()
}
function enterImmersiveFromMenu() {
  closeMenu()
  void enterImmersive()
}
function exitImmersiveFromMenu() {
  closeMenu()
  void exitImmersive()
}
function toggleImmersiveOutline() {
  outlineVisible.value = !outlineVisible.value
}
function onImmersiveMouseMove(e: MouseEvent) {
  if (!immersive.value || isPhone.value) return
  if (e.clientY <= 56) {
    chromeVisible.value = true
  } else if (e.clientY > 110 && chromeVisible.value && !overlayBlocksChromeHide()) {
    chromeVisible.value = false
  }
}
function handlePreviewPointerDown(e: PointerEvent) {
  previewPointerDown = { x: e.clientX, y: e.clientY, pointerType: e.pointerType }
}
function handleImmersiveTap(e: MouseEvent) {
  if (!immersive.value) return
  const touch = previewPointerDown?.pointerType === 'touch'
  if (!isPhone.value && !touch) return
  if (previewPointerDown && Math.hypot(e.clientX - previewPointerDown.x, e.clientY - previewPointerDown.y) > 10) {
    return
  }
  const sel = window.getSelection()
  if (sel && !sel.isCollapsed && sel.rangeCount && previewEl.value?.contains(sel.anchorNode)) return
  const target = e.target as HTMLElement
  if (target.closest('a,img,.md-math,button,input,select,textarea,pre')) return
  chromeVisible.value = !chromeVisible.value
}
const outline = ref<OutlineItem[]>([])
let scrollLockUntil = 0

// D4: on a phone layout 'split' is never allowed. The watch coerces a live
// 'split' (restored preference, or a resize from tablet to phone width) back
// to 'preview' BEFORE the persistence watcher runs, so the stored value is
// replaced by the user's own later choice, never by the forced default.
watch(viewMode, (v) => {
  if (isPhone.value && v === 'split') viewMode.value = coerceViewModeForPhone(v)
})

watch(viewMode, (v) => {
  if (!suppressViewPersist) {
    try { localStorage.setItem('mdview.viewMode', v) } catch { /* ignore */ }
  }
  // Coming back from display:none the editor must re-measure its layout.
  if (v !== 'preview' && editorView) nextTick(() => editorView?.requestMeasure())
  // Deferred preview in pure edit mode: flush it before the preview is shown.
  if (v === 'edit') {
    if (renderTimer) {
      clearTimeout(renderTimer)
      renderTimer = null
    }
    previewDue = false
    workerReadyResult = null
    workerSyncFallback = false
    if (previewStale) {
      computeStats(source.value)
      outline.value = extractOutline(source.value)
    }
  } else if (previewStale) {
    render()
  }
  if (findVisible.value && findText.value) {
    matchIndex.value = 0
    void recomputeSearch()
  }
  if (v !== 'edit') nextTick(() => {
    const pv = previewEl.value
    if (!pv) return
    if (active.value.anchor) restoreReadingAnchor(pv, active.value.anchor)
    else if (v === 'preview') rememberReadingPosition(pv)
    syncPreviewMetrics()
  })
})
watch(outlineVisible, (v) => {
  if (suppressViewPersist || window.innerWidth <= 790) return
  try { localStorage.setItem('mdview.outline', v ? '1' : '0') } catch { /* ignore */ }
})
// D4: a resize across the 640px breakpoint re-checks the split guard (a
// tablet-width session that stored 'split' must not break after shrinking).
// The ref is re-synced here too, so the layout flag is correct regardless of
// whether the matchMedia change event or the resize event fires first.
function onWindowResize() {
  if (phoneMediaQuery) isPhone.value = phoneMediaQuery.matches
  // Collapse only on entry, so a manually reopened outline survives height changes.
  if (layoutWidth > 790 && window.innerWidth <= 790) outlineVisible.value = false
  if (isPhone.value && viewMode.value === 'split') viewMode.value = 'preview'
  if (layoutWidth !== window.innerWidth) {
    layoutWidth = window.innerWidth
    nextTick(() => {
      restoreReadingPosition()
      syncPreviewMetrics()
    })
  }
}
watch(immersivePrefs, (prefs) => {
  try { localStorage.setItem(IMMERSIVE_PREFS_STORAGE_KEY, serializeImmersivePrefs(prefs)) } catch { /* ignore */ }
  if (immersive.value) applyNativeImmersive()
}, { deep: true })
watch(themeMode, (v) => {
  try { localStorage.setItem('mdview.themeMode', v) } catch { /* ignore */ }
})
watch(autoBackup, (v) => {
  try { localStorage.setItem(AUTO_BACKUP_STORAGE_KEY, serializeAutoBackup(v)) } catch { /* ignore */ }
})
watch(theme, (v) => {
  if (editorView) setEditorHighlight(editorView, v === 'dark')
})
watch(readingSettings, (v) => {
  try { localStorage.setItem(READING_SETTINGS_STORAGE_KEY, serializeReadingSettings(v)) } catch { /* ignore */ }
  nextTick(() => {
    restoreReadingPosition()
    syncPreviewMetrics()
  })
}, { deep: true })

const menu = ref<'recent' | 'more' | null>(null)
const menuPanel = ref<HTMLElement | null>(null)
let menuTrigger: HTMLElement | null = null

function showMenu(which: 'recent' | 'more', event: Event) {
  menuTrigger = event.currentTarget as HTMLElement
  menu.value = which
  nextTick(() => menuPanel.value?.querySelector<HTMLButtonElement>('button:not(:disabled)')?.focus())
}

function closeMenu() {
  if (!menu.value) return
  menu.value = null
  menuTrigger?.focus({ preventScroll: true })
}

function onPanelBlur(event: FocusEvent) {
  if (event.relatedTarget && !menuPanel.value?.contains(event.relatedTarget as Node)) menu.value = null
}

watch(isPhone, closeMenu)
function openFromToolbar(event: Event) {
  if (isPhone.value && recents.value.length) showMenu('recent', event)
  else open()
}

const saving = field('saving')
const saveError = ref('')
const multi = ref(localStorage.getItem('mdview.multi') === '1')
const restoreSession = ref(localStorage.getItem('mdview.restore') !== '0')
const tabs = shallowRef<DocumentSession[]>([active.value])
const paneOpen = ref(false)
const quickOpen = ref(false)
const pane = ref<InstanceType<typeof WorkspacePane>>()
const closePrompt = ref(false)
const missingTabs = ref<string[]>([])
const outlineQuery = ref('')
const anyDirty = computed(() => dirty.value || (multi.value && tabs.value.some(d => d.dirty)))
let restoring = true

function rememberWorkspace() {
  if (restoring) return
  try {
    localStorage.setItem('mdview.multi', multi.value ? '1' : '0')
    localStorage.setItem('mdview.restore', restoreSession.value ? '1' : '0')
    if (!multi.value || !restoreSession.value) {
      localStorage.removeItem(sessionKey)
      return
    }
    const documents = tabs.value.filter(d => d.filePath).map(d => ({
      path: d.filePath, mode: d === active.value && !immersive.value ? viewMode.value : d.mode,
      folds: [...d.folds],
    }))
    localStorage.setItem(sessionKey, JSON.stringify({ current: filePath.value, documents }))
  } catch { status.value = '无法保存工作区状态' }
}
watch([multi, restoreSession, tabs, filePath, viewMode, collapsedLevels], rememberWorkspace)
// Serialize host changes so a slow call cannot leave the wrong document watched.
let nativeSwitch = Promise.resolve()
watch([multi, tabs, active, filePath], ([enabled], [wasEnabled]) => {
  if (!enabled && !wasEnabled) return
  const doc = active.value
  const paths = enabled ? tabs.value.map(d => d.filePath).filter(Boolean) : []
  nativeSwitch = nativeSwitch.then(async () => {
    if (doc !== active.value) return
    await SetWorkspaceDocuments(doc.filePath, doc.baseline, paths)
  }).catch(() => { if (doc === active.value) status.value = '文档监听切换失败，保存时将重新检查文件' })
})
watch(anyDirty, value => { void SetDirty(value).catch(() => {}) })
watch(isPhone, () => { paneOpen.value = false })
watch(active, () => {
  nextTick(() => document.querySelector('.doc-tab.current')?.scrollIntoView({ block:'nearest', inline:'nearest' }))
})
function showWorkspace() {
  closeMenu()
  if (!multi.value) tabs.value = [active.value]
  multi.value = true
  paneOpen.value = true
}
function leaveWorkspace() {
  if (tabs.value.length > 1) {
    status.value = '请先关闭其余文档，再返回单文档模式'
    return
  }
  openRequest++ // Invalidate requests that bypassed the single-document discard prompt.
  multi.value = paneOpen.value = quickOpen.value = false
  missingTabs.value = []
}
function quickFind() {
  if (!multi.value) showWorkspace()
  quickOpen.value = true
}
function workspaceFolder(root: string, items: WorkspaceEntry[]) {
  showWorkspace()
  nextTick(() => pane.value?.replaceRoot(root, items))
}

async function flushBeforeSwitch() {
  if (saving.value || editorView?.composing) {
    status.value = '请先完成输入或等待保存'
    return false
  }
  if (dirty.value) {
    await writeDraftSnapshot()
    if (draftSnapshot || draftInFlight || saving.value || editorView?.composing) {
      status.value = '草稿尚未写入，请稍后重试'
      return false
    }
  }
  return true
}

function displayTab(doc: DocumentSession) {
  loadingFile = true
  const state = doc.editor
  activateDocument(doc)
  if (doc.mode) viewMode.value = isPhone.value ? coerceViewModeForPhone(doc.mode) : doc.mode
  loadEditorDocument(doc.source, state)
  renderDocument()
  updateTitle()
  status.value = doc.dirty ? '未保存' : ''
  if (isPhone.value) paneOpen.value = false
  nextTick(() => {
    if (active.value !== doc) return
    loadingFile = false
    if (editorView && viewMode.value !== 'preview') editorView.scrollDOM.scrollTop = doc.editorTop
  })
}

async function switchTab(doc: DocumentSession) {
  const request = ++openRequest
  if (doc === active.value) {
    if (isPhone.value) paneOpen.value = false
    return true
  }
  if (!await flushBeforeSwitch() || request !== openRequest || !tabs.value.includes(doc)) return false
  displayTab(doc)
  return true
}

function addTab(doc: DocumentSession) {
  const keep = tabs.value.filter(t => t.filePath || t.dirty || t.source)
  tabs.value = [...keep, doc]
  displayTab(doc)
}

async function closeTab(doc: DocumentSession) {
  if (doc.saving || !tabs.value.includes(doc) || (doc === active.value && editorView?.composing)) return
  if (doc.dirty) {
    if (await switchTab(doc)) closePrompt.value = true
    return
  }
  const index = tabs.value.indexOf(doc)
  const remaining = tabs.value.filter(d => d !== doc)
  if (!remaining.length) remaining.push(createDocumentSession())
  tabs.value = remaining
  if (doc === active.value) displayTab(remaining[Math.min(index, remaining.length - 1)])
}
async function finishClose(discard: boolean) {
  closePrompt.value = false
  const doc = active.value
  if (discard) {
    abandonDraftFor(doc.filePath)
    markClean()
  } else await save()
  if (active.value === doc && !doc.dirty) await closeTab(doc)
}

async function restoreTabs(startup: string) {
  const saved = readSession()
  if (!saved) return false
  const loaded = new Map<string,DocumentSession>()
  const session = documentSession
  const preferred = startup || saved.current
  const ordered = [...saved.documents].sort((a,b) => Number(sameFile(a.path, preferred)) - Number(sameFile(b.path, preferred)))
  // SAF evicts recents while opening files. Pin the entire restore set first.
  await SetWorkspaceDocuments('', '', saved.documents.map(item => item.path)).catch(() => {})
  if (documentSession !== session || dirty.value || !multi.value) return true
  for (const item of ordered) {
    try {
      const file = await ReadFileAt(item.path)
      if (!file?.path || !sameFile(file.path, item.path)) throw Error('unavailable')
      const doc = createDocumentSession(file)
      doc.mode = item.mode
      doc.folds = new Set(item.folds)
      loaded.set(item.path, doc)
    } catch { missingTabs.value.push(baseName(item.path)) }
    if (documentSession !== session || dirty.value || !multi.value) return true
  }
  if (!loaded.size) await SetWorkspaceDocuments('', '', []).catch(() => {})
  if (loaded.size) {
    tabs.value = saved.documents.flatMap(item => loaded.get(item.path) || [])
    displayTab(tabs.value.find(d => sameFile(d.filePath, preferred)) || tabs.value[0])
  }
  return !startup || tabs.value.some(d => sameFile(d.filePath, startup))
}
const retryAs = ref(false)
const fileSuffix = computed(() => displayPath.value.match(/\.[^./]{1,10}$/)?.[0] || '')
const saveLabel = computed(() => saving.value ? '保存中…' : dirty.value ? '未保存' : filePath.value ? '已保存' : '')

// D3: on a phone the outline is an overlay drawer; clicking an entry closes it
// so the reader lands back on the content. Desktop keeps the docked column.
function gotoOutlineMobile(o: OutlineItem) {
  gotoOutline(o)
  if (isPhone.value) outlineVisible.value = false
}
// D4: the 分屏 button is hidden on phones; clicking it is impossible there,
// but the guard keeps any other path (e.g. a stale stored value) safe too.
function setViewMode(mode: ViewMode) {
  if (isPhone.value && mode === 'split') mode = coerceViewModeForPhone(mode)
  if (immersive.value && mode !== 'preview') {
    // Leaving immersive reading restores the saved layout first, then applies
    // the requested view mode.
    void exitImmersive().then(() => {
      if (isPhone.value && mode === 'split') mode = coerceViewModeForPhone(mode)
      viewMode.value = mode
    })
    return
  }
  viewMode.value = mode
}

// ---- find & replace (v0.4.0 P1-04) ----
// Preview mode searches the rendered visible text; edit/split modes search the
// Markdown source. Replace always targets the editable source and is disabled
// in preview mode and for read-only documents.
const findVisible = ref(false)
const findText = ref('')
const replaceText = ref('')
const replaceOpen = ref(false)
const findCaseSensitive = ref(false)
const findRegex = ref(false)
const findInputEl = ref<HTMLInputElement | null>(null)
const replaceInputEl = ref<HTMLInputElement | null>(null)
const findMatches = ref<TextMatch[]>([])
const previewSearchOutcome = ref<PreviewSearchOutcome | null>(null)
const matchIndex = ref(0)
const findCapped = ref(false)
const findError = ref('')
let searchSeq = 0
let pendingSourceSeq = 0

const findScopeMode = computed(() => searchScope(viewMode.value))
const findCount = computed(() => {
  if (findScopeMode.value === 'rendered') return previewSearchOutcome.value?.matches.length || 0
  return findMatches.value.length
})
const findCountLabel = computed(() => {
  if (!findText.value || findError.value) return ''
  const n = findCount.value
  if (!n) return '无结果'
  const idx = Math.min(matchIndex.value, n - 1)
  return `${idx + 1}/${n}${findCapped.value ? '+' : ''}`
})
const findScopeHint = computed(() => {
  const scope = findScopeMode.value === 'rendered' ? '搜索范围：预览正文' : '搜索范围：Markdown 源码'
  const reason = replaceOpen.value ? replaceBlockedReason(viewMode.value, readonly.value) : ''
  return reason ? `${scope} · ${reason}` : scope
})
const replaceEnabled = computed(() => replaceAllowed(viewMode.value, readonly.value))

function currentSearchOptions(): SearchOptions {
  return { caseSensitive: findCaseSensitive.value, regex: findRegex.value }
}

function clearFindHighlights() {
  const root = previewEl.value
  if (root) clearPreviewHighlights(root)
  if (editorView) clearEditorSearchMarks(editorView)
}

function clearSearchState() {
  searchSeq += 1
  findMatches.value = []
  previewSearchOutcome.value = null
  findError.value = ''
  findCapped.value = false
  matchIndex.value = 0
  clearFindHighlights()
}

function finishPreviewSearch(outcome: PreviewSearchOutcome, resetIndex: boolean) {
  previewSearchOutcome.value = outcome
  findMatches.value = []
  findError.value = outcome.error
  findCapped.value = outcome.capped
  const n = outcome.matches.length
  if (resetIndex || matchIndex.value >= n) matchIndex.value = 0
  const root = previewEl.value
  if (!root) return
  if (outcome.error) {
    clearPreviewHighlights(root)
    clearEditorSearchMarks(editorView)
    return
  }
  applyPreviewHighlights(root, outcome, matchIndex.value)
  if (n) gotoPreviewMatch(matchIndex.value)
}

function applySplitPreviewHighlights(seq = searchSeq) {
  // The split preview shares the regex worker with the editable source.
  if (pendingSourceSeq === seq) return
  const root = previewEl.value
  if (!root) return
  if (!findVisible.value || !findText.value || viewMode.value !== 'split') return
  const opts = currentSearchOptions()
  if (groupedParagraphs && !opts.regex) {
    highlightGroups(root, findText.value, opts)
    return
  }
  clearPreviewHighlights(root)
  const blocks = collectPreviewBlocks(root)
  if (!opts.regex) {
    const outcome = findPreviewMatches(blocks, findText.value, opts)
    if (outcome.error) return
    applyPreviewHighlights(root, outcome, -1)
    return
  }
  const query = findText.value
  void searchTextsAsync(blocks.map((b) => b.text), query, opts).then((res) => {
    if (seq !== searchSeq || !findVisible.value || viewMode.value !== 'split' || findText.value !== query) return
    if (res.error) return
    const outcome = mapBlockMatchResults(blocks, res.results, MAX_SEARCH_MATCHES, res.error)
    outcome.capped = outcome.capped || res.capped
    const currentRoot = previewEl.value
    if (currentRoot === root) applyPreviewHighlights(root, outcome, -1)
  })
}

function finishSourceSearch(matches: TextMatch[], error: string, capped: boolean, resetIndex: boolean) {
  findMatches.value = matches
  previewSearchOutcome.value = null
  findError.value = error
  findCapped.value = capped
  if (resetIndex || matchIndex.value >= matches.length) matchIndex.value = 0
  if (error) {
    clearFindHighlights()
    return
  }
  if (editorView) setEditorSearchMarks(editorView, matches, matchIndex.value)
  if (viewMode.value === 'split' && !previewStale) applySplitPreviewHighlights()
  else if (viewMode.value !== 'split') clearPreviewHighlights(previewEl.value)
  if (matches.length && !editorView?.hasFocus && viewMode.value !== 'preview') gotoMatch(matchIndex.value)
}

async function recomputeSearch(resetIndex = false) {
  const seq = ++searchSeq
  const query = findText.value
  const opts = currentSearchOptions()
  if (opts.regex) {
    findMatches.value = []
    previewSearchOutcome.value = null
    findCapped.value = false
    findError.value = ''
    clearFindHighlights()
  }
  if (!findVisible.value || !query) {
    findMatches.value = []
    previewSearchOutcome.value = null
    findError.value = ''
    findCapped.value = false
    clearFindHighlights()
    if (!query) matchIndex.value = 0
    return
  }
  if (findScopeMode.value === 'rendered') {
    const root = previewEl.value
    if (!root) {
      findMatches.value = []
      previewSearchOutcome.value = null
      return
    }
    clearPreviewHighlights(root)
    clearEditorSearchMarks(editorView)
    const blocks = collectPreviewBlocks(root)
    if (!opts.regex) {
      const outcome = findPreviewMatches(blocks, query, opts)
      if (seq !== searchSeq) return
      finishPreviewSearch(outcome, resetIndex)
      return
    }
    const res = await searchTextsAsync(blocks.map((b) => b.text), query, opts)
    if (seq !== searchSeq) return
    if (res.error) {
      finishPreviewSearch({ matches: [], error: res.error, capped: false, blocks }, resetIndex)
      return
    }
    const outcome = mapBlockMatchResults(blocks, res.results, MAX_SEARCH_MATCHES, res.error)
    outcome.capped = outcome.capped || res.capped
    finishPreviewSearch(outcome, resetIndex)
    return
  }
  const text = source.value
  if (!opts.regex) {
    const out = findMatchesInText(text, query, opts)
    if (seq !== searchSeq) return
    finishSourceSearch(out.matches, out.error, out.capped, resetIndex)
    return
  }
  pendingSourceSeq = seq
  const res = await searchTextsAsync([text], query, opts)
  if (seq !== searchSeq) return
  pendingSourceSeq = 0
  if (res.error) {
    finishSourceSearch([], res.error, false, resetIndex)
    return
  }
  const r = res.results[0] || { matches: [], capped: false }
  finishSourceSearch(r.matches, '', r.capped || res.capped, resetIndex)
}

function gotoPreviewMatch(index: number) {
  const root = previewEl.value
  const outcome = previewSearchOutcome.value
  if (!root || !outcome) return
  if (!markPreviewCurrent(root, index)) {
    clearPreviewHighlights(root)
    outcome.blocks = collectPreviewBlocks(root)
    applyPreviewHighlights(root, outcome, index)
    if (!markPreviewCurrent(root, index)) scrollPreviewMatchTarget(outcome, index)
  }
}

function gotoMatch(i: number) {
  const n = findScopeMode.value === 'rendered'
    ? previewSearchOutcome.value?.matches.length || 0
    : findMatches.value.length
  if (!n) return
  matchIndex.value = ((Math.trunc(i) % n) + n) % n
  if (findScopeMode.value === 'rendered') {
    gotoPreviewMatch(matchIndex.value)
    return
  }
  const m = findMatches.value[matchIndex.value]
  if (!m) return
  if (editorView && viewMode.value !== 'preview') {
    // Keep focus in the search field so repeated Enter never edits the selection.
    scrollLockUntil = Date.now() + 60
    editorView.dispatch({
      selection: { anchor: m.from, head: m.to },
      effects: EditorView.scrollIntoView(m.from, { y: 'center' }),
    })
    setEditorSearchMarks(editorView, findMatches.value, matchIndex.value)
    if (viewMode.value === 'split') {
      const line = source.value.slice(0, m.from).split('\n').length
      scrollPreviewToLine(line)
    }
  }
}

function openFind(withReplace = false) {
  closeMenu()
  readingSettingsVisible.value = false
  findVisible.value = true
  if (withReplace) replaceOpen.value = true
  void recomputeSearch(true)
  nextTick(() => {
    findInputEl.value?.focus()
    findInputEl.value?.select()
  })
}

function closeFind() {
  findVisible.value = false
  replaceOpen.value = false
  clearSearchState()
}

function findNext(back: boolean) {
  if (!findText.value) return
  if (!findCount.value) {
    void recomputeSearch()
    return
  }
  gotoMatch(back ? matchIndex.value - 1 : matchIndex.value + 1)
}

function toggleFindOption(which: 'case' | 'regex') {
  if (which === 'case') findCaseSensitive.value = !findCaseSensitive.value
  else findRegex.value = !findRegex.value
}

function toggleReplaceOpen() {
  replaceOpen.value = !replaceOpen.value
  if (replaceOpen.value && isPhone.value) nextTick(() => replaceInputEl.value?.focus())
}

function doReplaceOne() {
  if (!replaceEnabled.value) {
    const reason = replaceBlockedReason(viewMode.value, readonly.value)
    if (reason) status.value = reason
    return
  }
  const matches = findMatches.value
  if (!matches.length || !editorView) return
  if (matchIndex.value >= matches.length) matchIndex.value = 0
  const m = matches[matchIndex.value]
  const insert = expandReplacement(replaceText.value, m, findRegex.value)
  editorView.dispatch({
    changes: { from: m.from, to: m.to, insert },
    selection: { anchor: m.from + insert.length },
  })
  // Source edits mark the document dirty in a watcher that clears stale
  // status text; surface the replacement count after that flush.
  void nextTick(() => { status.value = '已替换 1 处' })
  void recomputeSearch(false)
}

function doReplaceAll() {
  if (findCapped.value) return
  if (!replaceEnabled.value) {
    const reason = replaceBlockedReason(viewMode.value, readonly.value)
    if (reason) status.value = reason
    return
  }
  const matches = findMatches.value
  if (!matches.length || !editorView) return
  const edits = replacementEdits(matches, replaceText.value, findRegex.value)
  if (!edits.length) return
  // One transaction for every edit => a single CodeMirror undo step.
  editorView.dispatch({ changes: edits })
  const count = edits.length
  void nextTick(() => { status.value = `已替换 ${count} 处` })
  matchIndex.value = 0
  void recomputeSearch(true)
}

function onFindInputEnter(e: KeyboardEvent) {
  if (e.key !== 'Enter' || e.isComposing || e.keyCode === 229) return
  e.preventDefault()
  findNext(e.shiftKey)
}

function onReplaceInputEnter(e: KeyboardEvent) {
  if (e.key !== 'Enter' || e.isComposing || e.keyCode === 229) return
  e.preventDefault()
  doReplaceOne()
}

watch(findText, () => {
  if (findVisible.value) void recomputeSearch(false)
})
watch([findCaseSensitive, findRegex], () => {
  if (findVisible.value) void recomputeSearch(true)
})

// ---- display name / title / dirty ----
// The one name every UI surface uses: provider DISPLAY_NAME (Android) or path
// basename (desktop), with the untitled fallback. Named so the toolbar, saveAs,
// the status bar and the file-changed dialog can never drift apart.
const displayPath = computed(() => selectDisplayName(currentName.value, filePath.value))

function updateTitle() {
  const name = currentName.value || (filePath.value ? baseName(filePath.value) : '无标题')
  // Dirty marker goes BEFORE the filename: OS title bars truncate long titles
  // at the end, so a trailing `*` disappears exactly when names are longest.
  SetTitle(`simplify2md — ${dirty.value ? '● ' : ''}${name}`).catch(() => {})
}

function markDirty() {
  const wasClean = !dirty.value
  if (wasClean) status.value = ''
  dirty.value = true
  SetDirty(true).catch(() => {})
  updateTitle()
  scheduleDraftSave()
}

function markClean() {
  dirty.value = false
  SetDirty(anyDirty.value).catch(() => {})
  updateTitle()
}

// Legacy 'untitled' remains valid for recovery. New unnamed documents have unique keys.
async function draftKey(path: string, owner = active.value): Promise<string> {
  return path ? sha1Hex(path) : owner.unnamed
}

async function sha1Hex(s: string): Promise<string> {
  const data = new TextEncoder().encode(s)
  const buf = await crypto.subtle.digest('SHA-1', data)
  return Array.from(new Uint8Array(buf))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('')
}

function cancelDraftTimers() {
  if (draftIdleTimer) clearTimeout(draftIdleTimer)
  if (draftSaveTimer) clearTimeout(draftSaveTimer)
  draftIdleTimer = draftSaveTimer = null
}

function scheduleDraftSave() {
  if (!dirty.value) return
  draftSnapshot = { owner: active.value, path: filePath.value, content: source.value }
  if (draftIdleTimer) clearTimeout(draftIdleTimer)
  draftIdleTimer = setTimeout(writeDraftSnapshot, DRAFT_IDLE_MS)
  // Keep the deadline from the first edit even when every idle timer is reset.
  draftSaveTimer ??= setTimeout(() => {
    draftSaveTimer = null
    void writeDraftSnapshot()
  }, DRAFT_INTERVAL_MS)
}

async function writeDraftSnapshot() {
  const snap = draftSnapshot
  if (!snap || !dirty.value || snap.owner !== active.value || snap.path !== filePath.value ||
      snap.content !== source.value || editorView?.composing) return
  cancelDraftTimers()
  if (draftInFlight) {
    await draftInFlight
    if (draftSnapshot && (draftSnapshot !== snap || !draftError.value)) await writeDraftSnapshot()
    return
  }
  draftInFlight = persistDraft(snap)
  try {
    await draftInFlight
  } finally {
    draftInFlight = null
  }
}

// Pair the disk baseline with the exact draft. A crash between the two writes
// or a legacy snapshot leaves the baseline unknown and requires confirmation.
async function recoveredBaseline(key: string, text: string): Promise<string> {
  try {
    const record = JSON.parse(localStorage.getItem('mdview.draftBase.' + key) || 'null')
    if (typeof record?.baseline === 'string' && record.content === await sha1Hex(text)) return record.baseline
  } catch { /* Missing storage cannot establish a baseline. */ }
  return ''
}

async function removeDraft(key: string) {
  await ClearDraft(key)
  try { localStorage.removeItem('mdview.draftBase.' + key) } catch { /* unavailable */ }
}

async function persistDraft(snap: NonNullable<typeof draftSnapshot>) {
  const token = draftAbandonToken
  try {
    const key = await draftKey(snap.path, snap.owner)
    await clearingDraft
    if (token !== draftAbandonToken) return
    const baseline = snap.owner.recoveredFrom ?? snap.owner.baseline
    const content = snap.path ? await sha1Hex(snap.content) : ''
    if (token !== draftAbandonToken) return
    if (snap.path) {
      try { localStorage.removeItem('mdview.draftBase.' + key) } catch { /* unavailable */ }
    }
    await SaveDraft(key, snap.content)
    if (snap.path && token === draftAbandonToken) {
      try { localStorage.setItem('mdview.draftBase.' + key, JSON.stringify({baseline, content})) } catch { /* require confirmation */ }
    }
    if (token !== draftAbandonToken) {
      // The native save may finish after a discard. No later draft starts before this cleanup.
      await removeDraft(key)
      return
    }
    draftError.value = ''
    if (draftSnapshot === snap) draftSnapshot = null
  } catch {
    if (token === draftAbandonToken) draftError.value = '草稿写入失败，最新修改可能无法恢复'
  }
}

function abandonDraftFor(path: string) {
  draftAbandonToken++
  cancelDraftTimers()
  draftSnapshot = null
  draftError.value = ''
  const key = draftKey(path)
  clearingDraft = clearingDraft.then(async () => removeDraft(await key)).catch(() => {})
}

function editorState(text: string) {
  const owner = active.value
  return createMarkdownState(text, theme.value === 'dark', (t) => { owner.source = t })
}

// Relative images are bound to both the document location and the YAML root.
// Replacing those bindings also invalidates already hydrated, retained blocks.
function resetDocumentImages(root: string | null) {
  imageRoot.value = root
  imageGeneration++
  imageObserver?.disconnect()
  imageInFlight.clear()
  imageCache.clear()
  imageFailures.clear()
  imageSizes.clear()
  pendingPreviewFullReplace = true
}

function loadEditorDocument(text: string, cached: DocumentSession['editor'] = null) {
  documentSession++
  outlineQuery.value = ''
  closePrompt.value = false
  openRequest++
  resetPreviewPipeline()
  fileChangedVisible.value = false
  saveAsUtf8ConfirmVisible.value = false
  backupSettingsVisible.value = false
  backupList.value = []
  backupListLoading.value = false
  restoringBackupId.value = ''
  conflictVisible.value = false
  conflictInfo.value = null
  resetDocumentImages(extractImageRoot(text))
  closeFind()
  closeMathViewer()
  closeGallery()
  saveError.value = ''
  status.value = ''
  closeMenu()
  // A fresh state clears undo AND redo, even for files with identical contents.
  const state = cached || editorState(text)
  active.value.editor = state
  editorView?.setState(state)
  if (cached && editorView) {
    clearEditorSearchMarks(editorView)
    setEditorHighlight(editorView, theme.value === 'dark')
  }
  // Use CodeMirror's LF offsets for find and stats. SaveFile restores fileNewline.
  source.value = state.doc.toString()
}

function applyLoaded(r: OpenResultLike) {
  // Discard the previous draft only after the picker and read succeeded.
  if (dirty.value) abandonDraftFor(filePath.value)
  loadingFile = true
  const replacement = createDocumentSession(r)
  if (multi.value) tabs.value = tabs.value.map(d => d === active.value ? replacement : d)
  activateDocument(replacement)
  loadEditorDocument(r.content)
  markClean()
  refreshRecents()
  renderDocument()
  void nextTick(() => { loadingFile = false })
}

function readErrorMessage(error: unknown) {
  return /permission denial|permission denied|securityexception/i.test(String(error))
    ? '无法读取文件，请重新授权或另存为'
    : String(error)
}

async function openDocument(read: () => Promise<OpenResultLike>, reload = false): Promise<boolean> {
  const request = ++openRequest
  const text = source.value
  const path = filePath.value
  const wasDirty = dirty.value
  try {
    const file = await read()
    if (!file?.path) throw Error('无法读取文件，请检查路径或文件夹授权')
    if (request !== openRequest || path !== filePath.value) return false
    if (text !== source.value || (!wasDirty && dirty.value)) {
      status.value = '文档已编辑，请重新打开目标文件'
      return false
    }
    if (multi.value && !reload) {
      const existing = tabs.value.find(d => sameFile(d.filePath, file.path))
      if (existing) return switchTab(existing)
      if (!await flushBeforeSwitch() || request !== openRequest) return false
      // A recovered, unnamed copy may still own this path's native draft key.
      if (tabs.value.some(d => !d.filePath && d.dirty)) {
        const key = await draftKey(file.path)
        const copy = tabs.value.find(d => !d.filePath && d.unnamed === key)
        if (copy && copy.dirty) {
          const newKey = createDocumentSession().unnamed
          await SaveDraft(newKey, copy.source)
          if (request !== openRequest || !tabs.value.includes(copy)) return false
          copy.unnamed = newKey
          await removeDraft(key)
        }
        if (request !== openRequest || !await flushBeforeSwitch() || request !== openRequest) return false
      }
      addTab(createDocumentSession(file))
      void refreshRecents()
    } else applyLoaded(file)
    return true
  } catch (e: unknown) {
    if (request === openRequest && !/cancelled/i.test(String(e))) status.value = readErrorMessage(e)
    return false
  }
}

function currentLine() {
  if (viewMode.value === 'preview' && previewEl.value) return currentPreviewSourceLine(previewEl.value)
  const state = editorView?.state
  return state ? state.doc.lineAt(state.selection.main.head).number : 1
}

async function jumpToPlace(place: Place) {
  if (!await loadPath(place.path)) return
  await nextTick()
  if (!sameFile(filePath.value, place.path) || !place.line) return
  const line = place.anchor ? locate(place, source.value) : place.line
  const view = editorView
  if (!line || !view || line > view.state.doc.lines) {
    status.value = '位置已失效或存在多个相同段落，请重新定位'
    return
  }
  const row = view.state.doc.line(line)
  const offset = place.term ? row.text.toLowerCase().indexOf(place.term) : 0
  if (offset<0 || (!place.anchor && place.context && !row.text.includes(place.context))) {
    status.value = '内容已变化，请重新搜索'
    return
  }
  scrollLockUntil = Date.now() + 100
  const anchor = Math.min(row.to,row.from+offset)
  view.dispatch({ selection:{anchor, head:Math.min(row.to, anchor+(place.term?.length||0))},
    effects:EditorView.scrollIntoView(anchor,{y:'center'}) })
  if (viewMode.value !== 'edit') scrollPreviewToLine(line)
  status.value = '已定位到第 ' + line + ' 行'
}

function loadPath(path: string) {
  const found = multi.value && tabs.value.find(d => sameFile(d.filePath, path))
  if (found) return switchTab(found)
  return openDocument(() => ReadFileAt(path))
}

// A document switch (recent dropdown, second-instance open-path, preview .md
// link, or the open dialog) must not silently discard unsaved edits. When the
// current doc is dirty we ask for confirmation and defer the switch; the startup
// restore path and reloadFromDisk manage their own modals and skip this guard.
function requestSwitch(action: () => void) {
  if (multi.value || !dirty.value) {
    action()
    return
  }
  void writeDraftSnapshot()
  pendingSwitchAction.value = action
  switchConfirmVisible.value = true
}

function confirmSwitch() {
  const action = pendingSwitchAction.value
  pendingSwitchAction.value = null
  switchConfirmVisible.value = false
  action?.()
}

function cancelSwitch() {
  pendingSwitchAction.value = null
  switchConfirmVisible.value = false
}

// Body of the mdview:open-text handler (todo 18): load the shared text as an
// unnamed, dirty, writable document. Called only through requestSwitch.
async function applyOpenText(payload: OpenTextPayload) {
  if (multi.value) {
    if (!await flushBeforeSwitch()) return
    const doc = createDocumentSession()
    doc.source = payload.content
    addTab(doc)
    markDirty()
    return
  }
  if (dirty.value) abandonDraftFor(filePath.value)
  loadingFile = true
  activateDocument(createDocumentSession({
    path: payload.filePath, content: payload.content, encoding: 'utf-8', newline: 'lf',
  }))
  loadEditorDocument(payload.content)
  markDirty()
  renderDocument()
  void nextTick(() => { loadingFile = false })
}

function open() {
  closeMenu()
  requestSwitch(() => { void openDocument(OpenFile) })
}

function save() {
  return writeDocument(saveAction({ filePath: filePath.value, readonly: readonly.value }) === 'saveAs')
}

function saveAs() {
  return writeDocument(true)
}

async function createPreOverwriteBackup(path: string) {
  if (!autoBackup.value) return
  try {
    await CreateBackup(path)
  } catch (e: unknown) {
    // Abort rather than overwrite without the promised snapshot.
    throw new Error('auto-backup-failed: ' + errorMessage(e))
  }
}

async function writeDocument(asNew: boolean, utf8 = false, confirmed?: string) {
  if (saving.value) return
  const owner = active.value
  owner.saving = true
  const session = documentSession
  const originalPath = filePath.value
  const current = () => session === documentSession && originalPath === filePath.value
  try {
    const path = asNew ? await PickSavePath(displayPath.value) : originalPath
    if (!path || !current()) return
    if (multi.value && tabs.value.some(d => d !== owner && sameFile(path, d.filePath))) {
      status.value = '目标文档已在其他标签打开，请选择其他文件'
      return
    }
    const text = source.value
    const encoding = utf8 ? 'utf-8' : fileEnc.value
    const newline = fileNewline.value
    let target
    try {
      const state = await GetFileState(path)
      const base = owner.recoveredFrom ?? owner.baseline
      target = planSaveTarget(state, sameFile(path, originalPath) ? base : null, confirmed)
    } catch (error) {
      if (!current() || !sameFile(path, originalPath)) throw error
      conflictInfo.value = { kind: 'unreadable', message: describeReadError(errorMessage(error)), path, utf8 }
      conflictVisible.value = true
      return
    }
    if (!current()) return
    const { expected, conflict } = target
    if (conflict) {
      conflictInfo.value = { ...conflict, path, expected, utf8 }
      conflictVisible.value = true
      return
    }
    if (expected) await createPreOverwriteBackup(path)
    if (!current()) return
    const digest = await SaveFile(path, text, encoding, newline, expected)
    const result = saveCompletion(current(), digest, text, source.value)
    if (result === 'ignore') return
    active.value.baseline = digest
    owner.recoveredFrom = null
    fileEnc.value = encoding
    saveError.value = ''
    status.value = ''
    if (asNew) finalizeSaveAs(path)
    if (result === 'clean') {
      markClean()
      abandonDraftFor(path)
    } else {
      scheduleDraftSave()
    }
  } catch (e: unknown) {
    if (current() && !/cancelled/i.test(String(e))) {
      retryAs.value = asNew
      retryUtf8 = utf8
      await handleUnmappableSave(e)
    }
  } finally {
    owner.saving = false
  }
}

function finalizeSaveAs(p: string) {
  const oldPath = filePath.value
  persistReadingPositionNow()
  if (oldPath !== p) {
    abandonDraftFor(oldPath)
    readingPositions = moveReadingPosition(readingPositions, documentKey(active.value), p)
    saveReadingPositions()
    filePath.value = p
    resetDocumentImages(extractImageRoot(source.value))
    renderDocument()
  }
  readonly.value = false
  currentName.value = ''
  const session = documentSession
  void refreshRecents().then(() => {
    if (session !== documentSession || filePath.value !== p) return
    currentName.value = recents.value.find(e => e.id === p)?.name || ''
    updateTitle()
  })
}

// A SaveFile rejection carrying `encoding-unmappable` means the document is
// byte-fidelity and the new non-Latin-1 input cannot be written under its
// original encoding. The reject path must NOT clear dirty or drop the draft;
// only a confirmed "另存为 UTF-8" proceeds, and only then does fileEnc flip.
async function handleUnmappableSave(e: unknown) {
  const message = errorMessage(e)
  if (remedyForToken(message) !== 'save-as-utf8') {
    saveError.value = describeSaveError(message)
    return
  }
  saveAsUtf8ConfirmVisible.value = true
}

function cancelConflict() {
  conflictVisible.value = false
  conflictInfo.value = null
  status.value = '已取消保存，编辑内容保留'
}

function conflictSaveAs() {
  const utf8 = conflictInfo.value?.utf8
  conflictVisible.value = false
  conflictInfo.value = null
  void writeDocument(true, utf8)
}

async function overwriteConflict() {
  const info = conflictInfo.value
  conflictVisible.value = false
  conflictInfo.value = null
  if (info && sameFile(info.path, filePath.value)) await writeDocument(false, info.utf8, info.expected)
}

function formatTimestamp(ms: number): string {
  const d = new Date(ms)
  return Number.isNaN(d.getTime()) ? '未知时间' : d.toLocaleString()
}

function formatDraftTimestamp(seconds: number): string {
  return formatTimestamp(seconds * 1000)
}

// ---- backup history dialog (P0-02) ----
async function refreshBackupList() {
  const path = filePath.value
  const session = documentSession
  backupSettingsError.value = ''
  if (!path) {
    backupList.value = []
    return
  }
  backupListLoading.value = true
  try {
    const list = (await ListBackups(path)) || []
    if (session !== documentSession || path !== filePath.value) return
    backupList.value = [...list]
      .filter((b) => b && typeof b.id === 'string')
      .sort((a, b) => Number(b.id) - Number(a.id) || (a.id < b.id ? 1 : -1))
  } catch (e: unknown) {
    if (session !== documentSession) return
    backupList.value = []
    backupSettingsError.value = '读取备份列表失败：' + errorMessage(e)
  } finally {
    if (session === documentSession) backupListLoading.value = false
  }
}

function openBackupSettings() {
  closeMenu()
  backupSettingsVisible.value = true
  void refreshBackupList()
}

const comparison = shallowRef<{ backup:BackupContentLike; text:string; session:number; diff:ReturnType<typeof compareLines> }>()
watch(backupSettingsVisible, () => { comparison.value = undefined }, {flush:'sync'})

async function previewBackup(info: BackupInfoLike) {
  const path = filePath.value
  if (!path || restoringBackupId.value) return
  const session = documentSession
  const text = source.value
  comparison.value = undefined
  restoringBackupId.value = info.id
  backupSettingsError.value = ''
  try {
    const backup: BackupContentLike | null = await LoadBackup(path, info.id)
    if (!backup || filePath.value !== path || session !== documentSession) return
    if (text !== source.value) {
      backupSettingsError.value = '文档已编辑，请重新选择备份'
      return
    }
    if (backupSettingsVisible.value) comparison.value = {backup, text, session, diff:compareLines(backup.content,text)}
  } catch (e: unknown) {
    if (session !== documentSession) return
    backupSettingsError.value = '载入备份失败：' + errorMessage(e)
  } finally {
    if (session === documentSession) restoringBackupId.value = ''
  }
}

function confirmRestore() {
  const item = comparison.value
  if (!item || saving.value || item.session !== documentSession || item.text !== source.value) {
    backupSettingsError.value = '当前文档已变化或正在保存，请重新对比'
    return
  }
  loadingFile = true
  loadEditorDocument(item.backup.content)
  fileEnc.value = item.backup.encoding || 'utf-8'
  fileNewline.value = item.backup.newline || 'lf'
  markDirty()
  renderDocument()
  void nextTick(() => { loadingFile = false })
  status.value = '已载入备份，保存前不会修改原文件'
}

function confirmSaveAsUtf8() {
  saveAsUtf8ConfirmVisible.value = false
  void writeDocument(true, true)
}

async function confirmExit() {
  flushCurrentReadingPosition()
  if (multi.value) {
    for (const doc of tabs.value) {
      if (doc !== active.value && doc.dirty) await removeDraft(await draftKey(doc.filePath, doc))
    }
  }
  if (dirty.value) abandonDraftFor(filePath.value)
  await clearingDraft
  ConfirmExit()
}

async function saveAndExit() {
  exitConfirmVisible.value = false
  const pending = multi.value ? tabs.value.filter(d => d.dirty) : [active.value]
  for (const doc of pending) {
    if (doc !== active.value && !await switchTab(doc)) return
    await save()
    if (doc.dirty) return
  }
  await clearingDraft
  if (!anyDirty.value) ConfirmExit()
}

async function reloadFromDisk() {
  fileChangedVisible.value = false
  if (filePath.value) await openDocument(() => ReadFileAt(filePath.value), true)
}

async function refreshRecents() {
  try {
    recents.value = (await GetRecents()) || []
  } catch {
    /* ignore */
  }
}

async function clearRecentList() {
  try {
    await ClearRecents()
    recents.value = []
    status.value = '已清空最近记录'
  } catch (err: unknown) {
    status.value = String(err)
  }
}

function openRecent(path: string) {
  requestSwitch(() => { void loadPath(path) })
}

// Route clicks inside the preview via delegation. Priority order:
// 1. copy button (injected into code blocks),
// 2. image → lightbox (an <a>-wrapped image intentionally opens the lightbox
//    instead of the link — image-first is the product decision for v0.2.0),
// 3. links (external → system browser, anchors → scroll, relative .md → open).
// The WebView itself must never navigate away.
function onPreviewClick(e: MouseEvent) {
  const target = e.target as HTMLElement
  // (1) Copy-code button.
  const btn = target.closest('.copy-btn')
  if (btn) {
    const pre = btn.closest('pre')
    const code = pre?.querySelector('code')
    if (code) {
      // Plan todo 20(a): navigator.clipboard is the ONLY clipboard path — no
      // bridge fallback (the fixed @bridge export set has no clipboard API).
      // A missing API or a denied permission must surface "复制失败", never
      // throw or fall back.
      try {
        navigator.clipboard
          .writeText(code.textContent || '')
          .then(() => {
            btn.textContent = '已复制'
            setTimeout(() => { btn.textContent = '复制' }, 1500)
          })
          .catch(() => {
            btn.textContent = '复制失败'
            setTimeout(() => { btn.textContent = '复制' }, 1500)
          })
      } catch {
        btn.textContent = '复制失败'
        setTimeout(() => { btn.textContent = '复制' }, 1500)
      }
    }
    return
  }
  // (2) Formula → math viewer (v0.4.0 P1-02). Ignore clicks made while
  // selecting text so copying formula text does not pop the overlay.
  const mathEl = target.closest<HTMLElement>('.md-math')
  if (mathEl) {
    const sel = window.getSelection()
    if (sel && !sel.isCollapsed && sel.rangeCount) {
      try {
        if (sel.getRangeAt(0).intersectsNode(mathEl)) return
      } catch {
        /* ignore detached selection */
      }
    }
    e.preventDefault()
    openMathViewer(mathEl)
    return
  }
  // (3) Image → gallery viewer. Read the clicked node's src directly; skip
  // lazy placeholders or empty src so a 1×1 placeholder never opens blank.
  const img = target.closest('img')
  if (img) {
    if (img.dataset.lazy || !img.getAttribute('src')) return
    e.preventDefault()
    openGalleryForImage(img)
    return
  }
  // (4) Links.
  const a = target.closest('a')
  if (!a) {
    handleImmersiveTap(e)
    return
  }
  const href = a.getAttribute('href')
  if (!href) return
  if (href.startsWith('#')) {
    e.preventDefault()
    let id = href.slice(1)
    try { id = decodeURIComponent(id) } catch { /* keep raw */ }
    const el = previewEl.value?.querySelector('[id="' + CSS.escape(id) + '"]')
    el?.scrollIntoView({ behavior: 'smooth' })
    return
  }
  if (/^(https?|mailto):/i.test(href)) {
    e.preventDefault()
    // wailsjs types BrowserOpenURL as void but it returns a promise at runtime.
    Promise.resolve(BrowserOpenURL(href)).catch(() => {})
    return
  }
  e.preventDefault()
  if (/\.md(?:ark)?\b/i.test(href) && filePath.value) {
    // Relative links may carry a #fragment and URL-encoded chars; strip the
    // fragment and decode so `子目录/文件%20名.md#节` resolves on disk.
    const raw = href.split('#')[0].split('?')[0]
    let rel = raw
    try { rel = decodeURIComponent(raw) } catch { /* keep raw */ }
    // Plan todo 20(c): explicit resolution. Desktop keeps directory joining;
    // Android constructs the child document URI the same way todo 13 builds
    // relative-image URIs (tree-formed buildDocumentUriUsingTree shape), and
    // answers with a status-bar prompt when the target is outside a granted
    // tree — never silently doing nothing.
    const resolution = resolveRelativeMdLink(rel, filePath.value)
    if (resolution.action === 'prompt') {
      status.value = resolution.message
      return
    }
    requestSwitch(() => {
      void loadPath(resolution.target).then((ok) => {
        // A rejected open (e.g. the provider refuses the constructed URI)
        // must still guide the user instead of leaving only a raw error.
        if (!ok) status.value = '相对链接打开失败：' + resolution.target
      })
    })
  }
}

// ---- math viewer (v0.4.0 P1-02) ----
function openMathViewer(el: HTMLElement) {
  const rawSource = decodeMathSource(el.dataset.mathSrc)
  const error = decodeMathSource(el.dataset.mathError)
  const line = parseInt(el.dataset.mathLine || '0', 10) || 0
  let occurrence = 0
  for (const prior of Array.from(previewEl.value?.querySelectorAll<HTMLElement>('.md-math') ?? [])) {
    if (prior === el) break
    if (prior.dataset.mathLine === el.dataset.mathLine && prior.dataset.mathSrc === el.dataset.mathSrc) occurrence++
  }
  mathViewer.value = {
    occurrence,
    source: rawSource,
    html: error ? '' : el.innerHTML,
    error,
    line,
  }
}

function closeMathViewer() {
  mathViewer.value = null
}

function locateMathViewer(payload: { source: string; line: number }) {
  const loc = locateMathSource(source.value, payload.source, payload.line, mathViewer.value?.occurrence)
  const message = loc.exact
    ? `已定位到公式源码（第 ${loc.line} 行）`
    : `已定位到公式所在行（第 ${loc.line} 行）`
  mathViewer.value = null
  const showEditor = () => {
    if (viewMode.value !== 'edit') setViewMode('edit')
    nextTick(() => {
      const view = editorView
      if (!view) return
      const max = view.state.doc.length
      const from = Math.min(max, Math.max(0, loc.from))
      const to = Math.min(max, Math.max(from, loc.to))
      view.focus()
      view.dispatch({
        selection: { anchor: from, head: to },
        effects: EditorView.scrollIntoView(from, { y: 'center' }),
      })
      status.value = message
    })
  }
  if (immersive.value) void exitImmersive().then(showEditor)
  else showEditor()
}

// ---- image gallery viewer (v0.4.0 P1-03) ----
function galleryItemFromImg(img: HTMLImageElement): GalleryItem | null {
  const raw = img.dataset.origSrc || img.dataset.lazySrc || img.getAttribute('src') || ''
  if (!raw || raw.startsWith('data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA')) {
    return null
  }
  const local = isLocalImageSrc(raw)
  const key = filePath.value + '|' + raw
  const size = local ? imageSizes.get(key) ?? null : null
  return { src: raw, alt: img.getAttribute('alt') || '', local, size }
}

function openGalleryForImage(img: HTMLImageElement) {
  const root = previewEl.value
  if (!root) return
  const imgs = Array.from(root.querySelectorAll<HTMLImageElement>('img'))
  const items: GalleryItem[] = []
  let clickedIndex = -1
  for (const el of imgs) {
    const item = galleryItemFromImg(el)
    if (!item) continue
    if (el === img) clickedIndex = items.length
    items.push(item)
  }
  if (!items.length) return
  if (clickedIndex < 0) clickedIndex = 0
  galleryItems.value = items
  galleryIndex.value = clickedIndex
  galleryVisible.value = true
  void loadGalleryIndex(clickedIndex)
}

function galleryFailureReason(message: string): string {
  const hint = imageStatusHint(message)
  if (hint) return hint
  return classifyImageFailure(message).label
}

async function loadGalleryIndex(index: number, force = false) {
  const item = galleryItems.value[index]
  if (!item) return
  const gen = ++galleryGen
  galleryError.value = ''
  galleryUrl.value = ''
  if (!item.local) {
    galleryLoading.value = false
    galleryUrl.value = item.src
    return
  }
  const key = filePath.value + '|' + item.src
  if (!force) {
    const cached = imageCache.get(key)
    if (cached !== undefined) {
      if (cached) {
        const size = imageSizes.get(key)
        if (typeof size === 'number' && item.size == null) {
          galleryItems.value = galleryItems.value.map((it, i) => (i === index ? { ...it, size } : it))
        }
        galleryUrl.value = cached
        galleryLoading.value = false
      } else {
        galleryError.value = galleryFailureReason(imageFailures.get(key) || 'image-load-failed')
        galleryLoading.value = false
      }
      return
    }
  }
  galleryLoading.value = true
  try {
    const r: ImageDataLike | null = await LoadImageForSrc(item.src, filePath.value, imageRoot.value || '')
    if (gen !== galleryGen) return
    let url = ''
    if (r?.url) url = r.url
    else if (r?.b64) url = `data:${r.mime};base64,${r.b64}`
    if (!url) throw new Error('image-load-failed')
    imageCache.set(key, url)
    imageFailures.delete(key)
    if (typeof r?.size === 'number' && Number.isFinite(r.size) && r.size > 0) {
      imageSizes.set(key, r.size)
      galleryItems.value = galleryItems.value.map((it, i) => (i === index ? { ...it, size: r.size } : it))
    }
    galleryUrl.value = url
    galleryLoading.value = false
  } catch (e: unknown) {
    if (gen !== galleryGen) return
    const message = errorMessage(e)
    imageCache.set(key, '')
    imageFailures.set(key, message)
    galleryError.value = galleryFailureReason(message)
    galleryLoading.value = false
  }
}

function switchGallery(delta: number) {
  const next = nextGalleryIndex(galleryIndex.value, galleryItems.value.length, delta)
  if (next === galleryIndex.value) return
  galleryIndex.value = next
  void loadGalleryIndex(next)
}

function retryGallery() {
  const index = galleryIndex.value
  const item = galleryItems.value[index]
  if (!item) return
  if (item.local) {
    const key = filePath.value + '|' + item.src
    imageCache.delete(key)
    imageFailures.delete(key)
    imageInFlight.delete(key)
  }
  void loadGalleryIndex(index, true)
}

function closeGallery() {
  galleryGen += 1
  galleryVisible.value = false
  galleryItems.value = []
  galleryIndex.value = 0
  galleryUrl.value = ''
  galleryLoading.value = false
  galleryError.value = ''
}

function describeImageActionFailure(message: string, action: 'save' | 'reveal'): string {
  if (/image-permission|permission|denied|eacces|security/i.test(message)) {
    return action === 'save' ? '图片另存失败：没有写入权限或授权已失效' : '无法打开所在目录：没有访问权限'
  }
  if (/image-missing|no such file|not found|enoent/i.test(message)) return '图片文件缺失或已被移动'
  if (/image-too-large/i.test(message)) return '图片过大，无法完成该操作'
  if (/image-save-unsupported/i.test(message)) return '仅支持另存本地图片'
  if (/image-save-failed/i.test(message)) return '图片另存失败：无法写入目标文件'
  if (/image-reveal-unsupported/i.test(message)) return '仅 Windows 支持打开图片所在目录'
  if (/image-reveal-failed/i.test(message)) return '无法打开文件管理器'
  if (/image-unsupported-format/i.test(message)) return '不支持的图片格式'
  return action === 'save' ? `图片另存失败：${message}` : `无法打开所在目录：${message}`
}

async function saveGalleryImage() {
  const item = galleryItems.value[galleryIndex.value]
  if (!item) return
  if (!item.local) {
    status.value = '仅支持另存本地图片'
    return
  }
  try {
    const dest = await SaveImageAs(
      item.src,
      filePath.value,
      imageRoot.value || '',
      imageSaveName(item.src, galleryIndex.value),
    )
    status.value = dest ? `已另存图片：${baseName(dest)}` : '已取消另存图片'
  } catch (e: unknown) {
    const message = errorMessage(e)
    if (/cancelled/i.test(message)) status.value = '已取消另存图片'
    else status.value = describeImageActionFailure(message, 'save')
  }
}

async function revealGalleryImage() {
  const item = galleryItems.value[galleryIndex.value]
  if (!item) return
  if (!item.local) {
    status.value = '仅支持打开本地图片所在目录'
    return
  }
  try {
    await RevealImage(item.src, filePath.value, imageRoot.value || '')
    status.value = '已打开图片所在目录'
  } catch (e: unknown) {
    status.value = describeImageActionFailure(errorMessage(e), 'reveal')
  }
}

function blockSignature(block: string): string {
  return block.replace(/\sdata-source-line="\d+"/g, '')
}

function blockLine(block: string): number {
  const m = /data-source-line="(\d+)"/.exec(block)
  return m ? parseInt(m[1], 10) || 0 : 0
}

// The footnote plugin emits <hr> + <section> from one token group; split that
// one group into element-sized blocks so block indices match preview children.
function expandBlockStrings(blocks: string[]): string[] {
  const out: string[] = []
  // Group only text blocks. Images, tables and formulas need real layout for sizing.
  if (blocks.length >= 1024 && blocks.every(b => /^<(p|h[1-6])\b/.test(b) && !/<(img|span|input)\b/.test(b))) {
    for (let i = 0; i < blocks.length; i += 48) {
      const group = blocks.slice(i, i + 48)
      out.push('<div class="preview-group" style="--blocks:' + group.length + '">' + group.join('') + '</div>')
    }
    return out
  }
  for (const block of blocks) {
    if (block.includes('class="footnotes-sep"') || block.includes('class="footnotes"')) {
      const tpl = document.createElement('template')
      tpl.innerHTML = block
      for (const el of Array.from(tpl.content.children)) out.push(el.outerHTML)
    } else {
      out.push(block)
    }
  }
  return out
}

function shiftSourceLines(node: Element, delta: number) {
  const shift = (el: Element) => {
    const line = parseInt(el.getAttribute('data-source-line') || '0', 10)
    if (line > 0) el.setAttribute('data-source-line', String(line + delta))
  }
  if (node.hasAttribute('data-source-line')) shift(node)
  node.querySelectorAll('[data-source-line]').forEach(shift)
}

// Diff the rendered blocks against the previous ones. Only the changed middle
// range is parsed/replaced, so typing in one paragraph avoids rebuilding and
// re-laying-out the whole preview (v0.3.1 1 MiB edit latency).
function updatePreviewDom(rendered: RenderedMarkdown, forceFull: boolean) {
  const root = previewEl.value
  if (!root) {
    pendingPreviewFullReplace = false
    return
  }
  if ('html' in rendered) {
    // Raw-HTML documents keep the full sanitized path (full replace).
    root.innerHTML = rendered.html
    previewBlocks = []
    pendingPreviewFullReplace = false
    return
  }
  const blocks = expandBlockStrings(rendered.blocks)
  const oldBlocks = previewBlocks
  const oldNodes = forceFull ? [] : Array.from(root.children)
  const oldLen = oldBlocks.length
  const newLen = blocks.length
  if (forceFull || !oldLen || oldNodes.length !== oldLen) {
    root.innerHTML = blocks.join('')
    previewBlocks = blocks
    pendingPreviewFullReplace = false
    return
  }
  // Most retained blocks are byte-identical. Only normalize line attributes
  // when a block has actually moved after an insertion or deletion.
  const sameBlock = (oi: number, ni: number) =>
    oldBlocks[oi] === blocks[ni] || (!groupedParagraphs && blockSignature(oldBlocks[oi]) === blockSignature(blocks[ni]))
  let prefix = 0
  while (prefix < oldLen && prefix < newLen && sameBlock(prefix, prefix)) prefix++
  let suffix = 0
  while (
    suffix < oldLen - prefix &&
    suffix < newLen - prefix &&
    sameBlock(oldLen - 1 - suffix, newLen - 1 - suffix)
  ) suffix++
  const shiftKept = (oi: number, ni: number) => {
    if (oldBlocks[oi] === blocks[ni]) return
    const from = blockLine(oldBlocks[oi])
    const to = blockLine(blocks[ni])
    if (from && to && from !== to) shiftSourceLines(oldNodes[oi], to - from)
  }
  for (let i = 0; i < prefix; i++) shiftKept(i, i)
  for (let k = 0; k < suffix; k++) shiftKept(oldLen - 1 - k, newLen - 1 - k)
  const oldMidStart = prefix
  const oldMidEnd = oldLen - suffix
  const newMidStart = prefix
  const newMidEnd = newLen - suffix
  const refNode = oldMidEnd < oldLen ? oldNodes[oldMidEnd] : null
  for (let i = oldMidStart; i < oldMidEnd; i++) root.removeChild(oldNodes[i])
  if (newMidEnd > newMidStart) {
    const frag = document.createDocumentFragment()
    for (let i = newMidStart; i < newMidEnd; i++) {
      const tpl = document.createElement('template')
      tpl.innerHTML = blocks[i]
      frag.appendChild(tpl.content)
    }
    root.insertBefore(frag, refNode && refNode.parentNode === root ? refNode : null)
  }
  previewBlocks = blocks
  pendingPreviewFullReplace = false
}

function commitRenderedPreview(rendered: RenderedMarkdown, previousScroll: number) {
  const root = extractImageRoot(source.value)
  if (root !== imageRoot.value) resetDocumentImages(root)
  updatePreviewDom(rendered, pendingPreviewFullReplace)
  const preview = previewEl.value
  groupedParagraphs = preview?.firstElementChild?.classList.contains('preview-group') && 'blocks' in rendered
    ? preview.querySelectorAll<HTMLElement>(':scope > .preview-group > *')
    : null
  previewStale = false
  outline.value = extractOutline(source.value)
  if (loadingFile) activeOutlineLine.value = outline.value[0]?.line || 0
  computeStats(source.value)
  const epoch = workerEpoch
  nextTick(() => {
    if (epoch !== workerEpoch) return
    const el = previewEl.value
    el?.querySelectorAll('table').forEach(table => {
      if (table.parentElement?.classList.contains('table-scroll')) return
      const wrap = document.createElement('div')
      wrap.className = 'table-scroll'
      table.replaceWith(wrap)
      wrap.appendChild(table)
    })
    if (el) {
      if (pendingAnchorRestore) {
        restoreReadingAnchor(el, pendingAnchorRestore)
        active.value.anchor = pendingAnchorRestore
        pendingAnchorRestore = null
        pendingScrollReset = false
      } else if (pendingScrollReset) {
        el.scrollTop = 0
        pendingScrollReset = false
        if (viewMode.value !== 'edit') rememberReadingPosition(el)
      } else {
        el.scrollTop = previousScroll
        if (viewMode.value !== 'edit') rememberReadingPosition(el)
      }
      syncPreviewMetrics()
    }
    // Order matters: mermaid replaces <pre> blocks, so it MUST run (awaited)
    // before copy buttons are injected, and both before images resolve.
    void (async () => {
      await renderMermaidDiagrams()
      if (epoch !== workerEpoch) return
      injectCopyButtons()
      resolveImages()
    })()
    refreshSearchAfterRender()
  })
}

function refreshSearchAfterRender() {
  if (!findVisible.value || !findText.value) return
  if (findScopeMode.value === 'rendered') {
    void recomputeSearch(false)
  } else if (viewMode.value === 'split') {
    applySplitPreviewHighlights()
  }
}

function renderError(e: unknown) {
  // Keep the previous preview intact so the user doesn't lose context; just
  // surface a short, non-fatal error in the status bar.
  status.value = '渲染出错: ' + (e instanceof Error ? e.message : String(e))
}

// Retain only bounded, pre-DOM markup. Images and search marks stay document-local.
const tabMarkup = new Map<DocumentSession, { source: string; rendered: RenderedMarkdown }>()
watch([multi, tabs], () => {
  for (const doc of tabMarkup.keys()) {
    if (!multi.value || !tabs.value.includes(doc)) tabMarkup.delete(doc)
  }
})
function renderCurrentDocument(): RenderedMarkdown {
  const doc = active.value
  if (!multi.value) return renderMarkdownDocument(doc.source)
  const cached = tabMarkup.get(doc)
  tabMarkup.delete(doc)
  if (cached?.source === doc.source) {
    tabMarkup.set(doc, cached)
    return cached.rendered
  }
  const result = renderMarkdownDocument(doc.source)
  const size = 'html' in result ? result.html.length : result.blocks.reduce((n, block) => n + block.length, 0)
  if (size >= 16384 && size + doc.source.length <= 1048576) {
    if (tabMarkup.size >= 4) tabMarkup.delete(tabMarkup.keys().next().value!)
    tabMarkup.set(doc, { source: doc.source, rendered: result })
  }
  return result
}

// Synchronous full render: document open/switch, mode switch from edit, and
// the worker-unavailable/raw-HTML fallbacks.
function render() {
  if (renderTimer) {
    clearTimeout(renderTimer)
    renderTimer = null
  }
  previewDue = false
  workerReadyResult = null
  workerSyncFallback = false
  const el = previewEl.value
  const st = el ? el.scrollTop : 0
  try {
    commitRenderedPreview(renderCurrentDocument(), st)
  } catch (e: unknown) {
    renderError(e)
  }
}

// ---- worker-backed preview for split/preview edits (v0.3.1) ----
function ensureRenderWorker(): Worker | null {
  if (renderWorker) return renderWorker
  try {
    renderWorker = new Worker(markdownWorkerUrl, {
      type: 'module',
    })
    renderWorker.onmessage = (ev: MessageEvent) => onRenderWorkerMessage(ev.data)
    renderWorker.onerror = () => {
      renderWorker?.terminate()
      renderWorker = null
      workerBusy = false
      workerInFlight = null
      workerPending = null
      workerReadyResult = null
      if (viewMode.value !== 'edit' && previewStale) render()
    }
    return renderWorker
  } catch {
    return null
  }
}

function startWorkerJob(worker: Worker, sourceText: string) {
  const seq = ++workerSeq
  workerBusy = true
  workerInFlight = { epoch: workerEpoch, seq, source: sourceText }
  worker.postMessage({ epoch: workerEpoch, seq, source: sourceText })
}

function startPendingWorkerIfAny() {
  if (workerBusy || !renderWorker) return
  if (workerPending && workerPending.epoch === workerEpoch) {
    const pending = workerPending
    workerPending = null
    startWorkerJob(renderWorker, pending.source)
  }
}

function queueWorkerParse(sourceText: string) {
  const worker = ensureRenderWorker()
  if (!worker) {
    // Worker unavailable: fall back to the debounced synchronous render.
    if (renderTimer) clearTimeout(renderTimer)
    renderTimer = setTimeout(() => {
      renderTimer = null
      previewDue = true
      if (previewStale && viewMode.value !== 'edit') render()
    }, previewDelayMs)
    return
  }
  if (workerBusy) {
    workerPending = { epoch: workerEpoch, source: sourceText }
    return
  }
  startWorkerJob(worker, sourceText)
}

function onRenderWorkerMessage(msg: {
  epoch: number
  seq: number
  rendered?: RenderedMarkdown | { rawHtml: true }
  error?: string
}) {
  const inFlight = workerInFlight
  if (!inFlight || msg.seq !== inFlight.seq) return
  workerBusy = false
  workerInFlight = null
  if (msg.epoch !== workerEpoch || inFlight.epoch !== workerEpoch) {
    startPendingWorkerIfAny()
    return
  }
  if (workerPending && workerPending.epoch === workerEpoch) {
    const pending = workerPending
    workerPending = null
    if (pending.source !== inFlight.source) {
      if (renderWorker) startWorkerJob(renderWorker, pending.source)
      return
    }
  }
  if (msg.error) {
    workerSyncFallback = true
    if (previewDue) render()
    return
  }
  const rendered = msg.rendered
  if (!rendered) return
  if ('rawHtml' in rendered) {
    // Raw HTML documents take the sanitized full-document path on the main thread.
    workerSyncFallback = true
    if (previewDue) render()
    return
  }
  workerReadyResult = { epoch: workerEpoch, source: inFlight.source, rendered }
  tryCommitWorkerResult()
}

function tryCommitWorkerResult() {
  if (!previewDue || viewMode.value === 'edit') return
  if (workerSyncFallback) {
    workerSyncFallback = false
    render()
    return
  }
  const ready = workerReadyResult
  if (!ready) return
  if (ready.epoch !== workerEpoch || ready.source !== source.value) {
    workerReadyResult = null
    return
  }
  workerReadyResult = null
  previewDue = false
  const el = previewEl.value
  const st = el ? el.scrollTop : 0
  try {
    commitRenderedPreview(ready.rendered, st)
  } catch (e: unknown) {
    renderError(e)
  }
}

// Load-path render: in pure edit mode the preview is invisible, so only the
// outline + stats are refreshed and the full markdown render is deferred until
// the preview/split mode is shown (v0.3.1 long-document latency).
function renderDocument() {
  if (viewMode.value === 'edit') {
    computeStats(source.value)
    outline.value = extractOutline(source.value)
    if (loadingFile) activeOutlineLine.value = outline.value[0]?.line || 0
    previewStale = true
    return
  }
  render()
}

// ---- mermaid (todo 5) ----
// Diagram source lives in fenced code blocks with the language-mermaid class
// (markdown.ts escapes them as plain code — that stays the integration marker).
// Rendering is on-demand: mermaid is dynamically imported only when a block is
// actually present, and every injected SVG is DOMPurify-sanitized first because
// diagram text is untrusted input.
type MermaidApi = {
  initialize: (opts: Record<string, unknown>) => void
  render: (id: string, code: string) => Promise<{ svg: string }>
}
let mermaidApi: MermaidApi | null = null
let mermaidReady = false // initialize() already ran for the current theme

async function renderMermaidDiagrams() {
  const root = previewEl.value
  if (!root) return
  const blocks = root.querySelectorAll<HTMLElement>('pre > code.language-mermaid')
  if (!blocks.length) return // early return BEFORE the dynamic import: zero load cost
  try {
    if (!mermaidApi) {
      mermaidApi = ((await import('mermaid')) as { default: MermaidApi }).default
    }
    if (!mermaidReady) {
      mermaidApi.initialize({
        startOnLoad: false,
        theme: theme.value === 'dark' ? 'dark' : 'default',
        fontFamily: 'inherit',
      })
      mermaidReady = true
    }
    const DOMPurify = (await import('dompurify')).default
    for (let i = 0; i < blocks.length; i++) {
      const code = blocks[i]
      const pre = code.parentElement as HTMLPreElement
      if (!pre || pre.dataset.mmdDone === '1') continue
      try {
        const src = code.textContent || ''
        // Timestamped id prevents cross-re-render id collisions.
        const { svg } = await mermaidApi.render('mmd-' + Date.now() + '-' + i, src)
        // Diagram text is untrusted: sanitize with the SVG profile before injecting.
        const safe = DOMPurify.sanitize(svg, { USE_PROFILES: { svg: true, svgFilters: true } })
        const div = document.createElement('div')
        div.className = 'md-mermaid'
        // The diagram source is stored (encoded) for theme re-renders — after
        // replacement the original <pre> is gone.
        div.dataset.mmdSrc = encodeURIComponent(src)
        div.dataset.mmdDone = '1'
        div.innerHTML = safe
        pre.replaceWith(div)
      } catch {
        // Single-block failure keeps the original escaped <pre>.
      }
    }
  } catch {
    // Import/initialize failure: leave all blocks as plain code.
  }
}

// Theme switch: re-initialize with the new theme and re-render every existing
// diagram from its stored source (ORACLE-M4).
watch(theme, async (v) => {
  const root = previewEl.value
  if (!root) return
  const containers = root.querySelectorAll<HTMLElement>('.md-mermaid[data-mmd-src]')
  if (!containers.length) return
  try {
    if (!mermaidApi) {
      mermaidApi = ((await import('mermaid')) as { default: MermaidApi }).default
    }
    mermaidApi.initialize({
      startOnLoad: false,
      theme: v === 'dark' ? 'dark' : 'default',
      fontFamily: 'inherit',
    })
    mermaidReady = true
    const DOMPurify = (await import('dompurify')).default
    containers.forEach((div, i) => {
      const src = decodeURIComponent(div.dataset.mmdSrc || '')
      mermaidApi!
        .render('mmd-' + Date.now() + '-t' + i, src)
        .then(({ svg }) => {
          div.innerHTML = DOMPurify.sanitize(svg, { USE_PROFILES: { svg: true, svgFilters: true } })
        })
        .catch(() => {
          /* keep previous svg on failure */
        })
    })
  } catch {
    /* ignore */
  }
})

// ---- copy-code buttons (todo 6) ----
// Injected AFTER mermaid replacement so a button never lands inside a <pre>
// that is about to be swapped for a diagram (ORACLE interaction review).
function injectCopyButtons() {
  const root = previewEl.value
  if (!root) return
  // Double filter: skip diagram containers and any pre still holding a
  // mermaid code block (covers the render-failed-keep-pre fallback).
  const pres = root.querySelectorAll<HTMLElement>(
    'pre:not(.md-mermaid):not(:has(> code.language-mermaid))',
  )
  for (const pre of Array.from(pres)) {
    if (pre.querySelector('button.copy-btn')) continue // idempotent
    const btn = document.createElement('button')
    btn.className = 'copy-btn'
    btn.textContent = '复制'
    btn.type = 'button'
    pre.appendChild(btn)
  }
}

function computeStats(s: string) {
  // Count individual CJK characters and runs of ASCII word characters without
  // materialising a match array and a second copy of the entire document.
  const word = /[一-鿿ぁ-ヿ가-힯]|[A-Za-z0-9_]+/g
  let words = 0
  while (word.test(s)) words++
  stats.value = { words, chars: s.length }
}

// Local images load through Go (LoadImageForSrc → base64), so they are lazy:
// every render registers viewport-below images with an IntersectionObserver,
// swaps in a fixed 1×1 transparent placeholder, and hydrates on intersect.
// Remote / data / blob URLs load themselves and are left alone.
const LAZY_PLACEHOLDER =
  'data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7'
let imageObserver: IntersectionObserver | null = null
let lazyImageSeq = 0

function resolveImages() {
  const root = previewEl.value
  if (!root) return
  // v-html rebuilds the preview nodes on re-render, so the previous observer's
  // targets would be dead nodes — disconnect and re-register every render
  // (METIS#18).
  imageObserver?.disconnect()
  if (!imageObserver) {
    imageObserver = new IntersectionObserver(onImageIntersect, { rootMargin: '200px' })
  }
  const pending: HTMLImageElement[] = []
  for (const img of Array.from(root.querySelectorAll<HTMLImageElement>('img'))) {
    watchImageErrors(img)
    // Placeholder image from an earlier pass on the SAME dom (the incremental
    // preview keeps untouched blocks): re-observe, nothing else to do.
    if (img.dataset.lazy && img.dataset.lazySrc) {
      const key = filePath.value + '|' + img.dataset.lazySrc
      const cached = imageCache.get(key)
      if (cached === '') {
        showImageFailure(img, imageFailures.get(key) || 'image-load-failed')
        continue
      }
      if (cached) {
        applyImageResult(img, key, img.dataset.lazySrc)
        continue
      }
      if (img.getAttribute('src') === LAZY_PLACEHOLDER) pending.push(img)
      continue
    }
    // Already hydrated local image (success or failed decode): leave it be;
    // a failed one already has its in-place placeholder + retry.
    if (img.dataset.origSrc) {
      if (img.closest('.img-error')) {
        const key = img.dataset.srcKey || ''
        showImageFailure(img, imageFailures.get(key) || 'image-load-failed')
      }
      continue
    }
    const src = img.getAttribute('src') || ''
    // Remote / data / blob URLs load themselves. Only attach failure UI to
    // remote http(s) images; data: images are internal placeholders/encoded.
    if (!src || /^(https?:|data:|blob:)/i.test(src)) {
      if (/^https?:/i.test(src) && img.complete && img.naturalWidth === 0) {
        onImageElementError(img)
      }
      continue
    }
    // The cache also holds '' for known-failed loads, so a missing image file
    // isn't re-read from disk on every keystroke's re-render.
    const key = filePath.value + '|' + src
    const cached = imageCache.get(key)
    if (cached !== undefined) {
      if (cached) {
        img.dataset.srcKey = key
        img.dataset.origSrc = src
        img.src = cached
      } else {
        showImageFailure(img, imageFailures.get(key) || 'image-load-failed')
      }
      continue
    }
    pending.push(img)
  }
  // Register (or re-observe — disconnect() above dropped every previous
  // registration) all viewport-below images. The re-observe case matters when
  // Vue kept the same DOM across a re-render: without it those placeholders
  // would never hydrate. Already-registered images keep their id/lazySrc and
  // are only re-observed.
  for (const img of pending) {
    if (!img.dataset.lazy) {
      lazyImageSeq++
      img.dataset.lazy = String(lazyImageSeq)
      // The original relative path survives the placeholder swap here.
      img.dataset.lazySrc = img.getAttribute('src') || ''
      img.src = LAZY_PLACEHOLDER
    }
    imageObserver.observe(img)
  }
}

function onImageIntersect(entries: IntersectionObserverEntry[]) {
  for (const entry of entries) {
    // ⚠️ unobserve ONLY when we actually hydrate. observe() always delivers an
    // initial callback with the element's CURRENT state — for a below-viewport
    // image that's isIntersecting=false. Unobserving there (the original
    // v0.2.0 bug) removed the element from observation before it was ever
    // visible, so scrolling it into view later never fired again and the image
    // stayed on the 1×1 placeholder forever.
    if (!entry.isIntersecting) continue
    const observed = entry.target as HTMLImageElement
    imageObserver?.unobserve(observed)
    const id = observed.dataset.lazy
    if (!id) continue
    // Re-query the CURRENT dom instead of trusting the observed node: a
    // re-render may have replaced it with a fresh node (v-html rebuilds).
    const img = previewEl.value?.querySelector<HTMLImageElement>(`img[data-lazy="${id}"]`)
    if (!img) continue // stale registration; the next render re-registers it
    void hydrateImage(img)
  }
}

async function hydrateImage(img: HTMLImageElement) {
  const src = img.dataset.lazySrc || ''
  if (!src) return
  const key = filePath.value + '|' + src
  // Capture the current generation: a document switch while this fetch is in
  // flight must discard the result (no cache write, no node fill-in).
  const gen = imageGeneration
  // Already cached (e.g. loaded for a sibling node): skip the bridge entirely.
  if (imageCache.get(key) !== undefined) {
    applyImageResult(img, key, src)
    return
  }
  // Same-src images hydrate concurrently; dedupe the BRIDGE CALL but not the
  // node fill-in: waiters wait for the shared fetch, then every caller fills
  // its own node. (A plain early-return here left the 2nd..nth same-src image
  // stuck on the 1×1 placeholder forever — the visible "images don't show"
  // regression.)
  let fetchPromise: Promise<void>
  if (imageInFlight.has(key)) {
    fetchPromise = imageInFlight.get(key)!
  } else {
    fetchPromise = (async () => {
      try {
        const r: ImageDataLike = await LoadImageForSrc(src, filePath.value, imageRoot.value || '')
        if (gen !== imageGeneration) return // stale: never write the cache
        if (typeof r?.size === 'number' && Number.isFinite(r.size) && r.size > 0) {
          imageSizes.set(key, r.size)
        }
        // Android returns a token URL the WebView streams; desktop returns base64.
        imageFailures.delete(key)
        if (r.url) {
          imageCache.set(key, r.url)
        } else if (r.b64) {
          imageCache.set(key, `data:${r.mime};base64,${r.b64}`)
        } else {
          imageCache.set(key, '')
          imageFailures.set(key, 'image-load-failed')
        }
      } catch (e) {
        if (gen !== imageGeneration) return
        const message = e instanceof Error ? e.message : String(e)
        imageCache.set(key, '')
        imageFailures.set(key, message)
        // Stable image tokens map to informational status hints (todo 13f);
        // the in-place placeholder also offers retry (v0.3.1).
        const hint = imageStatusHint(message)
        if (hint) status.value = hint
      }
    })()
    imageInFlight.set(key, fetchPromise)
  }
  try {
    await fetchPromise
  } finally {
    // Only the caller that started the fetch removes the map entry; waiters
    // must not clear it while the fetch is still delivering.
    if (imageInFlight.get(key) === fetchPromise) imageInFlight.delete(key)
  }
  if (gen !== imageGeneration) return
  const url = imageCache.get(key) || ''
  if (!url) {
    showImageFailure(img, imageFailures.get(key) || 'image-load-failed')
    return
  }
  applyImageResult(img, key, src)
}

// Fill the hydrated data URL into the registered node, tolerating a re-render
// that replaced the awaited node (re-query by registration id; a detached
// assignment is lost, but the cache hit restores it on the next render).
function applyImageResult(img: HTMLImageElement, key: string, src: string) {
  const url = imageCache.get(key) || ''
  if (!url) return
  const cur = previewEl.value?.querySelector<HTMLImageElement>(
    `img[data-lazy="${img.dataset.lazy}"]`,
  )
  if (cur && cur.dataset.lazySrc === src) {
    const wrapper = cur.closest('.img-error')
    if (wrapper) wrapper.replaceWith(cur)
    cur.hidden = false
    delete cur.dataset.lazy
    delete cur.dataset.lazySrc
    cur.dataset.srcKey = key
    cur.dataset.origSrc = src
    cur.src = url
  }
}

// ---- image failure placeholder + retry (v0.3.1) ----
function watchImageErrors(img: HTMLImageElement) {
  if (img.dataset.errWatched === '1') return
  img.dataset.errWatched = '1'
  img.addEventListener('error', () => onImageElementError(img))
}

function onImageElementError(img: HTMLImageElement) {
  if (img.dataset.lazy) return // lazy placeholder itself; hydration handles failures
  if (img.closest('.img-error')) return // already showing a failure placeholder
  if (img.dataset.srcKey) {
    const key = img.dataset.srcKey
    imageCache.set(key, '')
    imageFailures.set(key, 'image-unsupported-format')
    showImageFailure(img, 'image-unsupported-format')
    return
  }
  const src = img.getAttribute('src') || ''
  if (/^https?:/i.test(src)) {
    img.dataset.failSrc = src
    showImageFailure(img, 'image-load-failed')
  }
}

function showImageFailure(img: HTMLImageElement, message: string) {
  const failure = classifyImageFailure(message)
  let wrapper = img.closest('.img-error') as HTMLElement | null
  if (!wrapper) {
    wrapper = document.createElement('span')
    wrapper.className = 'img-error'
    wrapper.setAttribute('role', 'group')
    const text = document.createElement('span')
    text.className = 'img-error-text'
    const btn = document.createElement('button')
    btn.type = 'button'
    btn.className = 'img-retry'
    btn.textContent = '重试'
    btn.addEventListener('click', (ev) => {
      ev.preventDefault()
      ev.stopPropagation()
      retryImage(img)
    })
    img.replaceWith(wrapper)
    wrapper.appendChild(img)
    wrapper.appendChild(text)
    wrapper.appendChild(btn)
    img.hidden = true
  }
  wrapper.dataset.kind = failure.kind
  const text = wrapper.querySelector('.img-error-text')
  if (text) text.textContent = `图片加载失败：${failure.label}`
}

function retryImage(img: HTMLImageElement) {
  const isLocal = Boolean(img.dataset.lazy || img.dataset.srcKey)
  const wrapper = img.closest('.img-error')
  if (!isLocal) {
    // Remote image: reload the original URL in place.
    const src = img.dataset.failSrc || ''
    if (!src) return
    if (wrapper) wrapper.replaceWith(img)
    img.hidden = false
    img.src = src
    return
  }
  const src = img.dataset.lazySrc || img.dataset.origSrc || ''
  const key = img.dataset.srcKey || (filePath.value + '|' + src)
  if (!src) return
  imageCache.delete(key)
  imageFailures.delete(key)
  imageInFlight.delete(key)
  if (wrapper) wrapper.replaceWith(img)
  img.hidden = false
  if (!img.dataset.lazy) {
    lazyImageSeq++
    img.dataset.lazy = String(lazyImageSeq)
    img.dataset.lazySrc = src
    delete img.dataset.srcKey
    delete img.dataset.origSrc
  }
  img.src = LAZY_PLACEHOLDER
  void hydrateImage(img)
}

// Scroll the preview so the given 1-indexed source line's block is at top.
function scrollPreviewToLine(line: number) {
  const pv = previewEl.value
  if (!pv) return
  updateActiveOutline(line)
  const blocks = pv.querySelectorAll<HTMLElement>('[data-source-line]')
  let target: HTMLElement | null = null
  for (const b of Array.from(blocks)) {
    const l = parseInt(b.dataset.sourceLine || '0', 10)
    if (l <= line) target = b
    else break
  }
  if (!target && blocks.length) target = blocks[0]
  if (!target) return
  const pvRect = pv.getBoundingClientRect()
  const tRect = target.getBoundingClientRect()
  pv.scrollTop += tRect.top - pvRect.top - 8
  syncPreviewMetrics()
}

// Highlight the outline entry that contains the given 1-indexed source line,
// so the outline doubles as a reading-position indicator.
const activeOutlineLine = ref(0)
watch(activeOutlineLine, async () => {
  if (!outlineVisible.value || outlineQuery.value) return
  await nextTick()
  const row = document.querySelector<HTMLElement>('.outline-item.active')
  const box = row?.parentElement
  if (!row || !box) return
  const delta = row.getBoundingClientRect().top - box.getBoundingClientRect().top
  if (delta < 38 || delta + row.offsetHeight > box.clientHeight) box.scrollTop += delta - box.clientHeight / 2
})
function updateActiveOutline(line: number) {
  let cur = 0
  for (const o of outline.value) {
    if (o.line <= line) cur = o.line
    else break
  }
  if (cur !== activeOutlineLine.value) activeOutlineLine.value = cur
}

// Split-pane scroll sync, mapped through the data-source-line anchors the
// markdown pipeline stamps on every block element.
function onEditorScroll() {
  if (viewMode.value !== 'split' && !(viewMode.value === 'edit' && outlineVisible.value)) return
  if (Date.now() < scrollLockUntil) return
  const view = editorView
  const pv = previewEl.value
  if (!view || !pv) return
  scrollLockUntil = Date.now() + 60
  // The source line visible at the editor viewport's top edge drives the
  // preview — posAtCoords handles wrapped lines and variable line heights.
  const rect = view.scrollDOM.getBoundingClientRect()
  const pos = Math.min(
    view.posAtCoords({ x: rect.left + 10, y: rect.top + 4 }, false),
    view.state.doc.length,
  )
  const line = view.state.doc.lineAt(Math.max(0, pos)).number
  if (viewMode.value === 'split') scrollPreviewToLine(line)
  else updateActiveOutline(line)
}

// Reading positions (v0.3.1): capture the block at the viewport top as a
// source-line anchor + fraction, so rotation/reflow and later sessions land on
// the same paragraph instead of a stale pixel offset.
function captureReadingAnchor(pv: HTMLElement): ReadingAnchor | null {
  const children = groupedParagraphs ?? pv.children
  if (!children.length) return null
  const top = pv.getBoundingClientRect().top
  let lo = 0
  let hi = children.length
  while (lo + 1 < hi) {
    const mid = (lo + hi) >> 1
    if (children[mid].getBoundingClientRect().top <= top + 1) lo = mid
    else hi = mid
  }
  const block = children[lo] as HTMLElement
  const rect = block.getBoundingClientRect()
  const line = parseInt(block.dataset?.sourceLine || '0', 10)
  const fraction = (top - rect.top) / Math.max(rect.height, 1)
  return {
    line: Number.isFinite(line) && line > 0 ? line : 0,
    index: lo,
    fraction: Number.isFinite(fraction) ? Math.min(4, Math.max(-4, fraction)) : 0,
  }
}

function restoreReadingAnchor(pv: HTMLElement, anchor: ReadingAnchor) {
  const children = Array.from(groupedParagraphs ?? pv.children) as HTMLElement[]
  if (!children.length) return
  const lines = children.map((c) => parseInt(c.dataset.sourceLine || '0', 10) || 0)
  const block = children[pickAnchorIndex(lines, anchor)]
  if (!block) return
  const pvRect = pv.getBoundingClientRect()
  const rect = block.getBoundingClientRect()
  pv.scrollTop += rect.top - pvRect.top + rect.height * anchor.fraction
  syncPreviewMetrics()
}

function restoreReadingPosition() {
  const pv = previewEl.value
  if (!pv || viewMode.value === 'edit' || !active.value.anchor) return
  restoreReadingAnchor(pv, active.value.anchor)
}

function rememberReadingPosition(pv: HTMLElement, persist = true) {
  const anchor = captureReadingAnchor(pv)
  if (!anchor) return
  active.value.anchor = anchor
  if (persist) schedulePersistReadingPosition()
}

function schedulePersistReadingPosition() {
  if (readingSaveTimer) clearTimeout(readingSaveTimer)
  readingSaveTimer = setTimeout(() => {
    readingSaveTimer = null
    persistReadingPositionNow()
  }, 300)
}

function saveReadingPositions() {
  try {
    localStorage.setItem(READING_POSITIONS_STORAGE_KEY, serializeReadingPositions(readingPositions))
  } catch {
    /* ignore */
  }
}

function persistReadingPositionNow() {
  if (readingSaveTimer) {
    clearTimeout(readingSaveTimer)
    readingSaveTimer = null
  }
  if (!active.value.anchor) return
  readingPositions = putReadingPosition(readingPositions, documentKey(active.value), active.value.anchor)
  saveReadingPositions()
}

function flushCurrentReadingPosition() {
  const pv = previewEl.value
  if (pv && viewMode.value !== 'edit' && pv.children.length) {
    const anchor = captureReadingAnchor(pv)
    if (anchor) active.value.anchor = anchor
  }
  persistReadingPositionNow()
}

function resetPreviewPipeline() {
  workerEpoch += 1
  workerPending = null
  workerReadyResult = null
  workerSyncFallback = false
  previewDue = false
  if (renderTimer) {
    clearTimeout(renderTimer)
    renderTimer = null
  }
}

function activateDocument(next: DocumentSession) {
  flushCurrentReadingPosition()
  if (!immersive.value) active.value.mode = viewMode.value
  active.value.editorTop = editorView?.scrollDOM.scrollTop || 0
  activate(next, editorView?.state)
  pendingPreviewFullReplace = true
  const saved = next.anchor || getReadingPosition(readingPositions, documentKey(next)) || null
  active.value.anchor = saved
  pendingAnchorRestore = saved
  pendingScrollReset = !saved
}

function currentPreviewSourceLine(pv: HTMLElement): number {
  const children = groupedParagraphs ?? pv.children
  if (!children.length) return 1
  const top = pv.getBoundingClientRect().top + 12
  let lo = 0
  let hi = children.length
  while (lo + 1 < hi) {
    const mid = (lo + hi) >> 1
    if (children[mid].getBoundingClientRect().top <= top) lo = mid
    else hi = mid
  }
  for (let i = lo; i >= 0; i--) {
    const line = parseInt((children[i] as HTMLElement).dataset?.sourceLine || '0', 10)
    if (line > 0) return line
  }
  for (let i = lo + 1; i < children.length; i++) {
    const line = parseInt((children[i] as HTMLElement).dataset?.sourceLine || '0', 10)
    if (line > 0) return line
  }
  return 1
}

function onPreviewScroll() {
  // Metrics + reading position first, BEFORE any guard: in preview-only mode
  // the split-sync guards below would otherwise return early and freeze both.
  const pvProgress = previewEl.value
  if (!pvProgress) return
  if (viewMode.value !== 'edit') rememberReadingPosition(pvProgress)
  syncPreviewMetrics()
  const line = currentPreviewSourceLine(pvProgress)
  updateActiveOutline(line)
  if (viewMode.value !== 'split') return
  if (Date.now() < scrollLockUntil) return
  const view = editorView
  if (!view) return
  scrollLockUntil = Date.now() + 60
  const pos = view.state.doc.line(Math.min(line, view.state.doc.lines)).from
  view.dispatch({ effects: EditorView.scrollIntoView(pos, { y: 'start', yMargin: 0 }) })
}

// ---- outline collapse (todo 7) ----
// Folding is BY LEVEL (intentional product decision, plan sanity-check ②):
// collapsing level N hides the sub-trees of ALL headings at that level — the
// outline is a global level tree, not a per-node tree. State is session-only.
const visibleOutline = computed<{ item: OutlineItem; idx: number }[]>(() => {
  const all = outline.value
  const term = outlineQuery.value.trim().toLowerCase()
  if (term) return all.map((item,idx) => ({item,idx})).filter(o => o.item.text.toLowerCase().includes(term))
  const out: { item: OutlineItem; idx: number }[] = []
  if (!collapsedLevels.value.size) {
    for (let i = 0; i < all.length; i++) out.push({ item: all[i], idx: i })
    return out
  }
  // `stack` holds the ancestor levels of the current item (strictly
  // increasing). An item is hidden when ANY ancestor level is collapsed.
  const stack: number[] = []
  for (let i = 0; i < all.length; i++) {
    const lvl = all[i].level
    while (stack.length && stack[stack.length - 1] >= lvl) stack.pop()
    const hidden = stack.some((l) => collapsedLevels.value.has(l))
    if (!hidden) out.push({ item: all[i], idx: i })
    stack.push(lvl)
  }
  return out
})

function outlineHasChildren(idx: number): boolean {
  const all = outline.value
  const lvl = all[idx]?.level
  if (lvl === undefined) return false
  for (let i = idx + 1; i < all.length; i++) {
    if (all[i].level > lvl) return true
    if (all[i].level <= lvl) return false
  }
  return false
}

// Arrow click: toggle this level's fold WITHOUT triggering gotoOutline.
function toggleOutlineLevel(level: number, e: MouseEvent) {
  e.stopPropagation()
  const next = new Set(collapsedLevels.value)
  if (next.has(level)) next.delete(level)
  else next.add(level)
  collapsedLevels.value = next
}

function gotoOutline(o: OutlineItem) {
  // If any ancestor level of this item is collapsed, expand the chain first
  // (todo 7) so the jump target is visible in the outline.
  const idx = outline.value.indexOf(o)
  if (!outlineQuery.value.trim() && idx >= 0 && collapsedLevels.value.size) {
    const toExpand = new Set(collapsedLevels.value)
    for (let i = 0; i < idx; i++) {
      const lvl = outline.value[i].level
      if (lvl < o.level) toExpand.delete(lvl)
    }
    if (toExpand.size !== collapsedLevels.value.size) collapsedLevels.value = toExpand
  }
  const el = previewEl.value?.querySelector('[data-source-line="' + o.line + '"]') ||
    previewEl.value?.querySelector('[id="' + CSS.escape(o.slug) + '"]')
  activeOutlineLine.value = o.line
  if (el && viewMode.value !== 'edit') {
    el.scrollIntoView({ behavior: 'smooth' })
    return
  }
  const view = editorView
  if (view && o.line >= 1 && o.line <= view.state.doc.lines) {
    const pos = view.state.doc.line(o.line).from
    view.dispatch({ effects: EditorView.scrollIntoView(pos, { y: 'start', yMargin: 8 }) })
  }
}

watch(source, () => {
  if (loadingFile) return
  if (!dirty.value) markDirty()
  else scheduleDraftSave() // refresh snapshot + re-arm idle flush on every edit
  if (renderTimer) clearTimeout(renderTimer)
  if (viewMode.value === 'edit') {
    // Pure edit mode: the preview is hidden, so skip markdown/KaTeX/DOM work
    // and only refresh the visible outline + stats. Flushed on mode switch.
    previewStale = true
    renderTimer = setTimeout(() => {
      renderTimer = null
      computeStats(source.value)
      outline.value = extractOutline(source.value)
    }, 200)
  } else {
    previewStale = true
    previewDue = false
    workerSyncFallback = false
    if (renderTimer) clearTimeout(renderTimer)
    renderTimer = setTimeout(() => {
      renderTimer = null
      previewDue = true
      tryCommitWorkerResult()
    }, previewDelayMs)
    queueWorkerParse(source.value)
  }
  if (findVisible.value && findScopeMode.value === 'source') void recomputeSearch(false)
})

function onKeydown(e: KeyboardEvent) {
  if (e.isComposing || e.keyCode === 229) return
  if (quickOpen.value || closePrompt.value || workspaceVisible.value || pdfSession.value || exportFailuresVisible.value) {
    if (e.key === 'Escape') dismissPanel(e)
    return
  }
  if (galleryVisible.value && (e.key === 'ArrowLeft' || e.key === 'ArrowRight')) {
    e.preventDefault()
    switchGallery(e.key === 'ArrowRight' ? 1 : -1)
    return
  }
  const k = e.key.toLowerCase()
  if (e.key === 'F11') {
    e.preventDefault()
    toggleImmersive()
    return
  }
  if (e.ctrlKey && !e.altKey && !immersive.value && !overlayBlocksChromeHide()) {
    if (k === 'p') { e.preventDefault(); quickFind(); return }
    if (multi.value && k === 'w') { e.preventDefault(); void closeTab(active.value); return }
    if (multi.value && k === 'tab') {
      e.preventDefault()
      const count = tabs.value.length
      void switchTab(tabs.value[(tabs.value.indexOf(active.value) + (e.shiftKey ? -1 : 1) + count) % count])
      return
    }
  }
  if (e.ctrlKey && !e.altKey) {
    if (k === 's' && e.shiftKey) {
      e.preventDefault()
      saveAs()
      return
    }
    if (k === 's') {
      e.preventDefault()
      save()
      return
    }
    if (k === 'o') {
      e.preventDefault()
      open()
      return
    }
    if (k === 'f') {
      e.preventDefault()
      openFind(false)
      return
    }
    if (k === 'h') {
      e.preventDefault()
      openFind(true)
      return
    }
  }
  if (k === 'f3') {
    e.preventDefault()
    if (!findVisible.value) openFind(false)
    else {
      findNext(e.shiftKey)
      if (viewMode.value === 'edit' && findMatches.value.length) editorView?.focus()
    }
    return
  }
  if (k === 'escape') dismissPanel(e)
}

// Esc and the Android system back action dismiss one layer, topmost first.
function dismissPanel(event: Event) {
  if (quickOpen.value || closePrompt.value) {
    quickOpen.value = closePrompt.value = false
    event.preventDefault()
    return
  }
  if (exportFailuresVisible.value) {
    resolveExportFailures(false)
    event.preventDefault()
    return
  }
  if (pdfSession.value) {
    closePdfDialog()
    event.preventDefault()
    return
  }
  if (mathViewer.value) closeMathViewer()
  else if (galleryVisible.value) closeGallery()
  else if (readingSettingsVisible.value) readingSettingsVisible.value = false
  else if (workspaceVisible.value) workspaceVisible.value = false
  else if (backupSettingsVisible.value) backupSettingsVisible.value = false
  else if (conflictVisible.value) cancelConflict()
  else if (draftRecoverVisible.value) rejectRecoverDraft()
  else if (saveAsUtf8ConfirmVisible.value) saveAsUtf8ConfirmVisible.value = false
  else if (switchConfirmVisible.value) cancelSwitch()
  else if (fileChangedVisible.value) fileChangedVisible.value = false
  else if (exitConfirmVisible.value) exitConfirmVisible.value = false
  else if (isPhone.value && paneOpen.value) paneOpen.value = false
  else if ((isPhone.value || immersive.value) && outlineVisible.value) outlineVisible.value = false
  else if (menu.value) closeMenu()
  else if (findVisible.value) closeFind()
  else if (immersive.value) void exitImmersive()
  else return
  event.preventDefault()
}

let systemThemeListener: ((e: MediaQueryListEvent) => void) | null = null
function flushReadingOnPageHide() {
  void writeDraftSnapshot()
  rememberWorkspace()
  flushCurrentReadingPosition()
}
function flushReadingOnVisibility() {
  if (document.visibilityState === 'hidden') {
    rememberWorkspace()
    flushCurrentReadingPosition()
    void writeDraftSnapshot()
  }
}

onMounted(async () => {
  // Plan todo 20(b): verify DOM storage / secure context up front. A degraded
  // environment (no localStorage, isSecureContext=false) must produce a VISIBLE
  // status-bar prompt, never a silent loss of preferences.
  const envProblem = probeDomEnvironment(window)
  if (envProblem) status.value = envProblem
  window.addEventListener('keydown', onKeydown)
  window.addEventListener('mdview:back', dismissPanel)
  window.addEventListener('pagehide', flushReadingOnPageHide)
  window.addEventListener('mousemove', onImmersiveMouseMove)
  document.addEventListener('visibilitychange', flushReadingOnVisibility)
  if (systemDarkQuery) {
    systemThemeListener = (e: MediaQueryListEvent) => {
      systemPrefersDark.value = e.matches
    }
    systemDarkQuery.addEventListener('change', systemThemeListener)
  }
  // D4: track the 640px breakpoint so a resize can never leave a phone in
  // split mode (see onWindowResize). matchMedia is the authoritative source;
  // the listener keeps the reactive flag in sync on rotation / window resize.
  if (phoneMediaQuery) {
    isPhone.value = phoneMediaQuery.matches
    phoneMediaQuery.addEventListener('change', onPhoneMediaChange)
  }
  window.addEventListener('resize', onWindowResize)
  if (editorHost.value) {
    editorView = new EditorView({ parent: editorHost.value, state: editorState(source.value) })
    editorView.scrollDOM.addEventListener('scroll', onEditorScroll)
  }
  // All five bridge event handlers are registered in the testable module
  // (todo 17). The mdview:ime handler lives there — do NOT also register it
  // here (double registration would run the IME side effects twice).
  registerBridgeEvents(EventsOn, {
    confirmExit: () => { exitConfirmVisible.value = true },
    openPath: (p) => { if (p) requestSwitch(() => { void loadPath(p) }) },
    fileChanged: async () => {
      if (loadingFile || !filePath.value) return
      const path = filePath.value
      const generation = imageGeneration
      const baseline = active.value.baseline
      const stale = () => generation !== imageGeneration || path !== filePath.value || baseline !== active.value.baseline
      // Returning from a SAF picker emits a refresh even when the source
      // is unchanged. Reloading would invalidate an export awaiting access.
      try {
        if (path.startsWith('content://') && baseline) {
          const state = await GetFileState(path)
          if (stale() || (state.exists && state.sha256 === baseline)) return
        }
        if (dirty.value) {
          fileChangedVisible.value = true
          return
        }
        const file = await ReadFileAt(path)
        if (stale()) return
        if (dirty.value) {
          fileChangedVisible.value = true
          return
        }
        applyLoaded(file)
        status.value = '文件已在磁盘上更新，已重新加载'
      } catch (error) {
        if (!stale()) status.value = readErrorMessage(error)
      }
    },
    imeHeight: (cssValue) => {
      // Native inset consumption already pads the WebView container; this CSS
      // variable + scrollIntoView is the editor-side fallback so the caret line
      // stays visible above the keyboard. Never during IME composition — that
      // would move the composing text under the keyboard.
      document.documentElement.style.setProperty(IME_HEIGHT_CSS_VAR, cssValue)
      if (editorView?.hasFocus && !editorView.composing && cssValue !== '0px') {
        editorView.dispatch({ effects: EditorView.scrollIntoView(editorView.state.selection.main.head) })
      }
    },
    openText: (payload) => {
      // Shared plain text -> unnamed document. MUST go through the SAME
      // requestSwitch dirty-document guard as open-path (todo 18): it must
      // never directly overwrite unsaved content. Desktop never emits
      // mdview:open-text, so desktop behaviour is unchanged.
      requestSwitch(() => { applyOpenText(payload) })
    },
  })
  updateTitle()
  await refreshRecents()
  // A file passed on the command line (file association / "打开方式") wins
  // over the last-session restore — opening file A must never show file B.
  const startupFile = await GetStartupFile().catch(() => '')
  const restored = multi.value && restoreSession.value && await restoreTabs(startupFile)
  restoring = false
  if (restored) {
    void postStartup()
    return
  }
  if (startupFile) {
    if (!(await loadPath(startupFile))) {
      const known = recents.value.find((entry) => entry.id === startupFile)
      status.value = `无法打开：${known ? known.name : baseName(startupFile)}`
    }
    // Startup path A: file-association launch returns early here, so the
    // update check + draft recovery must be invoked BEFORE the return
    // (ORACLE-M1) — never only at the end of onMounted.
    void postStartup()
    return
  }
  // Startup restore: reopen the most recent file; if it vanished from disk,
  // drop it from the list instead of failing on every launch.
  if (!multi.value && restoreSession.value && recents.value.length > 0) {
    const first = recents.value[0]
    if (!(await loadPath(first.id))) {
      await RemoveRecent(first.id)
      recents.value = recents.value.filter((entry) => entry.id !== first.id)
      status.value = `上次打开的文件已失效：${first.name}`
    }
  }
  // Startup path B: normal launch (restored recents or empty state).
  void postStartup()
})

onBeforeUnmount(() => {
  window.removeEventListener('keydown', onKeydown)
  window.removeEventListener('mdview:back', dismissPanel)
  window.removeEventListener('resize', onWindowResize)
  window.removeEventListener('pagehide', flushReadingOnPageHide)
  window.removeEventListener('mousemove', onImmersiveMouseMove)
  document.removeEventListener('visibilitychange', flushReadingOnVisibility)
  closeGallery()
  closeMathViewer()
  if (systemDarkQuery && systemThemeListener) {
    systemDarkQuery.removeEventListener('change', systemThemeListener)
  }
  flushCurrentReadingPosition()
  cancelDraftTimers()
  resetPreviewPipeline()
  if (readingSaveTimer) clearTimeout(readingSaveTimer)
  renderWorker?.terminate()
  renderWorker = null
  workerBusy = false
  workerInFlight = null
  workerPending = null
  workerReadyResult = null
  phoneMediaQuery?.removeEventListener('change', onPhoneMediaChange)
  imageObserver?.disconnect()
  imageObserver = null
  if (editorView) {
    editorView.scrollDOM.removeEventListener('scroll', onEditorScroll)
    editorView.destroy()
    editorView = null
  }
})
</script>

<template>
  <div class="app" :data-theme="themeMode" :class="{ dark: theme === 'dark', immersive, 'chrome-visible': chromeVisible }" :style="readingStyle">
    <div v-if="updateTipVisible" class="update-tip" @click="openUpdateUrl">
      <span>{{ updateTipText }}</span>
      <button class="update-tip-close" title="关闭" @click.stop="dismissUpdateTip">✕</button>
    </div>
    <nav class="toolbar" aria-label="文档工具">
      <div class="file-actions">
        <button title="打开 (Ctrl+O)" :aria-expanded="isPhone ? menu === 'recent' : undefined" @click="openFromToolbar">
          <ToolbarIcon name="open"/>打开
        </button>
        <button v-if="!isPhone" class="recent-trigger" aria-label="最近文件" title="最近文件"
          :disabled="!recents.length" :aria-expanded="menu === 'recent'" @click="showMenu('recent', $event)">
          <ToolbarIcon name="down"/>
        </button>
        <button :disabled="saving" title="保存 (Ctrl+S)" @click="save">
          <ToolbarIcon :name="readonly ? 'saveAs' : 'save'"/>{{ readonly ? '另存为' : '保存' }}
        </button>
        <button v-if="!readonly" class="wide" :disabled="saving" title="另存为 (Ctrl+Shift+S)" @click="saveAs">
          <ToolbarIcon name="saveAs"/>另存为
        </button>
        <button :aria-pressed="findVisible" title="查找 (Ctrl+F)" @click="openFind()"><ToolbarIcon name="find"/>查找</button>
      </div>
      <div class="seg" role="group" aria-label="视图">
        <button :aria-pressed="viewMode === 'edit'" @click="setViewMode('edit')"><ToolbarIcon name="edit"/>编辑</button>
        <button v-if="!isPhone" class="split-btn" :aria-pressed="viewMode === 'split'" @click="setViewMode('split')">
          <ToolbarIcon name="split"/>分屏
        </button>
        <button :aria-pressed="viewMode === 'preview'" @click="setViewMode('preview')"><ToolbarIcon name="preview"/>预览</button>
      </div>
      <div class="view-actions">
        <button v-if="!isPhone" :aria-pressed="outlineVisible" @click="outlineVisible = !outlineVisible">
          <ToolbarIcon name="outline"/>大纲
        </button>
        <button class="wide" @click="toggleTheme">
          <ToolbarIcon :name="theme === 'dark' ? 'light' : 'dark'"/>{{ themeLabel }}
        </button>
        <button class="overflow-btn" aria-label="更多" title="更多" :aria-expanded="menu === 'more'" @click="showMenu('more', $event)">
          <ToolbarIcon name="more"/><span v-if="isPhone">更多</span>
        </button>
      </div>
      <div v-if="menu" class="overflow-scrim" @click="closeMenu"></div>
      <div v-if="menu" ref="menuPanel" class="overflow-menu" :class="{ recents: menu === 'recent' }"
        @click="closeMenu" @focusout="onPanelBlur">
        <template v-if="menu === 'recent'">
          <button v-if="isPhone" @click="open"><ToolbarIcon name="open"/>从设备选择</button>
          <div class="menu-caption">最近文件</div>
          <button v-for="entry in recents" :key="entry.id" :title="entry.name" @click="openRecent(entry.id)">
            <span>{{ entry.name }}</span>
          </button>
          <button class="clear-recents" @click="clearRecentList">清空记录</button>
        </template>
        <template v-else>
          <button v-if="!readonly" class="compact" :disabled="saving" @click="saveAs"><ToolbarIcon name="saveAs"/>另存为</button>
          <button v-if="isPhone" @click="outlineVisible = true"><ToolbarIcon name="outline"/>大纲</button>
          <button class="compact" @click="toggleTheme">
            <ToolbarIcon :name="theme === 'dark' ? 'light' : 'dark'"/>{{ themeLabel }}
          </button>
          <button :aria-pressed="themeMode === 'system'" @click="followSystemTheme">
            <ToolbarIcon name="light"/>跟随系统主题
          </button>
          <button @click="openReadingSettings"><ToolbarIcon name="preview"/>阅读设置</button>
          <button v-if="!immersive" @click="enterImmersiveFromMenu"><ToolbarIcon name="preview"/>沉浸阅读</button>
          <button v-else @click="exitImmersiveFromMenu"><ToolbarIcon name="preview"/>退出沉浸阅读</button>
          <button :disabled="exportBusy" @click="startHtmlExport"><ToolbarIcon name="export"/>导出 HTML</button>
          <button :disabled="exportBusy" @click="startZipExport"><ToolbarIcon name="export"/>打包 ZIP</button>
          <button :disabled="exportBusy" @click="startPdfExport"><ToolbarIcon name="export"/>导出 PDF</button>
          <button v-if="!immersive" @click="showWorkspace"><ToolbarIcon name="split"/>文档工作区</button>
          <button v-if="!immersive" @click="quickFind"><ToolbarIcon name="find"/>快速打开</button>
          <button @click="workspaceVisible = true"><ToolbarIcon name="open"/>工作区授权</button>
          <button @click="openBackupSettings"><ToolbarIcon name="save"/>备份与恢复</button>
          <button :disabled="checkingUpdate" @click="manualCheckUpdate">
            <ToolbarIcon name="update"/>{{ checkingUpdate ? '检查中…' : '检查更新' }}
          </button>
          <div v-if="isPhone" class="menu-caption stats">{{ stats.words }} 字 · {{ stats.chars }} 字符 · {{ fileNewline.toUpperCase() }}</div>
        </template>
      </div>
      <div v-if="viewMode !== 'edit' && immersivePrefs.showProgressBar" class="progress-track">
        <div class="progress-bar" :style="{ width: progressPct + '%' }"></div>
      </div>
    </nav>
    <div v-if="immersive && immersivePrefs.showProgressBar" class="immersive-progress" aria-hidden="true">
      <div class="progress-bar" :style="{ width: readingMetrics.percent + '%' }"></div>
    </div>
    <div v-if="findVisible" class="findbar" :class="{ expanded: replaceOpen }" role="search">
      <div class="find-row">
        <input ref="findInputEl" v-model="findText" placeholder="查找..." aria-label="查找内容"
          spellcheck="false" @keydown="onFindInputEnter"/>
        <span class="find-count" aria-live="polite">{{ findCountLabel }}</span>
        <button type="button" class="find-opt" :aria-pressed="findCaseSensitive" title="区分大小写" aria-label="区分大小写"
          @click="toggleFindOption('case')">Aa</button>
        <button type="button" class="find-opt" :aria-pressed="findRegex" title="正则表达式" aria-label="正则表达式"
          @click="toggleFindOption('regex')">.*</button>
        <button type="button" class="find-opt find-expand" :aria-pressed="replaceOpen" title="替换 (Ctrl+H)" aria-label="展开替换"
          @click="toggleReplaceOpen">替换</button>
        <button type="button" title="上一个 (Shift+Enter)" aria-label="上一个" @click="findNext(true)"><ToolbarIcon name="up"/></button>
        <button type="button" title="下一个 (Enter)" aria-label="下一个" @click="findNext(false)"><ToolbarIcon name="down"/></button>
        <button type="button" title="关闭 (Esc)" aria-label="关闭查找" @click="closeFind"><ToolbarIcon name="close"/></button>
      </div>
      <div v-if="replaceOpen" class="replace-row">
        <input ref="replaceInputEl" v-model="replaceText" placeholder="替换为..." aria-label="替换内容"
          spellcheck="false" @keydown="onReplaceInputEnter"/>
        <button type="button" :disabled="!replaceEnabled || !findMatches.length" @click="doReplaceOne">替换</button>
        <button type="button" :disabled="!replaceEnabled || !findMatches.length || findCapped" @click="doReplaceAll">全部替换</button>
      </div>
      <div class="find-hint-row">
        <span class="find-scope">{{ findScopeHint }}</span>
        <span v-if="findError" class="find-error" role="alert">{{ findError }}</span>
        <span v-else-if="findCapped" class="find-error" role="alert">匹配超过上限，请缩小查找范围后再全部替换</span>
      </div>
    </div>
    <div v-if="multi && !immersive" class="tab-strip">
      <button class="pane-toggle" :aria-expanded="paneOpen" @click="paneOpen=!paneOpen">
        <ToolbarIcon name="open"/>{{ isPhone ? '文档 · ' + tabs.length : '工作区' }}
      </button>
      <div v-if="!isPhone" class="doc-tabs">
        <div v-for="doc in tabs" :key="documentKey(doc)" class="doc-tab" :class="{current:doc===active}">
          <button :title="doc.filePath || tabName(doc)" :aria-pressed="doc===active" @click="switchTab(doc)">
            <span v-if="doc.dirty" class="tab-dirty">●</span>{{ tabName(doc, tabs) }}
          </button>
          <button :aria-label="'关闭 '+tabName(doc)" @click="closeTab(doc)"><ToolbarIcon name="close"/></button>
        </div>
      </div>
      <button class="quick-toggle" @click="quickFind"><ToolbarIcon name="find"/>快速打开<kbd v-if="!isPhone">Ctrl P</kbd></button>
    </div>
    <div v-if="missingTabs.length" class="save-error" role="alert">
      <span>无法恢复 {{ missingTabs.join('、') }}，请检查文件或授权。</span>
      <button @click="missingTabs=[]">知道了</button>
    </div>
    <div class="work-body">
    <WorkspacePane v-if="multi" :immersive="immersive" ref="pane" :tabs="tabs" :active="active"
      :phone="isPhone" v-model:visible="paneOpen" v-model:restore="restoreSession" v-model:quick="quickOpen"
      :current-line="currentLine" @jump="jumpToPlace" @open="openRecent" @select="switchTab" @close="closeTab" @leave="leaveWorkspace"/>
    <div class="main" :class="'mode-' + viewMode">
      <div class="editor" ref="editorHost" @compositionend="scheduleDraftSave"></div>
      <div
        class="preview"
        ref="previewEl"
        @click="onPreviewClick"
        @scroll="onPreviewScroll"
        @pointerdown="handlePreviewPointerDown"
      ></div>
      <!-- D3: on phones the outline is an overlay drawer (CSS turns the docked
           column into a fixed right-side drawer with a scrim); clicking an
           entry closes it via gotoOutlineMobile. Desktop keeps the docked
           column and the plain gotoOutline. -->
      <div v-if="outlineVisible && isPhone" class="outline-mask" @click="outlineVisible = false"></div>
      <div v-if="outlineVisible" class="outline" :class="{ 'outline-drawer': isPhone }">
        <div class="outline-title">文档大纲</div>
        <input v-model="outlineQuery" type="search" class="outline-query" aria-label="筛选标题" placeholder="筛选标题" @keydown.esc.stop="outlineQuery=''"/>
        <div v-if="outline.length && !visibleOutline.length" class="outline-empty">未找到标题</div>
        <div v-if="!outline.length" class="outline-empty">（无标题）</div>
        <div
          v-for="vo in visibleOutline"
          :key="vo.idx"
          class="outline-item"
          :class="['lv' + vo.item.level, { active: vo.item.line === activeOutlineLine }]"
          :style="{ paddingLeft: (vo.item.level - 1) * 14 + 8 + 'px' }"
        >
          <button v-if="outlineHasChildren(vo.idx)" class="outline-arrow"
            :class="{ collapsed: collapsedLevels.has(vo.item.level) }"
            :aria-expanded="!collapsedLevels.has(vo.item.level)" title="折叠/展开该层级"
            @click="toggleOutlineLevel(vo.item.level, $event)">▾</button>
          <button class="outline-link" :title="vo.item.text" @click="isPhone ? gotoOutlineMobile(vo.item) : gotoOutline(vo.item)">
            {{ vo.item.text }}
          </button>
        </div>
      </div>
    </div>
    </div>
    <div v-if="immersive" class="reading-hud" role="status" aria-live="off">
      <span class="reading-hud-chapter" :title="activeChapter || '正文'">{{ activeChapter || '正文' }}</span>
      <span class="reading-hud-progress">{{ readingPercentDisplay }}%</span>
      <span class="reading-hud-time">{{ readingMetrics.remainingLabel }}</span>
      <button type="button" class="reading-hud-outline" aria-label="快速大纲" title="快速大纲" @click="toggleImmersiveOutline">大纲</button>
    </div>
    <footer class="statusline">
      <span class="path" :title="displayPath">
        <span v-if="dirty" class="dirty-dot" aria-label="未保存">●</span>
        <span class="stem">{{ displayPath.slice(0, displayPath.length - fileSuffix.length) }}</span>{{ fileSuffix }}
      </span>
      <span v-if="readonly" class="readonly">只读</span>
      <span v-if="!isPhone" class="stats">{{ stats.words }} 字 · {{ stats.chars }} 字符</span>
      <span class="enc">{{ fileEnc.toUpperCase() }}</span>
      <span v-if="!isPhone" class="newline">{{ fileNewline.toUpperCase() }}</span>
      <span class="status" :class="{ failed: saveError }" role="status">
        <ToolbarIcon v-if="!dirty && !saving && filePath && !status && !saveError" name="ok"/>
        {{ saving ? saveLabel : saveError ? '保存失败' : status || saveLabel }}
      </span>
    </footer>
    <div v-if="draftError" class="save-error draft-error" role="alert">
      <span>{{ draftError }}</span>
      <button @click="writeDraftSnapshot">重试草稿</button>
    </div>
    <div v-if="saveError" class="save-error" role="alert">
      <span>{{ saveError }}</span>
      <button :disabled="saving" @click="writeDocument(retryAs, retryUtf8)">重试</button>
      <button :disabled="saving" @click="saveAs">另存为</button>
    </div>
    <div v-if="exitConfirmVisible" class="modal-mask">
      <div class="modal">
        <div class="modal-title">未保存的修改</div>
        <div class="modal-body">{{ multi ? tabs.filter(d => d.dirty).length + ' 份文档' : '文档' }}有未保存的修改。要怎么处理？</div>
        <div class="modal-actions">
          <button @click="saveAndExit">保存并退出</button>
          <button @click="confirmExit">不保存退出</button>
          <button @click="exitConfirmVisible = false">取消</button>
        </div>
      </div>
    </div>
    <div v-if="fileChangedVisible" class="modal-mask">
      <div class="modal">
        <div class="modal-title">文件已在磁盘上被修改</div>
        <div class="modal-body">
          “{{ displayPath }}”在应用外被修改了。{{ dirty ? '当前有未保存的修改，重新加载将放弃这些修改。' : '' }}
        </div>
        <div class="modal-actions">
          <button @click="reloadFromDisk">重新加载</button>
          <button @click="fileChangedVisible = false">忽略</button>
        </div>
      </div>
    </div>
    <div v-if="switchConfirmVisible" class="modal-mask">
      <div class="modal">
        <div class="modal-title">未保存的修改</div>
        <div class="modal-body">当前文档有未保存的修改，打开其他文件将放弃这些修改。</div>
        <div class="modal-actions">
          <button @click="confirmSwitch">继续打开</button>
          <button @click="cancelSwitch">取消</button>
        </div>
      </div>
    </div>
    <div v-if="saveAsUtf8ConfirmVisible" class="modal-mask">
      <div class="modal">
        <div class="modal-title">无法按原编码保存</div>
        <div class="modal-body">该文档为字节保真编码，新增的非 Latin-1 字符无法按原编码保存，是否另存为 UTF-8？</div>
        <div class="modal-actions">
          <button @click="confirmSaveAsUtf8">另存为 UTF-8</button>
          <button @click="saveAsUtf8ConfirmVisible = false">取消</button>
        </div>
      </div>
    </div>
    <div v-if="conflictVisible && conflictInfo" class="modal-mask">
      <div class="modal conflict-modal" role="dialog" aria-modal="true" aria-label="文件外部变化">
        <div class="modal-title">文件已在外部变化</div>
        <div class="modal-body">
          {{ conflictInfo.message }}。当前文档有未保存的修改，请选择处理方式：
          取消将保留当前编辑；另存为不会修改外部文件；确认覆盖会写回当前内容。
        </div>
        <div class="modal-actions">
          <button @click="conflictSaveAs">另存为</button>
          <button @click="cancelConflict">取消</button>
          <button class="danger" @click="overwriteConflict">确认覆盖</button>
        </div>
      </div>
    </div>
    <WorkspaceAccess v-model="workspaceVisible" @selected="workspaceFolder" />
    <div v-if="closePrompt" class="modal-mask">
      <div class="modal" role="dialog" aria-label="关闭文档">
        <div class="modal-title">关闭「{{ displayPath }}」？</div>
        <div class="modal-body">此文档还有未保存的修改。</div>
        <div class="modal-actions">
          <button @click="finishClose(false)">保存并关闭</button>
          <button @click="finishClose(true)">放弃修改</button>
          <button @click="closePrompt=false">取消</button>
        </div>
      </div>
    </div>
    <div v-if="backupSettingsVisible" class="modal-mask" @click.self="backupSettingsVisible = false">
      <div class="modal backup-dialog" role="dialog" aria-modal="true" aria-label="备份与恢复">
        <div class="modal-title">备份与恢复</div>
        <div class="modal-body backup-policy">
          <label class="backup-toggle">
            <input v-model="autoBackup" type="checkbox" />
            <span>覆盖保存前自动备份原文</span>
          </label>
          <p>触发时机：覆盖保存前（含确认覆盖外部修改）自动保留磁盘上的当前原文；保存成功后更新。</p>
          <p>保留策略：每个文档最多保留最近 {{ BACKUP_RETENTION }} 份，超出后自动删除最旧备份。关闭自动备份不影响未保存草稿的自动恢复。</p>
        </div>
        <div class="backup-section-title">当前文档的历史备份</div>
        <div v-if="!filePath" class="backup-empty">当前文档尚未保存到文件，暂无备份。</div>
        <div v-else-if="backupListLoading" class="backup-empty">正在读取备份…</div>
        <div v-else-if="!backupList.length" class="backup-empty">当前文档暂无历史备份。</div>
        <div v-else class="backup-list">
          <div v-for="b in backupList" :key="b.id" class="backup-row">
            <span class="backup-time">{{ formatTimestamp(b.createdAt) }}</span>
            <span class="backup-size">{{ formatFileSize(b.size) }}</span>
            <button type="button" :disabled="!!restoringBackupId" @click="previewBackup(b)">
              {{ restoringBackupId === b.id ? '载入中…' : '对比' }}
            </button>
          </div>
        </div>
        <section v-if="comparison" class="backup-compare">
          <strong>{{ formatTimestamp(comparison.backup.createdAt) }} · {{ comparison.backup.encoding }} / {{ comparison.backup.newline }}</strong>
          <p>{{ comparison.diff.count ? '− 备份内容　+ 当前编辑内容' : '正文相同' }}</p>
          <div class="diff-lines">
            <div v-for="(change,i) in comparison.diff.changes" :key="i" :class="change.sign==='+'?'added':'removed'">{{ change.sign }} {{ change.line }}　{{ change.text }}</div>
          </div>
          <p v-if="comparison.diff.count>300">共 {{ comparison.diff.count }} 行差异，显示前 300 行。</p>
          <p>恢复将替换当前编辑内容，保存前不修改原文件。</p>
          <div class="modal-actions">
            <button @click="comparison=undefined">取消恢复</button>
            <button class="primary" :disabled="saving" @click="confirmRestore">确认恢复</button>
          </div>
        </section>
        <div v-if="backupSettingsError" class="backup-error" role="alert">{{ backupSettingsError }}</div>
        <div class="modal-actions">
          <button type="button" @click="backupSettingsVisible = false">完成</button>
        </div>
      </div>
    </div>
    <div v-if="draftRecoverVisible" class="modal-mask">
      <div class="modal draft-recovery" role="dialog" aria-modal="true" aria-label="未保存的草稿">
        <div class="modal-title">未保存的草稿</div>
        <div class="modal-body">
          检测到 {{ draftRecoverItems.length }} 份未保存的草稿。恢复仅载入编辑器，保存前不会修改原文件。
        </div>
        <div class="draft-list" role="listbox" aria-label="草稿列表">
          <button
            v-for="item in draftRecoverItems"
            :key="item.key"
            type="button"
            class="draft-item"
            :class="{ selected: item.key === draftRecoverKey }"
            :aria-selected="item.key === draftRecoverKey"
            @click="draftRecoverKey = item.key"
          >
            <span class="draft-name">{{ item.name }}</span>
            <span class="draft-time">{{ formatDraftTimestamp(item.modTime) }}</span>
            <span class="draft-excerpt">{{ item.excerpt }}</span>
          </button>
        </div>
        <div v-if="selectedDraft" class="draft-preview">
          <div class="draft-preview-label">内容预览</div>
          <pre>{{ selectedDraftPreview }}</pre>
        </div>
        <div class="modal-actions">
          <button @click="confirmRecoverDraft">恢复</button>
          <button @click="discardSelectedDraft">放弃</button>
          <button @click="rejectRecoverDraft">暂不</button>
        </div>
      </div>
    </div>
    <div v-if="readingSettingsVisible" class="modal-mask" @click.self="readingSettingsVisible = false">
      <div class="modal reading-settings" role="dialog" aria-modal="true" aria-label="阅读设置">
        <div class="modal-title">设置中心</div>
        <label class="setting-row">
          <span>阅读主题</span>
          <select v-model="themeMode" aria-label="阅读主题">
            <option value="system">跟随系统</option>
            <option value="light">经典白</option>
            <option value="warm">暖纸</option>
            <option value="green">浅绿</option>
            <option value="dark">深灰</option>
            <option value="black">纯黑</option>
          </select>
        </label>
        <label class="setting-row">
          <span>字体</span>
          <select v-model="readingSettings.font" aria-label="正文字体">
            <option v-for="f in READING_FONTS" :key="f.id" :value="f.id">{{ f.label }}</option>
          </select>
        </label>
        <label class="setting-row">
          <span>字号</span>
          <input v-model.number="readingSettings.fontSize" type="range" aria-label="字号"
            :min="READING_LIMITS.fontSize.min" :max="READING_LIMITS.fontSize.max"
            :step="READING_LIMITS.fontSize.step" />
          <span class="setting-value">{{ readingSettings.fontSize }}px</span>
        </label>
        <label class="setting-row">
          <span>行距</span>
          <input v-model.number="readingSettings.lineHeight" type="range" aria-label="行距"
            :min="READING_LIMITS.lineHeight.min" :max="READING_LIMITS.lineHeight.max"
            :step="READING_LIMITS.lineHeight.step" />
          <span class="setting-value">{{ readingSettings.lineHeight.toFixed(2) }}</span>
        </label>
        <label class="setting-row">
          <span>正文宽度</span>
          <input v-model.number="readingSettings.width" type="range" aria-label="正文宽度"
            :min="READING_LIMITS.width.min" :max="READING_LIMITS.width.max"
            :step="READING_LIMITS.width.step" />
          <span class="setting-value">{{ readingSettings.width }}px</span>
        </label>
        <label class="setting-row setting-check">
          <input v-model="immersivePrefs.showProgressBar" type="checkbox" aria-label="显示阅读进度条" />
          <span>显示阅读进度条</span>
        </label>
        <label class="setting-row setting-check">
          <input v-model="immersivePrefs.keepAwake" type="checkbox" aria-label="沉浸阅读时屏幕常亮" />
          <span>沉浸阅读时屏幕常亮</span>
        </label>
        <label class="setting-row setting-check">
          <input v-model="autoBackup" type="checkbox" aria-label="保存前自动备份" />
          <span>保存前自动备份（保留最近 5 份）</span>
        </label>
        <div class="modal-actions">
          <button type="button" @click="resetReadingSettings">恢复默认</button>
          <button type="button" @click="readingSettingsVisible = false">完成</button>
        </div>
      </div>
    </div>
    <div v-if="exportFailuresVisible" class="modal-mask export-failures-mask">
      <div class="modal export-failures" role="dialog" aria-modal="true" aria-label="部分图片无法导出">
        <div class="modal-title">部分图片无法嵌入导出件</div>
        <div class="modal-body">
          以下图片无法包含在离线 HTML / PDF 中。继续导出时会用文字占位显示原因，不会请求网络或读取授权范围外的文件。
        </div>
        <ul class="export-failure-list">
          <li v-for="f in exportFailures" :key="f.src" class="export-failure-item">
            <span class="export-failure-src">{{ f.src }}</span>
            <span class="export-failure-reason">{{ f.reason }}<template v-if="f.count > 1"> ×{{ f.count }}</template></span>
          </li>
        </ul>
        <div class="modal-actions">
          <button type="button" @click="resolveExportFailures(false)">取消导出</button>
          <button type="button" @click="resolveExportFailures(true)">仍然导出</button>
        </div>
      </div>
    </div>
    <PdfExportDialog
      v-if="pdfSession"
      :title="pdfSession.title"
      :source-name="pdfSession.sourceName"
      :body-html="pdfSession.bodyHtml"
      :base-css="pdfSession.baseCss"
      :busy="pdfExporting"
      :error="pdfExportError"
      :notice="pdfExportNotice"
      @close="closePdfDialog"
      @change="pdfExportError = ''; pdfExportNotice = ''"
      @export="savePdfExport"
    />
    <MathViewer
      v-if="mathViewer"
      :source="mathViewer.source"
      :html="mathViewer.html"
      :error="mathViewer.error"
      :line="mathViewer.line"
      @close="closeMathViewer"
      @locate="locateMathViewer"
    />
    <ImageViewer
      v-if="galleryVisible"
      :items="galleryItems"
      :index="galleryIndex"
      :url="galleryUrl"
      :loading="galleryLoading"
      :error="galleryError"
      :can-reveal="!isPhone"
      @close="closeGallery"
      @prev="switchGallery(-1)"
      @next="switchGallery(1)"
      @retry="retryGallery"
      @notice="status = $event"
      @save="saveGalleryImage"
      @reveal="revealGalleryImage"
    />
  </div>
</template>

<style>
.app {
  --bg: #fff;
  --fg: #1c293f;
  --muted: #5a6982;
  --faint: #657694;
  --panel: #f5f7fc;
  --border: #e0e5ef;
  --hover: #eef3fb;
  --accent: #e7edfc;
  --current-line: #547cdf10;
  --selection: #bdd6ff;
  --accent-border: #304e9a;
  --code-bg: #f3f6fb;
  --paper: #fafbfe;
  --ok: #076e68;
  --tint: #edf8f6;
  --rule: #32b4a9;
  --danger: #ab302b;
  --input-bg: var(--bg);
  --checker-a: #f4f6fa;
  --checker-b: #dfe4ec;
  display: flex;
  flex-direction: column;
  height: 100%;
  background: var(--bg);
  color: var(--fg);
  -webkit-tap-highlight-color: transparent;
}
.app.dark {
  color-scheme: dark;
  --bg: #1e2024;
  --fg: #e7edf9;
  --muted: #b4c1d7;
  --faint: #98abc8;
  --panel: #1c263a;
  --border: #334159;
  --hover: #253451;
  --accent: #2c4065;
  --current-line: #89b2ff14;
  --selection: #375889;
  --accent-border: #b6cbff;
  --code-bg: #1c293e;
  --paper: #151e31;
  --ok: #84f3db;
  --tint: #193236;
  --rule: #53cbbc;
  --danger: #ffaaa2;
  --checker-a: #3a4356;
  --checker-b: #586379;
}
* { box-sizing: border-box; }
html { -webkit-text-size-adjust: 100%; }
body { font-family: "Segoe UI", "Microsoft YaHei UI", sans-serif; }
button, input { font: inherit; color: inherit; }
button { border: 0; background: none; cursor: pointer; }
button:disabled { opacity: .5; cursor: default; }
button:focus-visible, input:focus-visible, select:focus-visible, .outline-item:focus-visible {
  outline: 2px solid var(--accent-border);
  outline-offset: -2px;
}
button svg, .status svg { flex: none; }
.update-tip, .save-error { display: flex; align-items: center; justify-content: center; gap: 10px; padding: 4px 12px; background: var(--accent); font-size: 13px; }
.update-tip { cursor: pointer; order: -2; }
.save-error { color: var(--danger); border-top: 1px solid var(--border); }
.save-error span { overflow-wrap: anywhere; max-height: 22vh; overflow: auto; }
.save-error button { flex: none; min-height: 30px; text-decoration: underline; }

/* Equal outer columns keep the three modes centered independently of file actions. */
.toolbar {
  position: relative;
  display: grid;
  grid-template-columns: 1fr auto 1fr;
  align-items: center;
  flex: none;
  min-height: 46px;
  padding: 0 9px;
  border-bottom: 1px solid var(--border);
  font-size: 13px;
}
.file-actions, .view-actions, .seg, .toolbar button, .findbar button, .find-row, .replace-row, .find-hint-row, .status, .statusline, .path {
  display: flex;
  align-items: center;
}
.view-actions { justify-self: end; }
.toolbar button, .findbar button {
  justify-content: center;
  gap: 7px;
  padding: 0 10px;
  border-radius: 6px;
  min-height: 32px;
  white-space: nowrap;
}
.toolbar .recent-trigger { padding: 0 4px; margin-right: 7px; }
.recent-trigger svg { width: 14px; }
.seg { gap: 3px; background: var(--panel); padding: 3px; border-radius: 9px; color: var(--muted); }
.seg button { min-height: 28px; padding-inline: 15px; }
.recent-trigger::after, .overflow-btn::before { content: ""; width: 1px; height: 15px; background: var(--border); }
@media (hover: hover) {
  .toolbar button:enabled:hover, .findbar button:hover, .outline-item:hover { background: var(--hover); }
}
.toolbar button[aria-pressed="true"], .toolbar button[aria-expanded="true"],
.findbar button[aria-pressed="true"] {
  background: var(--accent);
  color: var(--accent-border);
  font-weight: 600;
}
.toolbar .compact { display: none; }
.progress-track { position: absolute; inset: auto 0 -1px; height: 2px; pointer-events: none; }
.progress-bar { height: 100%; background: var(--rule); }
.overflow-scrim { position: fixed; inset: 0; z-index: 60; }
.overflow-menu {
  position: absolute;
  top: calc(100% + 4px);
  right: 8px;
  z-index: 70;
  width: min(224px, 100vw - 16px);
  max-height: min(430px, 65vh);
  overflow: auto;
  overscroll-behavior: contain;
  padding: 5px;
  border: 1px solid var(--border);
  border-radius: 10px;
  background: var(--bg);
  box-shadow: 0 8px 26px #10244c24;
}
.overflow-menu.recents { right: auto; left: 8px; width: min(330px, 100vw - 16px); }
.overflow-menu button { width: 100%; justify-content: flex-start; gap: 10px; min-height: 36px; }
.recents button span, .stem { overflow: hidden; white-space: nowrap; text-overflow: ellipsis; }
.menu-caption { padding: 8px 10px; font-size: 12px; color: var(--muted); }
.clear-recents { border-top: 1px solid var(--border); color: var(--muted); }
.statusline {
  flex: none;
  min-height: 30px;
  padding: 0 16px;
  gap: 12px;
  border-top: 1px solid var(--border);
  background: var(--panel);
  color: var(--muted);
  font-size: 12px;
}
.status { order: -1; color: var(--ok); gap: 4px; overflow-wrap: anywhere; max-height: 20vh; overflow: auto; }
.status svg { width: 15px; }
.status.failed { color: var(--danger); }
.path { margin-right: auto; min-width: 0; white-space: nowrap; }
.dirty-dot { margin-right: 5px; color: var(--danger); }
.stats, .enc, .newline, .readonly { white-space: nowrap; }
.enc, .newline { padding-left: 12px; border-left: 1px solid var(--border); }
.findbar { flex: none; display: flex; flex-direction: column; gap: 4px; padding: 5px 12px; background: var(--panel); border-bottom: 1px solid var(--border); font-size: 13px; }
.find-row, .replace-row { justify-content: flex-end; gap: 5px; }
.find-hint-row { justify-content: space-between; flex-wrap: wrap; gap: 2px 10px; font-size: 11px; line-height: 1.4; color: var(--muted); }
.find-scope { color: var(--muted); }
.find-error { color: var(--danger); font-size: 12px; overflow-wrap: anywhere; }
.findbar input { width: 240px; min-width: 0; padding: 6px 10px; background: var(--bg); border: 1px solid var(--border); border-radius: 6px; }
.find-opt { min-width: 34px; padding-inline: 7px !important; font-family: "Cascadia Code", Consolas, monospace; }
.find-count { min-width: 44px; text-align: center; color: var(--muted); font-size: 12px; white-space: nowrap; }
.work-body { flex:1; display:flex; min-height:0; min-width:0 }
.tab-strip,.doc-tabs,.doc-tab,.tab-strip button { display:flex; align-items:center; min-width:0 }
.tab-strip { flex:none; justify-content:space-between; color:var(--muted); border-bottom:1px solid var(--border); background:var(--panel); font-size:13px }
.tab-strip button { gap:7px; padding:8px 11px; min-height:37px; white-space:nowrap }
.tab-strip button:hover { background:var(--hover); color:var(--fg) }
.tab-strip svg { width:16px; height:16px }
.pane-toggle[aria-expanded=true] { color:var(--accent-border); background:var(--accent) }
.quick-toggle kbd { border:1px solid var(--border); border-radius:5px; padding:1px 5px; font-size:11px }
.doc-tabs { flex:1; overflow-x:auto; scrollbar-width:thin }
.doc-tab { flex:none; max-width:220px; border-inline-end:1px solid var(--border) }
.doc-tab.current { color:var(--fg); background:var(--bg); box-shadow:inset 0 2px var(--rule) }
.doc-tab button:first-child { display:block; text-overflow:ellipsis; overflow:hidden }
.doc-tab button:last-child { padding:5px; margin-right:4px; flex:none; min-height:24px; border-radius:6px }
.tab-dirty { color:var(--danger); margin-right:6px; font-size:10px }
.outline-query { position:sticky; top:0; z-index:1; width:100%; margin-bottom:10px; padding:7px 10px; background:var(--input-bg); color:var(--fg); border:1px solid var(--border); border-radius:7px; font-size:13px }
.main { flex: 1; min-width:0; min-height: 0; display: grid; grid-template-columns: minmax(0,1fr) auto; grid-template-rows: minmax(0,1fr); overflow: hidden; }
.mode-split { grid-template-columns: minmax(0,1fr) minmax(0,1fr) auto; }
.editor, .preview, .outline { min-width: 0; height: 100%; overscroll-behavior: contain; }
.editor { overflow: hidden; }
.mode-split .editor { border-right: 1px solid var(--border); }
.mode-edit .preview, .mode-preview .editor { display: none; }
.preview {
  overflow: auto;
  padding: 23px 28px 36px;
  font-family: var(--reading-font, "Segoe UI", "Microsoft YaHei UI", "PingFang SC", sans-serif);
  font-size: var(--reading-font-size, 16px);
  line-height: var(--reading-line-height, 1.75);
  overflow-wrap: anywhere;
}
.mode-preview .preview { padding-inline: max(28px, (100% - var(--reading-width, 760px)) / 2); }
.outline { width: 220px; border-left: 1px solid var(--border); overflow: auto; padding: 20px 12px; font-size: 14px; background: var(--paper); }
.outline-title, .outline-empty { font-size: 12px; padding: 4px 10px 12px; color: var(--muted); }
.outline-item { display: flex; align-items: center; min-height: 36px; cursor: pointer; color: var(--muted); border-left: 2px solid var(--border); }
.outline-link { flex: 1; text-align: left; padding: 6px 5px; overflow: hidden; white-space: nowrap; text-overflow: ellipsis; }
.outline-item.lv1 { font-weight: 600; color: var(--fg); }
.outline-item.active { background: var(--accent); color: var(--accent-border); border-color: currentColor; font-weight: 600; }
.outline-arrow { padding: 4px; color: var(--muted); }
.outline-arrow.collapsed { transform: rotate(-90deg); }

@media (max-width: 1000px) {
  .toolbar .wide { display: none; }
  .toolbar .compact { display: flex; }
  .toolbar button { padding-inline: 7px; gap: 5px; }
  .toolbar .recent-trigger { padding-inline: 2px; }
}
@media (min-width: 641px) and (max-width: 790px) {
  .file-actions button:not(.recent-trigger) svg, .view-actions button:not(.overflow-btn) svg { display: none; }
  .seg button { padding-inline: 5px; }
}
@media (pointer: coarse), (max-width: 640px) {
  .toolbar button, .findbar button, .findbar input, .modal-actions button, .save-error button, .update-tip-close, .outline-item button {
    min-height: 48px;
    min-width: 48px;
  }
  .toolbar .recent-trigger { margin-right: 0; }
  .preview pre .copy-btn { opacity: 1; min-height: 48px; min-width: 48px; }
  .preview pre > code { display: block; padding-top: 44px; }
  .outline-link { padding-block: 12px; }
}
@media (max-width: 640px) {
  .statusline {
    order: -1;
    min-height: 32px;
    padding: 0 14px;
    gap: 10px;
    border: none;
    background: var(--bg);
    flex-wrap: wrap;
    row-gap: 0;
  }
  .path { font-size: 13px; font-weight: 600; flex: 1 1 84px; color: var(--fg); }
  .enc { border: none; padding: 0; font-size: 11px; }
  .status { order: 0; max-width: 100%; min-width: 54px; justify-content: end; }
  .toolbar { display: flex; flex-wrap: wrap; justify-content: space-between; padding: 0 7px 3px; min-height: 52px; }
  .file-actions, .view-actions, .seg { display: contents; }
  .overflow-btn::before { display: none; }
  .toolbar :is(.file-actions,.seg,.view-actions) button {
    flex: 1 1 48px;
    max-width: 17%;
    flex-direction: column;
    gap: 2px;
    font-size: 11px;
    line-height: 1.3;
    padding: 4px 0;
    border-radius: 9px;
  }
  .seg { color: var(--fg); }
  .toolbar button svg { width: 20px; height: 20px; }
  .overflow-menu { font-size: 14px; }
  .overflow-menu.recents { width: calc(100vw - 16px); }
  .findbar {
    order: 2;
    width: 100%;
    padding: 6px 8px max(6px, env(safe-area-inset-bottom));
    border-top: 1px solid var(--border);
    border-bottom: 0;
    border-radius: 14px 14px 0 0;
    box-shadow: 0 -4px 18px #10244c1f;
  }
  .find-row, .replace-row { flex-wrap: wrap; gap: 4px; }
  .findbar input { flex: 1 1 120px; width: auto; font-size: 16px; }
  .find-opt { flex: 0 0 auto; }
  .find-hint-row { font-size: 11px; }
  .main .preview { padding: 20px 14px 30px; }
  .outline-mask { position: fixed; inset: 0; background: #101d3659; z-index: 80; }
  .outline-drawer { position: fixed; inset: 0 0 0 auto; z-index: 90; width: min(280px, 80vw); box-shadow: -4px 0 16px #101d3626; }
  .modal-mask .modal { width: calc(100vw - 24px); max-width: 380px; max-height: calc(100vh - 32px); overflow: auto; }
  .modal-actions { flex-wrap: wrap; }
  .modal-actions button { flex: 1 1 auto; }
}
/* v0.4.0 P1-01 immersive reading. */
.app.immersive .main { grid-template-columns: minmax(0, 1fr); }
.app.immersive .editor { display: none; }
.app.immersive .preview { display: block; padding-bottom: 76px; }
.app.immersive .statusline { display: none; }
.app.immersive:not(.chrome-visible) .toolbar { display: none; }
.app.immersive.chrome-visible .toolbar {
  position: fixed;
  top: 0;
  left: 0;
  right: 0;
  z-index: 50;
  background: var(--bg);
  box-shadow: 0 4px 18px #10244c26;
}
.app.immersive .outline:not(.outline-drawer) {
  position: fixed;
  top: 0;
  right: 0;
  bottom: 0;
  width: 240px;
  z-index: 45;
  box-shadow: -4px 0 18px #10244c24;
}
.immersive-progress { position: fixed; top: 0; left: 0; right: 0; height: 2px; z-index: 58; pointer-events: none; }
.immersive-progress .progress-bar { height: 100%; background: var(--rule); }
.reading-hud {
  position: fixed;
  left: 50%;
  bottom: max(10px, env(safe-area-inset-bottom));
  transform: translateX(-50%);
  display: flex;
  align-items: center;
  gap: 8px;
  max-width: calc(100vw - 20px);
  padding: 4px 6px 4px 12px;
  border: 1px solid var(--border);
  border-radius: 999px;
  background: var(--panel);
  color: var(--muted);
  font-size: 12px;
  box-shadow: 0 2px 10px #10244c18;
  z-index: 55;
  pointer-events: none;
}
.reading-hud-chapter { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; max-width: 34vw; color: var(--fg); font-weight: 600; }
.reading-hud-progress, .reading-hud-time { white-space: nowrap; font-variant-numeric: tabular-nums; }
.reading-hud-outline {
  pointer-events: auto;
  min-height: 32px;
  padding: 0 12px;
  border-radius: 999px;
  border: 1px solid var(--border);
  background: var(--bg);
  color: var(--fg);
  white-space: nowrap;
}
@media (max-width: 640px) {
  .app.immersive.chrome-visible .toolbar { display: flex; }
  .app.immersive .preview { padding-bottom: 70px; }
  .reading-hud { gap: 6px; padding-left: 10px; font-size: 11px; }
  .reading-hud-chapter { max-width: 28vw; }
  .reading-hud-outline { min-height: 40px; min-width: 48px; }
}
.preview h1, .preview h2, .preview h3 { line-height: 1.45; margin: 22px 0 8px; }
.preview h1 { font-size: 1.75em; letter-spacing: .02em; margin-bottom: 12px; }
.preview h2 { font-size: 1.25em; }
.preview h3 { font-size: 1.125em; }
.preview p { margin: 0 0 12px; }
.preview > .preview-group {
  content-visibility: auto;
  contain-intrinsic-block-size: auto calc(var(--blocks) * 2.2lh);
}
.preview > .preview-group:first-child > :first-child { margin-top: 0; }
.preview > :first-child { margin-top: 0; }
.preview a { color: var(--accent-border); text-underline-offset: 3px; }
.preview .katex-display { overflow-x: auto; padding-block: 3px; max-width: 100%; }
.preview .katex, .preview .katex-display, .preview .table-scroll, .preview pre, .preview .md-mermaid, .preview img { max-width: 100%; }
/* v0.4.0 P1-02 formula wrappers: clickable, never widen the page. */
.preview .md-math { cursor: pointer; }
.preview .md-math-inline { display: inline-block; max-width: 100%; overflow-x: auto; overflow-y: hidden; vertical-align: middle; }
.preview .md-math-block { margin: 10px 0; overflow-x: auto; max-width: 100%; }
.preview .md-math-block .katex-display { margin: 0; }
.preview .md-math-error { cursor: pointer; padding: 8px 10px; border: 1px dashed var(--danger); border-radius: 6px; background: var(--panel); max-width: 100%; overflow-x: auto; }
.preview .md-math-error-text { color: var(--danger); font-family: "Cascadia Code", Consolas, monospace; font-size: 13px; white-space: pre-wrap; overflow-wrap: anywhere; }
.preview img[hidden] { display: none; }
.preview blockquote { border-left: 3px solid var(--rule); margin: 16px 0; padding: 10px 14px; color: var(--ok); background: var(--tint); font-size: 15px; }
.preview blockquote > :last-child { margin-bottom: 0; }
.table-scroll { overflow-x: auto; margin: 12px 0; }
.preview table { width: 100%; border-spacing: 0; border-collapse: collapse; text-align: left; font-size: 14px; }
.preview th, .preview td { border-bottom: 1px solid var(--border); padding: 6px 12px; overflow-wrap: normal; }
.preview th { background: var(--panel); }
@media (max-width: 640px) {
  .preview h1 { font-size: 1.55em; }
  .preview h2 { font-size: 1.2em; }
  .preview th, .preview td { font-size: 13px; padding: 6px 8px; }
}
.preview img { max-width: 100%; height: auto; }
.preview pre { background: var(--code-bg); padding: 12px; overflow: auto; border-radius: 4px; }
.preview pre { position: relative; }
/* Copy-code button (todo 6): DOM-injected after mermaid replacement, so it
   never lands inside a diagram container. */
.preview .copy-btn { position: absolute; top: 6px; right: 6px; padding: 2px 8px; font-size: 12px; cursor: pointer; background: var(--input-bg); color: var(--muted); border: 1px solid var(--border); border-radius: 3px; opacity: 0; }
.preview pre:hover .copy-btn { opacity: 1; }
.preview .copy-btn:hover { color: var(--fg); border-color: var(--accent-border); }
/* Mermaid diagram container (todo 5): sanitized SVG injected here. */
.preview .md-mermaid { background: var(--code-bg); padding: 12px; border-radius: 4px; overflow-x: auto; text-align: center; }
.preview .md-mermaid svg { max-width: 100%; height: auto; }
.preview code { font-family: "Cascadia Code", Consolas, monospace; font-size: 13px; }
/* GitHub-style callouts ([!NOTE] etc.). markdown.ts strips the marker line and
   tags the blockquote with .md-callout--<kind>; the label row is CSS-only. */
.preview .md-callout {
  border-left: 4px solid var(--co);
  background: var(--cb);
  margin: 12px 0;
  padding: 10px 14px 10px 12px;
  border-radius: 4px;
  color: var(--fg);
}
.preview .md-callout > :first-child { margin-top: 0; }
.preview .md-callout > :last-child { margin-bottom: 0; }
.preview .md-callout::before {
  content: var(--label);
  display: block;
  font-weight: 600;
  font-size: 12px;
  letter-spacing: 0.5px;
  text-transform: uppercase;
  color: var(--co);
  margin-bottom: 4px;
}
.preview .md-callout--note      { --co: #0969da; --cb: rgba(9, 105, 218, 0.08);  --label: "Note"; }
.preview .md-callout--tip       { --co: #1a7f37; --cb: rgba(26, 127, 55, 0.08);  --label: "Tip"; }
.preview .md-callout--important { --co: #8250df; --cb: rgba(130, 80, 223, 0.08); --label: "Important"; }
.preview .md-callout--warning   { --co: #9a6700; --cb: rgba(154, 103, 0, 0.10);  --label: "Warning"; }
.preview .md-callout--caution   { --co: #cf222e; --cb: rgba(207, 34, 46, 0.08);  --label: "Caution"; }
.app.dark .preview .md-callout--note      { --co: #4493f8; --cb: rgba(68, 147, 248, 0.12); }
.app.dark .preview .md-callout--tip       { --co: #3fb950; --cb: rgba(63, 185, 80, 0.12); }
.app.dark .preview .md-callout--important { --co: #ab7df8; --cb: rgba(171, 125, 248, 0.12); }
.app.dark .preview .md-callout--warning   { --co: #d29922; --cb: rgba(210, 153, 34, 0.14); }
.app.dark .preview .md-callout--caution   { --co: #f85149; --cb: rgba(248, 81, 73, 0.12); }
.preview mark.find-hit { background: #ffe066; color: #222; padding: 0 1px; border-radius: 2px; }
.preview mark.find-hit.find-current { background: #ff9f2e; color: #222; }
.app.dark .preview mark.find-hit { background: #77641f; color: #fff; }
.app.dark .preview mark.find-hit.find-current { background: #c07f1c; color: #1e1e1e; }
.modal-mask { position: fixed; inset: 0; background: rgba(0,0,0,.35); display: flex; align-items: center; justify-content: center; z-index: 100; }
.modal { background: var(--bg); color: var(--fg); border: 1px solid var(--border); border-radius: 8px; padding: 20px 24px; width: 380px; box-shadow: 0 8px 30px rgba(0,0,0,.25); }
.modal-title { font-weight: 600; font-size: 15px; margin-bottom: 8px; }
.modal-body { font-size: 13px; color: var(--muted); margin-bottom: 16px; }
.modal-actions { display: flex; gap: 8px; justify-content: flex-end; }
.modal-actions button { padding: 7px 14px; font-size: 13px; cursor: pointer; background: var(--input-bg); color: var(--fg); border: 1px solid var(--border); border-radius: 3px; }
.modal-actions button:first-child { background: var(--accent); color: var(--accent-border); font-weight: 600; }
.modal-body { overflow-wrap: anywhere; }
/* v0.4.0 P1-04 editor-side search highlights. */
.cm-editor .cm-find-hit { background: #ffe066; color: #222; border-radius: 2px; }
.cm-editor .cm-find-hit.cm-find-current { background: #ff9f2e; color: #222; }
.app.dark .cm-editor .cm-find-hit { background: #77641f; color: #fff; }
.app.dark .cm-editor .cm-find-hit.cm-find-current { background: #c07f1c; color: #1e1e1e; }
/* Image failure placeholder + in-place retry (v0.3.1). */
.img-error { display: flex; flex-wrap: wrap; align-items: center; gap: 8px 12px; max-width: 100%; margin: 10px 0; padding: 12px 14px; border: 1px dashed var(--border); border-radius: 6px; background: var(--panel); color: var(--muted); font-size: 13px; }
.img-error-text { overflow-wrap: anywhere; }
.img-error .img-retry { padding: 4px 12px; border: 1px solid var(--border); border-radius: 6px; background: var(--bg); color: var(--accent-border); }
@media (pointer: coarse), (max-width: 640px) { .img-error .img-retry { min-height: 48px; min-width: 48px; } }
/* Reading settings dialog (v0.3.1). */
.app[data-theme="warm"] { --bg: #f5f0e6; --paper: #eee6d8; --fg: #382e22; --panel: #f0e9dc; }
.app[data-theme="green"] { --bg: #e7f0e5; --paper: #dceada; --fg: #1c392c; --panel: #dfebde; }
.app[data-theme="black"] { --bg: #000; --paper: #080808; --panel: #131313; --fg: #ececec; }
.reading-settings { width: 420px; max-width: calc(100vw - 24px); max-height: calc(100dvh - 32px); overflow: auto; }
.setting-row { display: flex; align-items: center; gap: 12px; min-height: 40px; font-size: 13px; }
.setting-row > span:first-child { width: 64px; flex: none; color: var(--muted); }
.setting-row select { flex: 1; min-width: 0; min-height: 34px; padding: 4px 8px; border: 1px solid var(--border); border-radius: 6px; background: var(--input-bg); color: var(--fg); font: inherit; }
.setting-row input[type="range"] { flex: 1; min-width: 0; accent-color: var(--accent-border); }
.setting-row.setting-check { gap: 8px; }
.setting-row.setting-check input[type="checkbox"] { width: 18px; height: 18px; margin: 0; accent-color: var(--accent-border); }
.setting-row.setting-check > span { flex: 1; color: var(--fg); }
.setting-value { width: 48px; flex: none; text-align: right; color: var(--muted); font-variant-numeric: tabular-nums; }
.reading-settings .modal-actions { margin-top: 14px; }
/* P0-02/P0-03: conflict prompt, backup history and multi-draft recovery. */
.conflict-modal { width: 440px; max-width: calc(100vw - 24px); }
.modal-actions button.danger { color: var(--danger); }
.backup-dialog { width: 480px; max-width: calc(100vw - 24px); max-height: calc(100vh - 32px); overflow: auto; }
.backup-policy p { margin: 6px 0; line-height: 1.55; }
.backup-toggle { display: flex; align-items: center; gap: 10px; min-height: 36px; font-weight: 600; color: var(--fg); }
.backup-toggle input { width: 18px; height: 18px; accent-color: var(--accent-border); }
.backup-section-title { font-size: 13px; font-weight: 600; margin: 12px 0 6px; }
.backup-empty { font-size: 13px; color: var(--muted); padding: 8px 0 12px; }
.backup-list { display: flex; flex-direction: column; gap: 6px; margin-bottom: 12px; max-height: 220px; overflow: auto; }
.backup-compare { font-size:13px; line-height:1.6 }
.diff-lines { max-height:32vh; overflow:auto; white-space:pre-wrap; overflow-wrap:anywhere; font-family:monospace }
.diff-lines div { padding:4px 8px }
.added { background:#20a56824; border-left:3px solid #20a568 }
.removed { background:#d04a4024; border-left:3px solid #d04a40 }
.backup-row { display: flex; align-items: center; gap: 10px; padding: 6px 8px; border: 1px solid var(--border); border-radius: 6px; font-size: 13px; }
.backup-time { flex: 1; min-width: 0; overflow-wrap: anywhere; }
.backup-size { color: var(--muted); white-space: nowrap; font-variant-numeric: tabular-nums; }
.backup-row button { padding: 4px 12px; border: 1px solid var(--border); border-radius: 6px; background: var(--input-bg); }
.backup-error { color: var(--danger); font-size: 13px; margin-bottom: 10px; overflow-wrap: anywhere; }
.draft-recovery { width: 520px; max-width: calc(100vw - 24px); max-height: calc(100vh - 32px); display: flex; flex-direction: column; }
.draft-list { display: flex; flex-direction: column; gap: 6px; max-height: 190px; overflow: auto; margin-bottom: 10px; }
.draft-item { display: grid; grid-template-columns: 1fr auto; gap: 2px 10px; text-align: left; padding: 8px 10px; border: 1px solid var(--border); border-radius: 6px; background: var(--input-bg); color: var(--fg); }
.draft-item.selected { border-color: var(--accent-border); background: var(--accent); }
.draft-name { font-weight: 600; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.draft-time { font-size: 11px; color: var(--muted); white-space: nowrap; }
.draft-excerpt { grid-column: 1 / -1; font-size: 12px; color: var(--muted); overflow: hidden; display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; }
.draft-preview { margin-bottom: 12px; }
.draft-preview-label { font-size: 12px; color: var(--muted); margin-bottom: 4px; }
.draft-preview pre { margin: 0; max-height: 160px; overflow: auto; padding: 10px; border: 1px solid var(--border); border-radius: 6px; background: var(--panel); color: var(--fg); font-size: 12px; line-height: 1.5; white-space: pre-wrap; overflow-wrap: anywhere; }
@media (pointer: coarse), (max-width: 640px) {
  .backup-row button, .draft-item { min-height: 48px; }
}
/* v0.4.0 P1-05/P1-06 image failure prompt and PDF preview dialog. */
.export-failures { width: 520px; max-width: calc(100vw - 24px); max-height: calc(100vh - 32px); display: flex; flex-direction: column; }
.export-failure-list { margin: 0 0 14px; padding: 0; list-style: none; max-height: 220px; overflow: auto; display: flex; flex-direction: column; gap: 6px; }
.export-failure-item { display: flex; flex-wrap: wrap; gap: 4px 10px; padding: 6px 8px; border: 1px solid var(--border); border-radius: 6px; font-size: 13px; }
.export-failure-src { overflow-wrap: anywhere; color: var(--fg); }
.export-failure-reason { color: var(--danger); }
</style>
