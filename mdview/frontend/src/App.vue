<script lang="ts" setup>
import { ref, computed, watch, nextTick, onMounted, onBeforeUnmount } from 'vue'
import { renderMarkdownDocument, extractImageRoot, extractOutline, type RenderedMarkdown } from './lib/markdown'
import { resolveRelativeMdLink } from './lib/rel-link'
import { probeDomEnvironment } from './lib/web-env'
import type { OutlineItem } from './lib/markdown'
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
  SetTitle,
  ConfirmExit,
  CheckForUpdate,
  SaveDraft,
  LoadDraft,
  ListDrafts,
  ClearDraft,
  ClearRecents,
  EventsOn,
  notifyBridgeReady,
  BrowserOpenURL,
  type ImageDataLike,
  type OpenResultLike,
  type RecentEntryLike,
} from '@bridge'
import ToolbarIcon from './ToolbarIcon.vue'
import { EditorView } from '@codemirror/view'
import { createMarkdownState, setEditorHighlight } from './lib/cm-editor'
import { LruCache } from './lib/lru'
import { remedyForToken, saveAsUtf8 } from './lib/encoding-token'
import { classifyImageFailure, imageStatusHint } from './lib/image-token'
import { saveAction } from './lib/save-policy'
import { baseName, selectDisplayName } from './lib/paths'
import { decideDraftTarget, draftFilePath } from './lib/draft-binding'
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
  positionKey,
  putReadingPosition,
  serializeReadingPositions,
  type ReadingAnchor,
  type ReadingPositionMap,
} from './lib/reading-position'
import {
  clampLightboxState,
  clampLightboxZoom,
  originalLightboxZoom,
  panLightboxBy,
  toggleLightboxZoom,
  wheelZoomFactor,
  zoomLightboxAt,
  type LightboxState,
} from './lib/lightbox'

const source = ref('')
const filePath = ref('')
const fileEnc = ref('utf-8')
const fileNewline = ref('lf')
// SAF read-only state and provider display name (Android). On desktop both stay
// false / '' unless a binding supplies them, so shared behaviour is unchanged.
const readonly = ref(false)
const currentName = ref('')
const imageRoot = ref<string | null>(null)
const status = ref('')
const dirty = ref(false)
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
// Per-document generation for relative-image resolution (plan todo 13, D5):
// applyLoaded bumps it on every document switch, so a late result from the
// previous document is discarded instead of being matched by lazy id + lazySrc
// against the new document's nodes (cross-wiring) or polluting the cache.
let imageGeneration = 0
let renderTimer: ReturnType<typeof setTimeout> | null = null
let loadingFile = false
// Pure edit mode defers the invisible preview render (v0.3.1 long-doc perf).
let previewStale = false
// Incremental preview DOM cache (v0.3.1): block signatures without
// data-source-line, so an edit only replaces the changed top-level blocks and
// keeps layout/image/copy-button state for every untouched block.
let previewBlockSigs: string[] = []
let previewBlockLines: number[] = []
let pendingPreviewFullReplace = true
// Background markdown parse (v0.3.1): edits parse off the main thread while
// the 200ms debounce runs; stale epochs/versions are discarded before applying.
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

// ---- draft recovery (todo 10) ----
// Only the LATEST draft is prompted (older drafts stay on disk, unpruned).
async function recoverLatestDraft() {
  try {
    const drafts = (await ListDrafts()) || []
    if (!drafts.length) return
    const latest = drafts[0] // Go side returns them newest-first
    const content = await LoadDraft(latest.key)
    if (!content) return
    draftRecoverInfo.value = {
      key: latest.key,
      content,
      name: await draftDisplayName(latest.key),
    }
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
  return '未知文档'
}

async function confirmRecoverDraft() {
  const info = draftRecoverInfo.value
  draftRecoverVisible.value = false
  if (!info) return
  // Bind the draft to the currently loaded document, or make it untitled.
  // sha1(uri) is irreversible, so the only safe test is key equality against
  // the open document. An unbound draft clears filePath: otherwise it would
  // inherit the startup-restored recents[0] and saving would overwrite that
  // file with the draft's content (review M2/D4 data-loss guard).
  const target = decideDraftTarget({
    draftKey: info.key,
    currentDraftKey: await draftKey(filePath.value),
    currentFilePath: filePath.value,
  })
  loadingFile = true
  const targetPath = draftFilePath(target)
  prepareReadingPositionFor(targetPath)
  filePath.value = targetPath
  if (target.kind === 'untitled') {
    currentName.value = ''
    readonly.value = false
  }
  loadEditorDocument(info.content)
  // The recovered edits stay dirty so a follow-up autosave re-persists them
  // under the bound key (or 'untitled').
  markDirty()
  renderDocument()
  setTimeout(() => { loadingFile = false }, 0)
  draftRecoverInfo.value = null
  status.value = '已恢复未保存的草稿'
  releaseStartupHold()
}

function rejectRecoverDraft() {
  // Keep the draft on disk — the user may recover later (todo 10d).
  draftRecoverVisible.value = false
  draftRecoverInfo.value = null
  releaseStartupHold()
}

// Autosave drafts (todo 10): ≤30s throttle while dirty + ≥30s idle final flush.
const AUTOSAVE_INTERVAL_MS = 30_000
let draftSaveTimer: ReturnType<typeof setTimeout> | null = null
let draftIdleTimer: ReturnType<typeof setTimeout> | null = null
let draftSnapshot: { path: string; content: string } | null = null
let draftLastWriteAt = 0
let draftInFlight = false
let draftSaveFailed = false // one silent failure stops retrying until next dirty cycle
// Bumped on every abandon (switch/exit/reload/save) so an ALREADY-IN-FLIGHT
// SaveDraft can detect that its target draft was cleared while it was awaiting
// the bridge — and delete the file its write just recreated (ORACLE-M3).
let draftAbandonToken = 0
// Outline collapse (todo 7): folding LEVEL N hides every same-level sub-tree.
const collapsedLevels = ref<Set<number>>(new Set())
// Reading progress (todo 7): 0..100, shown in preview/split modes.
const progressPct = ref(0)
// Per-document reading positions (v0.3.1): line anchor + fraction persisted in
// localStorage; survives rotation, font/width changes and app restarts.
let readingPositions: ReadingPositionMap = parseReadingPositions(
  localStorage.getItem(READING_POSITIONS_STORAGE_KEY),
)
let readingAnchor: ReadingAnchor | null = null
let readingSaveTimer: ReturnType<typeof setTimeout> | null = null
let pendingAnchorRestore: ReadingAnchor | null = null
let pendingScrollReset = false
// Image lightbox (todo 6 + v0.3.1 zoom/pan/original view).
const lightboxVisible = ref(false)
const lightboxSrc = ref('')
const lightboxImgEl = ref<HTMLImageElement | null>(null)
const lightboxState = ref<LightboxState>({ zoom: 1, x: 0, y: 0 })
const lightboxBase = ref({ width: 0, height: 0 })
const lightboxNatural = ref({ width: 0, height: 0 })
let lightboxPointers = new Map<number, { x: number; y: number }>()
let lightboxDrag: { x: number; y: number; state: LightboxState } | null = null
let lightboxPinch: { dist: number; state: LightboxState; mid: { x: number; y: number } } | null = null
let lightboxLastTap = { t: 0, x: 0, y: 0 }
let lightboxTouchHandledAt = 0
// Draft recovery prompt (todo 10) — reuses the switchConfirm modal styling.
const draftRecoverVisible = ref(false)
const draftRecoverInfo = ref<{ key: string; content: string; name?: string } | null>(null)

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
  try { localStorage.setItem('mdview.viewMode', v) } catch { /* ignore */ }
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
  if (v !== 'edit') nextTick(() => {
    const pv = previewEl.value
    if (!pv) return
    if (readingAnchor) restoreReadingAnchor(pv, readingAnchor)
    else if (v === 'preview') rememberReadingPosition(pv)
  })
})
watch(outlineVisible, (v) => {
  if (window.innerWidth <= 790) return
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
    nextTick(restoreReadingPosition)
  }
}
watch(themeMode, (v) => {
  try { localStorage.setItem('mdview.themeMode', v) } catch { /* ignore */ }
})
watch(theme, (v) => {
  if (editorView) setEditorHighlight(editorView, v === 'dark')
})
watch(readingSettings, (v) => {
  try { localStorage.setItem(READING_SETTINGS_STORAGE_KEY, serializeReadingSettings(v)) } catch { /* ignore */ }
  nextTick(restoreReadingPosition)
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

const saving = ref(false)
const saveError = ref('')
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
  viewMode.value = mode
}

// ---- find ----
const findVisible = ref(false)
const findText = ref('')
const matchPositions = ref<number[]>([])
const matchIndex = ref(0)
const findCapped = ref(false)
const findInputEl = ref<HTMLInputElement | null>(null)

function computeMatches() {
  const q = findText.value
  if (!q) {
    matchPositions.value = []
    matchIndex.value = 0
    return
  }
  const hay = source.value.toLowerCase()
  const needle = q.toLowerCase()
  const idxs: number[] = []
  let i = hay.indexOf(needle)
  while (i !== -1 && idxs.length < 10000) {
    idxs.push(i)
    i = hay.indexOf(needle, i + needle.length)
  }
  matchPositions.value = idxs
  if (matchIndex.value >= idxs.length) matchIndex.value = 0
}

watch(findText, () => {
  computeMatches()
  applyFindHighlights()
  if (matchPositions.value.length) gotoMatch(matchIndex.value)
})

function openFind() {
  closeMenu()
  readingSettingsVisible.value = false
  findVisible.value = true
  computeMatches()
  nextTick(() => {
    findInputEl.value?.focus()
    findInputEl.value?.select()
  })
  if (matchPositions.value.length) {
    applyFindHighlights()
    gotoMatch(matchIndex.value)
  }
}

function closeFind() {
  findVisible.value = false
  clearFindHighlights()
}

function findNext(back: boolean) {
  if (!findText.value) return
  computeMatches()
  const n = matchPositions.value.length
  if (!n) return
  gotoMatch(back ? matchIndex.value - 1 : matchIndex.value + 1, false)
}

function gotoMatch(i: number, keepInput = true) {
  const idxs = matchPositions.value
  if (!idxs.length) return
  matchIndex.value = ((i % idxs.length) + idxs.length) % idxs.length
  const pos = idxs[matchIndex.value]
  const len = findText.value.length
  if (viewMode.value !== 'preview' && editorView) {
    // Typing a partial match must not send the remaining keystrokes into the document.
    if (!keepInput && viewMode.value === 'edit') editorView.focus()
    // Lock before dispatch: the programmatic editor scroll must not win the
    // race against the preview mark centering below.
    scrollLockUntil = Date.now() + 60
    editorView.dispatch({
      selection: { anchor: pos, head: pos + len },
      effects: EditorView.scrollIntoView(pos, { y: 'center' }),
    })
  }
  const marks = previewEl.value?.querySelectorAll('mark.find-hit')
  if (viewMode.value !== 'edit' && marks && marks.length) {
    scrollLockUntil = Date.now() + 60
    markCurrentHit()
  } else if (viewMode.value === 'preview') {
    scrollPreviewToLine(source.value.slice(0, pos).split('\n').length)
  }
}

// ---- preview match highlighting ----
// The preview is rendered HTML, so matches are wrapped in <mark> by walking
// text nodes — a plain string replace could hit tag attributes. Marking the
// current hit keeps F3 navigation visible in preview-only mode too.

function clearFindHighlights() {
  const root = previewEl.value
  if (!root) return
  root.querySelectorAll('mark.find-hit').forEach(m => {
    const parent = m.parentNode
    if (!parent) return
    while (m.firstChild) parent.insertBefore(m.firstChild, m)
    m.remove()
    parent.normalize()
  })
}

function applyFindHighlights() {
  const root = previewEl.value
  if (!root) return
  clearFindHighlights()
  const q = findText.value
  if (!findVisible.value || !q) {
    findCapped.value = false
    return
  }
  const needle = q.toLowerCase()
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, {
    acceptNode(node: Node) {
      const t = node as Text
      const p = t.parentElement
      if (!p || !t.nodeValue) return NodeFilter.FILTER_REJECT
      if (p.closest('annotation, script, style, mark')) return NodeFilter.FILTER_REJECT
      return t.nodeValue.toLowerCase().includes(needle)
        ? NodeFilter.FILTER_ACCEPT
        : NodeFilter.FILTER_REJECT
    },
  })
  const targets: Text[] = []
  let n: Node | null
  while ((n = walker.nextNode())) targets.push(n as Text)
  // Cap the number of wrapped <mark> elements so a huge document can't freeze
  // the UI building thousands of nodes. Once we hit the cap we stop wrapping and
  // surface "500+" in the find counter.
  const MAX_MARKS = 500
  let k = 0
  let capped = false
  for (const node of targets) {
    const text = node.nodeValue || ''
    const lower = text.toLowerCase()
    const frag = document.createDocumentFragment()
    let last = 0
    let idx = lower.indexOf(needle)
    while (idx !== -1) {
      if (k >= MAX_MARKS) {
        capped = true
        break
      }
      if (idx > last) frag.appendChild(document.createTextNode(text.slice(last, idx)))
      const mark = document.createElement('mark')
      mark.className = k === matchIndex.value ? 'find-hit find-current' : 'find-hit'
      mark.textContent = text.slice(idx, idx + needle.length)
      frag.appendChild(mark)
      k++
      last = idx + needle.length
      idx = lower.indexOf(needle, last)
    }
    if (capped) {
      // Flush the remainder of this node as plain text, then stop entirely.
      frag.appendChild(document.createTextNode(text.slice(last)))
      node.parentNode?.replaceChild(frag, node)
      break
    }
    if (last < text.length) frag.appendChild(document.createTextNode(text.slice(last)))
    node.parentNode?.replaceChild(frag, node)
  }
  findCapped.value = capped
}

function markCurrentHit() {
  const marks = previewEl.value?.querySelectorAll('mark.find-hit')
  if (!marks || !marks.length) return
  marks.forEach((m, i) => m.classList.toggle('find-current', i === matchIndex.value))
  const idx = Math.min(matchIndex.value, marks.length - 1)
  marks[idx]?.scrollIntoView({ block: 'center' })
}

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
  if (wasClean) draftSaveFailed = false // fresh edit session: retry drafts again
  scheduleDraftSave()
}

function markClean() {
  dirty.value = false
  SetDirty(false).catch(() => {})
  updateTitle()
}

// ---- autosave drafts (todo 10) ----
// Never write on the keystroke hot path: a throttled timer (≤30s while dirty)
// plus an idle flush (≥30s after editing stops). Each scheduling round captures
// a {path, content} snapshot; the write only lands after a triple check so a
// stale timer can't resurrect abandoned content.

async function draftKey(path: string): Promise<string> {
  return path ? sha1Hex(path) : 'untitled'
}

async function sha1Hex(s: string): Promise<string> {
  const data = new TextEncoder().encode(s)
  const buf = await crypto.subtle.digest('SHA-1', data)
  return Array.from(new Uint8Array(buf))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('')
}

function scheduleDraftSave() {
  if (!dirty.value) return
  // Refresh the snapshot on every edit so the guarded write always sees the
  // newest content; timers only — never disk IO on the keystroke hot path.
  draftSnapshot = { path: filePath.value, content: source.value }
  // Final flush: fires once, 30s after the LAST edit.
  if (draftIdleTimer) clearTimeout(draftIdleTimer)
  draftIdleTimer = setTimeout(() => {
    draftIdleTimer = null
    void writeDraftSnapshot()
  }, AUTOSAVE_INTERVAL_MS)
  // Throttle: while editing keeps going, write at most every 30s.
  if (draftSaveTimer) return
  const due = draftLastWriteAt + AUTOSAVE_INTERVAL_MS - Date.now()
  draftSaveTimer = setTimeout(() => {
    draftSaveTimer = null
    void writeDraftSnapshot()
  }, Math.max(0, due))
}

async function writeDraftSnapshot() {
  const snap = draftSnapshot
  if (!snap) return
  // Triple guard (ORACLE-M3): same path, still dirty, content unchanged.
  // The dirty check blocks reloadFromDisk's same-path stale save; the content
  // check blocks a timer from a superseded editing session.
  const shouldWrite =
    filePath.value === snap.path && dirty.value === true && snap.content === source.value
  if (!shouldWrite) return
  if (draftInFlight || draftSaveFailed) return
  draftInFlight = true
  // Open the throttle window at write START so keystrokes landing during the
  // async SaveDraft schedule the next write at +30s instead of immediately
  // hitting the in-flight guard and stalling the cadence.
  draftLastWriteAt = Date.now()
  const myToken = draftAbandonToken
  try {
    await SaveDraft(await draftKey(snap.path), snap.content)
    if (myToken !== draftAbandonToken) {
      // The draft was abandoned while the write was in flight: delete the
      // file this write just recreated so abandoned content cannot resurrect.
      await ClearDraft(await draftKey(snap.path)).catch(() => {})
      return
    }
  } catch {
    // Silent once; stop retrying this session until the doc goes clean→dirty.
    draftSaveFailed = true
  } finally {
    draftInFlight = false
  }
}

// Abandoning content on `path`: clear the stored draft AND cancel this key's
// pending timers / in-flight write so a late SaveDraft can't recreate it
// (ORACLE-M3: ClearDraft-then-inflight-WriteBack resurrection).
function abandonDraftFor(path: string) {
  // Bump FIRST: any in-flight write that started before this abandon will see
  // a token mismatch when it resolves and clean up after itself.
  draftAbandonToken++
  if (draftSaveTimer) {
    clearTimeout(draftSaveTimer)
    draftSaveTimer = null
  }
  if (draftIdleTimer) {
    clearTimeout(draftIdleTimer)
    draftIdleTimer = null
  }
  // The pending snapshot belongs to the abandoned session; drop it.
  draftSnapshot = null
  const key = path ? sha1Hex(path) : Promise.resolve('untitled')
  key
    .then((k) => ClearDraft(k))
    .catch(() => {})
}

function editorState(text: string) {
  return createMarkdownState(text, theme.value === 'dark', (t) => { source.value = t })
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
  pendingPreviewFullReplace = true
}

function loadEditorDocument(text: string) {
  resetDocumentImages(extractImageRoot(text))
  saveError.value = ''
  status.value = ''
  closeMenu()
  // A fresh state clears undo AND redo, even for files with identical contents.
  const state = editorState(text)
  editorView?.setState(state)
  // Use CodeMirror's LF offsets for find and stats. SaveFile restores fileNewline.
  source.value = state.doc.toString()
}

function applyLoaded(r: OpenResultLike) {
  // Discard the previous draft only after the picker and read succeeded.
  if (dirty.value) abandonDraftFor(filePath.value)
  loadingFile = true
  prepareReadingPositionFor(r.path)
  filePath.value = r.path
  loadEditorDocument(r.content)
  fileEnc.value = r.encoding || 'utf-8'
  fileNewline.value = r.newline || 'lf'
  // SAF-derived state (Android): a document whose provider reports no
  // FLAG_SUPPORTS_WRITE is read-only (save() routes to saveAs()), and the
  // provider DISPLAY_NAME feeds the toolbar / save-as default. Desktop leaves
  // both at their defaults (false / '').
  readonly.value = r.readonly === true
  currentName.value = r.name || ''
  markClean()
  refreshRecents()
  renderDocument()
  setTimeout(() => { loadingFile = false }, 0)
}

async function loadPath(path: string): Promise<boolean> {
  try {
    applyLoaded(await ReadFileAt(path))
    return true
  } catch (e: any) {
    status.value = String(e)
    return false
  }
}

async function openFileDialog() {
  try {
    applyLoaded(await OpenFile())
  } catch (e: any) {
    // Dialog cancel is a normal user action, not an error.
    if (!/cancelled/i.test(String(e))) status.value = String(e)
  }
}

// A document switch (recent dropdown, second-instance open-path, preview .md
// link, or the open dialog) must not silently discard unsaved edits. When the
// current doc is dirty we ask for confirmation and defer the switch; the startup
// restore path and reloadFromDisk manage their own modals and skip this guard.
function requestSwitch(action: () => void) {
  if (!dirty.value) {
    action()
    return
  }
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
function applyOpenText(payload: OpenTextPayload) {
  if (dirty.value) abandonDraftFor(filePath.value)
  loadingFile = true
  prepareReadingPositionFor(payload.filePath)
  filePath.value = payload.filePath
  currentName.value = ''
  readonly.value = false
  loadEditorDocument(payload.content)
  markDirty()
  renderDocument()
  setTimeout(() => { loadingFile = false }, 0)
}

function open() {
  closeMenu()
  requestSwitch(() => { void openFileDialog() })
}

function save() {
  return writeDocument(saveAction({ filePath: filePath.value, readonly: readonly.value }) === 'saveAs')
}

function saveAs() {
  return writeDocument(true)
}

async function writeDocument(asNew: boolean) {
  if (saving.value) return
  saving.value = true
  try {
    const path = asNew ? await PickSavePath(displayPath.value) : filePath.value
    if (!path) return
    const text = source.value
    const originalPath = filePath.value
    await SaveFile(path, text, fileEnc.value, fileNewline.value)
    // A delayed write must never mark newer edits or another document clean.
    if (originalPath !== filePath.value || text !== source.value) return
    saveError.value = ''
    status.value = ''
    if (asNew) await finalizeSaveAs(path)
    else {
      markClean()
      abandonDraftFor(path)
    }
  } catch (e: unknown) {
    if (!/cancelled/i.test(String(e))) {
      retryAs.value = asNew
      await handleUnmappableSave(e)
    }
  } finally {
    saving.value = false
  }
}

// Post-save bookkeeping shared by saveAs and the "另存为 UTF-8" remedy.
async function finalizeSaveAs(p: string) {
  // The untitled draft (if any) is now superseded by the real file.
  const oldPath = filePath.value
  persistReadingPositionNow()
  if (oldPath !== p) {
    readingPositions = moveReadingPosition(readingPositions, positionKey(oldPath), positionKey(p))
    saveReadingPositions()
  }
  filePath.value = p
  if (oldPath !== p) {
    resetDocumentImages(extractImageRoot(source.value))
    renderDocument()
  }
  markClean()
  abandonDraftFor(p)
  if (oldPath) abandonDraftFor(oldPath)
  else abandonDraftFor('')
  saveError.value = ''
  status.value = ''
  // A successful save-as rebinds filePath to a new (writable) document: the
  // read-only flag no longer applies, and the toolbar name must follow the new
  // file (plan todo 10(g1), review D1/Momus#1). The name is re-read from the
  // recents entry so it stays the provider DISPLAY_NAME, never the URI tail.
  readonly.value = false
  await refreshRecents()
  const entry = recents.value.find((e) => e.id === p)
  currentName.value = entry?.name || ''
  updateTitle()
}

// A SaveFile rejection carrying `encoding-unmappable` means the document is
// byte-fidelity and the new non-Latin-1 input cannot be written under its
// original encoding. The reject path must NOT clear dirty or drop the draft;
// only a confirmed "另存为 UTF-8" proceeds, and only then does fileEnc flip.
async function handleUnmappableSave(e: unknown) {
  const message = e instanceof Error ? e.message : String(e)
  if (remedyForToken(message) !== 'save-as-utf8') {
    saveError.value = message
    return
  }
  saveAsUtf8ConfirmVisible.value = true
}

function confirmSaveAsUtf8() {
  saveAsUtf8ConfirmVisible.value = false
  void runSaveAsUtf8Remedy()
}

async function runSaveAsUtf8Remedy() {
  const prevEnc = fileEnc.value
  saving.value = true
  const result = await saveAsUtf8(
    {
      setFileEnc: (enc) => { fileEnc.value = enc },
      pickSavePath: (name) => PickSavePath(name),
      saveFile: (p, c, enc, nl) => SaveFile(p, c, enc, nl),
    },
    displayPath.value,
    source.value,
    fileNewline.value,
  ).catch((error: unknown) => {
    if (!/cancelled/i.test(String(error))) {
      retryAs.value = true
      saveError.value = String(error)
    }
    return { saved: false, path: null }
  }).finally(() => { saving.value = false })
  if (result.saved && result.path) {
    await finalizeSaveAs(result.path)
  } else {
    // Picker cancelled: the document is still byte-fidelity, so restore the
    // original label or a later plain save would write the latin1-mapped
    // string as UTF-8 and corrupt the file.
    fileEnc.value = prevEnc
  }
}

function confirmExit() {
  // "不保存退出" abandons the current doc's content: clear its draft first
  // (todo 10c). Note the button semantics: the exit modal's 不保存退出 calls
  // this, so abandon before handing control to the Go side.
  flushCurrentReadingPosition()
  abandonDraftFor(filePath.value)
  ConfirmExit()
}

async function saveAndExit() {
  await save()
  if (!dirty.value) ConfirmExit()
  else exitConfirmVisible.value = false
}

async function reloadFromDisk() {
  fileChangedVisible.value = false
  if (filePath.value) await loadPath(filePath.value)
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
      // bridge fallback (the 20-symbol export set is frozen). A missing API or
      // a denied permission must surface "复制失败", never throw or fall back.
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
  // (2) Image → lightbox. Read the clicked node's src directly (works for
  // data:/https: alike, no cache lookup). Skip lazy placeholders or empty
  // src so a 1×1 transparent placeholder never opens a blank lightbox.
  const img = target.closest('img')
  if (img) {
    if (img.dataset.lazy || !img.getAttribute('src')) return
    e.preventDefault()
    openLightbox(img)
    return
  }
  // (3) Links.
  const a = target.closest('a')
  if (!a) return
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

// ---- lightbox (zoom / pan / original view) ----
function lightboxViewSize() {
  return { width: window.innerWidth, height: window.innerHeight }
}

function lightboxImageStyle() {
  const s = lightboxState.value
  return { transform: `translate(${s.x}px, ${s.y}px) scale(${s.zoom})` }
}

const lightboxPct = computed(() => {
  const base = lightboxBase.value.width
  const natural = lightboxNatural.value.width
  const zoom = lightboxState.value.zoom
  if (!base || !natural) return Math.round(zoom * 100)
  return Math.round(((zoom * base) / natural) * 100)
})

function measureLightboxImage() {
  const img = lightboxImgEl.value
  if (!img) return
  if (img.naturalWidth > 0 && img.naturalHeight > 0) {
    lightboxNatural.value = { width: img.naturalWidth, height: img.naturalHeight }
  }
  const rect = img.getBoundingClientRect()
  const zoom = lightboxState.value.zoom || 1
  if (rect.width > 0 && rect.height > 0) {
    lightboxBase.value = { width: rect.width / zoom, height: rect.height / zoom }
  }
}

function onLightboxImgLoad() {
  measureLightboxImage()
  // Clamp any pending pan/zoom to the measured image box.
  lightboxState.value = clampLightboxState(
    lightboxState.value,
    lightboxBase.value,
    lightboxViewSize(),
  )
}

function openLightbox(img: HTMLImageElement) {
  // Record the original document position implicitly: the overlay is fixed and
  // never scrolls the preview, so closing restores the same reading position.
  lightboxSrc.value = img.src
  lightboxState.value = { zoom: 1, x: 0, y: 0 }
  lightboxBase.value = { width: 0, height: 0 }
  lightboxNatural.value = {
    width: img.naturalWidth || 0,
    height: img.naturalHeight || 0,
  }
  lightboxPointers = new Map()
  lightboxDrag = null
  lightboxPinch = null
  lightboxLastTap = { t: 0, x: 0, y: 0 }
  lightboxVisible.value = true
  nextTick(measureLightboxImage)
}

function closeLightbox() {
  lightboxVisible.value = false
  lightboxSrc.value = ''
  lightboxState.value = { zoom: 1, x: 0, y: 0 }
  lightboxPointers = new Map()
  lightboxDrag = null
  lightboxPinch = null
}

function zoomLightboxBy(factor: number) {
  const base = lightboxBase.value
  if (!base.width) return
  const view = lightboxViewSize()
  lightboxState.value = zoomLightboxAt(
    lightboxState.value,
    clampLightboxZoom(lightboxState.value.zoom * factor),
    { x: view.width / 2, y: view.height / 2 },
    base,
    view,
  )
}

function resetLightbox() {
  lightboxState.value = { zoom: 1, x: 0, y: 0 }
}

function viewLightboxOriginal() {
  const base = lightboxBase.value
  const natural = lightboxNatural.value
  if (!base.width || !natural.width) return
  const view = lightboxViewSize()
  lightboxState.value = zoomLightboxAt(
    lightboxState.value,
    originalLightboxZoom(natural, base),
    { x: view.width / 2, y: view.height / 2 },
    base,
    view,
  )
}

function onLightboxWheel(e: WheelEvent) {
  const base = lightboxBase.value
  if (!base.width) return
  const view = lightboxViewSize()
  lightboxState.value = zoomLightboxAt(
    lightboxState.value,
    lightboxState.value.zoom * wheelZoomFactor(e.deltaY),
    { x: e.clientX, y: e.clientY },
    base,
    view,
  )
}

function onLightboxDblClick(e: MouseEvent) {
  // Touch double-tap is detected in pointerup; ignore the synthetic dblclick
  // WebView may emit right after it.
  if (Date.now() - lightboxTouchHandledAt < 500) return
  const base = lightboxBase.value
  if (!base.width) return
  lightboxState.value = toggleLightboxZoom(
    lightboxState.value,
    { x: e.clientX, y: e.clientY },
    base,
    lightboxViewSize(),
  )
}

function onLightboxPointerDown(e: PointerEvent) {
  if (e.pointerType === 'mouse' && e.button !== 0) return
  try { (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId) } catch { /* ignore */ }
  lightboxPointers.set(e.pointerId, { x: e.clientX, y: e.clientY })
  if (lightboxPointers.size === 1) {
    lightboxDrag = { x: e.clientX, y: e.clientY, state: { ...lightboxState.value } }
    lightboxPinch = null
  } else if (lightboxPointers.size === 2) {
    const pts = [...lightboxPointers.values()]
    lightboxPinch = {
      dist: Math.hypot(pts[0].x - pts[1].x, pts[0].y - pts[1].y),
      state: { ...lightboxState.value },
      mid: { x: (pts[0].x + pts[1].x) / 2, y: (pts[0].y + pts[1].y) / 2 },
    }
    lightboxDrag = null
  }
}

function onLightboxPointerMove(e: PointerEvent) {
  if (!lightboxPointers.has(e.pointerId)) return
  lightboxPointers.set(e.pointerId, { x: e.clientX, y: e.clientY })
  const base = lightboxBase.value
  if (!base.width) return
  const view = lightboxViewSize()
  if (lightboxPointers.size >= 2 && lightboxPinch) {
    const pts = [...lightboxPointers.values()]
    const dist = Math.hypot(pts[0].x - pts[1].x, pts[0].y - pts[1].y)
    if (lightboxPinch.dist <= 0) return
    lightboxState.value = zoomLightboxAt(
      lightboxPinch.state,
      lightboxPinch.state.zoom * (dist / lightboxPinch.dist),
      lightboxPinch.mid,
      base,
      view,
    )
  } else if (lightboxPointers.size === 1 && lightboxDrag) {
    lightboxState.value = panLightboxBy(
      lightboxDrag.state,
      e.clientX - lightboxDrag.x,
      e.clientY - lightboxDrag.y,
      base,
      view,
    )
  }
}

function onLightboxPointerUp(e: PointerEvent) {
  lightboxPointers.delete(e.pointerId)
  if (lightboxPointers.size === 0) {
    if (e.pointerType !== 'mouse') {
      const now = Date.now()
      if (
        now - lightboxLastTap.t < 320 &&
        Math.hypot(e.clientX - lightboxLastTap.x, e.clientY - lightboxLastTap.y) < 30
      ) {
        const base = lightboxBase.value
        if (base.width) {
          lightboxState.value = toggleLightboxZoom(
            lightboxState.value,
            { x: e.clientX, y: e.clientY },
            base,
            lightboxViewSize(),
          )
        }
        lightboxTouchHandledAt = now
        lightboxLastTap = { t: 0, x: 0, y: 0 }
      } else {
        lightboxLastTap = { t: now, x: e.clientX, y: e.clientY }
      }
    }
    lightboxDrag = null
    lightboxPinch = null
  } else if (lightboxPointers.size === 1) {
    const p = [...lightboxPointers.values()][0]
    lightboxDrag = { x: p.x, y: p.y, state: { ...lightboxState.value } }
    lightboxPinch = null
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
    previewBlockSigs = []
    previewBlockLines = []
    pendingPreviewFullReplace = false
    return
  }
  const blocks = expandBlockStrings(rendered.blocks)
  const newSigs = blocks.map(blockSignature)
  const newLines = blocks.map(blockLine)
  const oldNodes = Array.from(root.children)
  const canPatch =
    !forceFull && oldNodes.length === previewBlockSigs.length && previewBlockSigs.length > 0
  if (!canPatch) {
    root.innerHTML = blocks.join('')
    previewBlockSigs = newSigs
    previewBlockLines = newLines
    pendingPreviewFullReplace = false
    return
  }
  const oldSigs = previewBlockSigs
  const oldLines = previewBlockLines
  const oldLen = oldSigs.length
  const newLen = newSigs.length
  let prefix = 0
  while (prefix < oldLen && prefix < newLen && oldSigs[prefix] === newSigs[prefix]) prefix++
  let suffix = 0
  while (
    suffix < oldLen - prefix &&
    suffix < newLen - prefix &&
    oldSigs[oldLen - 1 - suffix] === newSigs[newLen - 1 - suffix]
  ) suffix++
  const shiftKept = (oi: number, ni: number) => {
    if (oldLines[oi] > 0 && newLines[ni] > 0 && oldLines[oi] !== newLines[ni]) {
      shiftSourceLines(oldNodes[oi], newLines[ni] - oldLines[oi])
    }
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
  previewBlockSigs = newSigs
  previewBlockLines = newLines
  pendingPreviewFullReplace = false
}

function commitRenderedPreview(rendered: RenderedMarkdown, previousScroll: number) {
  const root = extractImageRoot(source.value)
  if (root !== imageRoot.value) resetDocumentImages(root)
  updatePreviewDom(rendered, pendingPreviewFullReplace)
  previewStale = false
  outline.value = extractOutline(source.value)
  if (loadingFile) activeOutlineLine.value = outline.value[0]?.line || 0
  computeStats(source.value)
  nextTick(() => {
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
        readingAnchor = pendingAnchorRestore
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
    }
    // Order matters: mermaid replaces <pre> blocks, so it MUST run (awaited)
    // before copy buttons are injected, and both before images resolve.
    void (async () => {
      await renderMermaidDiagrams()
      injectCopyButtons()
      resolveImages()
    })()
    if (findVisible.value && findText.value) {
      applyFindHighlights()
      const marks = previewEl.value?.querySelectorAll('mark.find-hit')
      marks?.forEach((m, i) => m.classList.toggle('find-current', i === matchIndex.value))
    }
  })
}

function renderError(e: unknown) {
  // Keep the previous preview intact so the user doesn't lose context; just
  // surface a short, non-fatal error in the status bar.
  status.value = '渲染出错: ' + (e instanceof Error ? e.message : String(e))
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
    commitRenderedPreview(renderMarkdownDocument(source.value), st)
  } catch (e: unknown) {
    renderError(e)
  }
}

// ---- worker-backed preview for split/preview edits (v0.3.1) ----
function ensureRenderWorker(): Worker | null {
  if (renderWorker) return renderWorker
  try {
    renderWorker = new Worker(new URL('./lib/markdown.worker.ts', import.meta.url), {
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
    }, 200)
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
  const cjkRe = /[一-鿿ぁ-ヿ가-힯]/g
  const cjk = (s.match(cjkRe) || []).length
  const words = cjk + (s.replace(cjkRe, ' ').match(/[A-Za-z0-9_]+/g) || []).length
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
}

// Highlight the outline entry that contains the given 1-indexed source line,
// so the outline doubles as a reading-position indicator.
const activeOutlineLine = ref(0)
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
  if (!pv.children.length) return null
  const top = pv.getBoundingClientRect().top
  let lo = 0
  let hi = pv.children.length
  while (lo + 1 < hi) {
    const mid = (lo + hi) >> 1
    if (pv.children[mid].getBoundingClientRect().top <= top + 1) lo = mid
    else hi = mid
  }
  const block = pv.children[lo] as HTMLElement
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
  const children = Array.from(pv.children) as HTMLElement[]
  if (!children.length) return
  const lines = children.map((c) => parseInt(c.dataset.sourceLine || '0', 10) || 0)
  const block = children[pickAnchorIndex(lines, anchor)]
  if (!block) return
  const pvRect = pv.getBoundingClientRect()
  const rect = block.getBoundingClientRect()
  pv.scrollTop += rect.top - pvRect.top + rect.height * anchor.fraction
  const max = pv.scrollHeight - pv.clientHeight
  progressPct.value = max > 0 ? Math.min(100, Math.max(0, (pv.scrollTop / max) * 100)) : 0
}

function restoreReadingPosition() {
  const pv = previewEl.value
  if (!pv || viewMode.value === 'edit' || !readingAnchor) return
  restoreReadingAnchor(pv, readingAnchor)
}

function rememberReadingPosition(pv: HTMLElement, persist = true) {
  const anchor = captureReadingAnchor(pv)
  if (!anchor) return
  readingAnchor = anchor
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
  if (!readingAnchor) return
  readingPositions = putReadingPosition(readingPositions, positionKey(filePath.value), readingAnchor)
  saveReadingPositions()
}

function flushCurrentReadingPosition() {
  const pv = previewEl.value
  if (pv && viewMode.value !== 'edit' && pv.children.length) {
    const anchor = captureReadingAnchor(pv)
    if (anchor) readingAnchor = anchor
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

function prepareReadingPositionFor(newPath: string) {
  flushCurrentReadingPosition()
  resetPreviewPipeline()
  pendingPreviewFullReplace = true
  const saved = getReadingPosition(readingPositions, positionKey(newPath)) || null
  readingAnchor = saved
  pendingAnchorRestore = saved
  pendingScrollReset = !saved
}

function onPreviewScroll() {
  // Progress bar first, BEFORE any guard (METIS#4): in preview-only mode the
  // split-sync guards below would return early and the bar would freeze.
  const pvProgress = previewEl.value
  if (pvProgress) {
    if (viewMode.value !== 'edit') rememberReadingPosition(pvProgress)
    const max = pvProgress.scrollHeight - pvProgress.clientHeight
    progressPct.value = max > 0 ? Math.min(100, (pvProgress.scrollTop / max) * 100) : 0
  }
  if (viewMode.value !== 'split' && !outlineVisible.value) return
  if (Date.now() < scrollLockUntil) return
  const view = editorView
  const pv = previewEl.value
  if (!view || !pv) return
  const pvRect = pv.getBoundingClientRect()
  const blocks = pv.querySelectorAll<HTMLElement>('[data-source-line]')
  let line = 1
  for (const b of Array.from(blocks)) {
    const r = b.getBoundingClientRect()
    if (r.top - pvRect.top <= 12) line = parseInt(b.dataset.sourceLine || '1', 10) || 1
    else break
  }
  updateActiveOutline(line)
  if (viewMode.value !== 'split') return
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
  if (idx >= 0 && collapsedLevels.value.size) {
    const toExpand = new Set(collapsedLevels.value)
    for (let i = 0; i < idx; i++) {
      const lvl = outline.value[i].level
      if (lvl < o.level) toExpand.delete(lvl)
    }
    if (toExpand.size !== collapsedLevels.value.size) collapsedLevels.value = toExpand
  }
  const el = previewEl.value?.querySelector('[id="' + CSS.escape(o.slug) + '"]')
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
    }, 200)
    queueWorkerParse(source.value)
  }
})

function onKeydown(e: KeyboardEvent) {
  const k = e.key.toLowerCase()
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
      openFind()
      return
    }
  }
  if (k === 'f3') {
    e.preventDefault()
    if (!findVisible.value) openFind()
    else findNext(e.shiftKey)
    return
  }
  if (k === 'escape') dismissPanel(e)
}

// Esc and the Android system back action dismiss one layer, topmost first.
function dismissPanel(event: Event) {
  if (lightboxVisible.value) closeLightbox()
  else if (readingSettingsVisible.value) readingSettingsVisible.value = false
  else if (draftRecoverVisible.value) rejectRecoverDraft()
  else if (saveAsUtf8ConfirmVisible.value) saveAsUtf8ConfirmVisible.value = false
  else if (switchConfirmVisible.value) cancelSwitch()
  else if (fileChangedVisible.value) fileChangedVisible.value = false
  else if (exitConfirmVisible.value) exitConfirmVisible.value = false
  else if (isPhone.value && outlineVisible.value) outlineVisible.value = false
  else if (menu.value) closeMenu()
  else if (findVisible.value) closeFind()
  else return
  event.preventDefault()
}

let systemThemeListener: ((e: MediaQueryListEvent) => void) | null = null
function flushReadingOnPageHide() {
  flushCurrentReadingPosition()
}
function flushReadingOnVisibility() {
  if (document.visibilityState === 'hidden') flushCurrentReadingPosition()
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
    fileChanged: () => {
      if (loadingFile || !filePath.value) return
      if (!dirty.value) {
        // Not modified locally — follow the disk silently.
        void loadPath(filePath.value).then(ok => {
          if (ok) status.value = '文件已在磁盘上更新，已重新加载'
        })
      } else {
        fileChangedVisible.value = true
      }
    },
    imeHeight: (cssValue) => {
      // Native inset consumption already pads the WebView container; this CSS
      // variable + scrollIntoView is the editor-side fallback so the caret line
      // stays visible above the keyboard. Never during IME composition — that
      // would fight cm-editor.ts's composing-period skip logic.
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
  if (recents.value.length > 0) {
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
  document.removeEventListener('visibilitychange', flushReadingOnVisibility)
  if (systemDarkQuery && systemThemeListener) {
    systemDarkQuery.removeEventListener('change', systemThemeListener)
  }
  flushCurrentReadingPosition()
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
  <div class="app" :class="{ dark: theme === 'dark' }" :style="readingStyle">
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
        <button :aria-pressed="findVisible" title="查找 (Ctrl+F)" @click="openFind"><ToolbarIcon name="find"/>查找</button>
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
          <button :disabled="checkingUpdate" @click="manualCheckUpdate">
            <ToolbarIcon name="update"/>{{ checkingUpdate ? '检查中…' : '检查更新' }}
          </button>
          <div v-if="isPhone" class="menu-caption stats">{{ stats.words }} 字 · {{ stats.chars }} 字符 · {{ fileNewline.toUpperCase() }}</div>
        </template>
      </div>
      <div v-if="viewMode !== 'edit'" class="progress-track">
        <div class="progress-bar" :style="{ width: progressPct + '%' }"></div>
      </div>
    </nav>
    <div v-if="findVisible" class="findbar" role="search">
      <input ref="findInputEl" v-model="findText" placeholder="查找..." aria-label="查找内容"
        spellcheck="false" @keydown.enter.prevent="findNext($event.shiftKey)"/>
      <span class="find-count" aria-live="polite">
        {{ findText ? (matchPositions.length ? (findCapped ? '500+' : (matchIndex + 1) + '/' + matchPositions.length) : '无结果') : '' }}
      </span>
      <button title="上一个 (Shift+F3)" aria-label="上一个" @click="findNext(true)"><ToolbarIcon name="up"/></button>
      <button title="下一个 (F3 / Enter)" aria-label="下一个" @click="findNext(false)"><ToolbarIcon name="down"/></button>
      <button title="关闭 (Esc)" aria-label="关闭查找" @click="closeFind"><ToolbarIcon name="close"/></button>
    </div>
    <div class="main" :class="'mode-' + viewMode">
      <div class="editor" ref="editorHost"></div>
      <div
        class="preview"
        ref="previewEl"
        @click="onPreviewClick"
        @scroll="onPreviewScroll"
      ></div>
      <!-- D3: on phones the outline is an overlay drawer (CSS turns the docked
           column into a fixed right-side drawer with a scrim); clicking an
           entry closes it via gotoOutlineMobile. Desktop keeps the docked
           column and the plain gotoOutline. -->
      <div v-if="outlineVisible && isPhone" class="outline-mask" @click="outlineVisible = false"></div>
      <div v-if="outlineVisible" class="outline" :class="{ 'outline-drawer': isPhone }">
        <div class="outline-title">文档大纲</div>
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
    <div v-if="saveError" class="save-error" role="alert">
      <span>{{ saveError }}</span>
      <button :disabled="saving" @click="writeDocument(retryAs)">重试</button>
      <button :disabled="saving" @click="saveAs">另存为</button>
    </div>
    <div v-if="exitConfirmVisible" class="modal-mask">
      <div class="modal">
        <div class="modal-title">未保存的修改</div>
        <div class="modal-body">文档有未保存的修改。要怎么处理？</div>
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
    <div v-if="draftRecoverVisible" class="modal-mask">
      <div class="modal">
        <div class="modal-title">未保存的草稿</div>
        <div class="modal-body">检测到未保存的草稿：{{ draftRecoverInfo?.name }}，是否恢复？</div>
        <div class="modal-actions">
          <button @click="confirmRecoverDraft">恢复</button>
          <button @click="rejectRecoverDraft">暂不</button>
        </div>
      </div>
    </div>
    <div v-if="readingSettingsVisible" class="modal-mask" @click.self="readingSettingsVisible = false">
      <div class="modal reading-settings" role="dialog" aria-modal="true" aria-label="阅读设置">
        <div class="modal-title">阅读设置</div>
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
        <div class="modal-actions">
          <button type="button" @click="resetReadingSettings">恢复默认</button>
          <button type="button" @click="readingSettingsVisible = false">完成</button>
        </div>
      </div>
    </div>
    <div v-if="lightboxVisible" class="img-lightbox" @click="closeLightbox" @wheel.prevent="onLightboxWheel">
      <img
        ref="lightboxImgEl"
        class="img-lightbox-img"
        :class="{ zoomed: lightboxState.zoom > 1 }"
        :src="lightboxSrc"
        :style="lightboxImageStyle()"
        alt=""
        draggable="false"
        @load="onLightboxImgLoad"
        @click.stop
        @dblclick.prevent="onLightboxDblClick"
        @dragstart.prevent
        @pointerdown="onLightboxPointerDown"
        @pointermove="onLightboxPointerMove"
        @pointerup="onLightboxPointerUp"
        @pointercancel="onLightboxPointerUp"
      />
      <div class="img-lightbox-bar" role="toolbar" aria-label="图片查看" @click.stop>
        <button type="button" aria-label="缩小" title="缩小" @click="zoomLightboxBy(1 / 1.25)">−</button>
        <span class="img-lightbox-pct" aria-live="polite">{{ lightboxPct }}%</span>
        <button type="button" aria-label="放大" title="放大" @click="zoomLightboxBy(1.25)">＋</button>
        <button type="button" @click="viewLightboxOriginal">原图</button>
        <button type="button" @click="resetLightbox">适应</button>
        <button type="button" aria-label="关闭图片" title="关闭 (Esc)" @click="closeLightbox">关闭</button>
      </div>
    </div>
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
  display: flex;
  flex-direction: column;
  height: 100%;
  background: var(--bg);
  color: var(--fg);
  -webkit-tap-highlight-color: transparent;
}
.app.dark {
  color-scheme: dark;
  --bg: #141c2d;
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
.file-actions, .view-actions, .seg, .toolbar button, .findbar, .findbar button, .status, .statusline, .path {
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
.toolbar button[aria-pressed="true"], .toolbar button[aria-expanded="true"] {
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
.findbar { flex: none; justify-content: flex-end; gap: 5px; padding: 5px 12px; background: var(--panel); border-bottom: 1px solid var(--border); font-size: 13px; }
.findbar input { width: 240px; min-width: 0; padding: 6px 10px; background: var(--bg); border: 1px solid var(--border); border-radius: 6px; }
.find-count { min-width: 44px; text-align: center; color: var(--muted); font-size: 12px; }
.main { flex: 1; min-height: 0; display: grid; grid-template-columns: minmax(0,1fr) auto; grid-template-rows: minmax(0,1fr); overflow: hidden; }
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
  .findbar { order: 2; width: 100%; padding: 4px 7px; border-top: 1px solid var(--border); border-bottom: 0; }
  .findbar input { flex: 1; width: 0; font-size: 16px; }
  .main .preview { padding: 20px 14px 30px; }
  .outline-mask { position: fixed; inset: 0; background: #101d3659; z-index: 80; }
  .outline-drawer { position: fixed; inset: 0 0 0 auto; z-index: 90; width: min(280px, 80vw); box-shadow: -4px 0 16px #101d3626; }
  .modal-mask .modal { width: calc(100vw - 24px); max-width: 380px; max-height: calc(100vh - 32px); overflow: auto; }
  .modal-actions { flex-wrap: wrap; }
  .modal-actions button { flex: 1 1 auto; }
}
.preview h1, .preview h2, .preview h3 { line-height: 1.45; margin: 22px 0 8px; }
.preview h1 { font-size: 1.75em; letter-spacing: .02em; margin-bottom: 12px; }
.preview h2 { font-size: 1.25em; }
.preview h3 { font-size: 1.125em; }
.preview p { margin: 0 0 12px; }
.preview > :first-child { margin-top: 0; }
.preview a { color: var(--accent-border); text-underline-offset: 3px; }
.preview .katex-display { overflow-x: auto; padding-block: 3px; max-width: 100%; }
.preview .katex, .preview .katex-display, .preview .table-scroll, .preview pre, .preview .md-mermaid, .preview img { max-width: 100%; }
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
/* Image lightbox (todo 6 + v0.3.1): above findbar (60) and modals (100). */
.img-lightbox { position: fixed; inset: 0; background: rgba(0,0,0,.86); display: flex; align-items: center; justify-content: center; z-index: 1000; overflow: hidden; touch-action: none; user-select: none; }
.img-lightbox-img { max-width: 92vw; max-height: 92vh; border-radius: 4px; box-shadow: 0 8px 40px rgba(0,0,0,.5); cursor: grab; transform-origin: center center; will-change: transform; touch-action: none; }
.img-lightbox-img:active { cursor: grabbing; }
.img-lightbox-bar { position: fixed; left: 50%; bottom: 14px; transform: translateX(-50%); display: flex; align-items: center; gap: 4px; padding: 4px 6px; border-radius: 10px; background: rgba(20,28,45,.9); color: #fff; box-shadow: 0 4px 18px rgba(0,0,0,.35); z-index: 1001; }
.img-lightbox-bar button { color: #fff; min-height: 36px; min-width: 40px; padding: 0 10px; border-radius: 6px; }
@media (hover: hover) { .img-lightbox-bar button:hover { background: rgba(255,255,255,.14); } }
.img-lightbox-pct { min-width: 48px; text-align: center; font-size: 12px; font-variant-numeric: tabular-nums; }
@media (pointer: coarse), (max-width: 640px) { .img-lightbox-bar button { min-height: 48px; min-width: 48px; } }
/* Image failure placeholder + in-place retry (v0.3.1). */
.img-error { display: flex; flex-wrap: wrap; align-items: center; gap: 8px 12px; max-width: 100%; margin: 10px 0; padding: 12px 14px; border: 1px dashed var(--border); border-radius: 6px; background: var(--panel); color: var(--muted); font-size: 13px; }
.img-error-text { overflow-wrap: anywhere; }
.img-error .img-retry { padding: 4px 12px; border: 1px solid var(--border); border-radius: 6px; background: var(--bg); color: var(--accent-border); }
@media (pointer: coarse), (max-width: 640px) { .img-error .img-retry { min-height: 48px; min-width: 48px; } }
/* Reading settings dialog (v0.3.1). */
.reading-settings { width: 420px; max-width: calc(100vw - 24px); }
.setting-row { display: flex; align-items: center; gap: 12px; min-height: 40px; font-size: 13px; }
.setting-row > span:first-child { width: 64px; flex: none; color: var(--muted); }
.setting-row select { flex: 1; min-width: 0; min-height: 34px; padding: 4px 8px; border: 1px solid var(--border); border-radius: 6px; background: var(--input-bg); color: var(--fg); font: inherit; }
.setting-row input[type="range"] { flex: 1; min-width: 0; accent-color: var(--accent-border); }
.setting-value { width: 48px; flex: none; text-align: right; color: var(--muted); font-variant-numeric: tabular-nums; }
.reading-settings .modal-actions { margin-top: 14px; }
</style>
