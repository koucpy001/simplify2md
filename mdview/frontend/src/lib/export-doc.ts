// Self-contained HTML / paginated PDF export helpers (v0.4.0 P1-05/P1-06).
// Pure string/policy helpers live here; DOM image inlining happens in App.vue
// through the existing LoadImageForSrc authorization path.
import DOMPurify from 'dompurify'

export type ExportKind = 'html' | 'pdf'

export interface ExportImageFailure {
  src: string
  kind: string
  reason: string
  count: number
}

export interface ExportPdfSettings {
  marginMm: number
  headerEnabled: boolean
  headerText: string
  footerEnabled: boolean
  footerText: string
  pageNumbers: boolean
}

export const PDF_MARGIN_OPTIONS = [10, 15, 20] as const

export function defaultPdfSettings(title: string): ExportPdfSettings {
  return normalizePdfSettings({ headerText: title || '' }, title)
}

export function normalizePdfSettings(
  input: Partial<ExportPdfSettings> | null | undefined,
  fallbackTitle = '',
): ExportPdfSettings {
  const raw = input || {}
  const num = typeof raw.marginMm === 'number' && Number.isFinite(raw.marginMm) ? raw.marginMm : 15
  let marginMm = PDF_MARGIN_OPTIONS[0] as number
  let best = Infinity
  for (const option of PDF_MARGIN_OPTIONS) {
    const diff = Math.abs(option - num)
    if (diff < best) {
      best = diff
      marginMm = option
    }
  }
  return {
    marginMm,
    headerEnabled: typeof raw.headerEnabled === 'boolean' ? raw.headerEnabled : true,
    headerText: typeof raw.headerText === 'string' ? raw.headerText : fallbackTitle || '',
    footerEnabled: typeof raw.footerEnabled === 'boolean' ? raw.footerEnabled : true,
    footerText: typeof raw.footerText === 'string' ? raw.footerText : '',
    pageNumbers: typeof raw.pageNumbers === 'boolean' ? raw.pageNumbers : true,
  }
}

export function exportDefaultName(displayName: string, kind: ExportKind): string {
  const raw = (displayName || '').replace(/[\\/]+$/, '')
  const base = raw.split(/[\\/]/).pop() || ''
  const stem = base.replace(/\.(md|markdown|txt)$/i, '').replace(/[\\/:*?"<>|\u0000-\u001f]/g, '_').trim()
  const safe = !stem || stem === '.' || stem === '..' ? 'document' : stem
  return `${safe}.${kind === 'html' ? 'html' : 'pdf'}`
}

export function exportTitleFromName(displayName: string): string {
  const raw = (displayName || '').replace(/[\\/]+$/, '')
  const base = raw.split(/[\\/]/).pop() || ''
  const stem = base.replace(/\.(md|markdown|txt)$/i, '').trim()
  return stem || '未命名文档'
}

export function classifyExportImageFailure(message: string): { kind: string; reason: string } {
  const raw = message || ''
  if (/image-missing|no such file|not found|enoent/i.test(raw)) return { kind: 'missing', reason: '文件缺失' }
  if (/image-permission|image-denied|image-tree-cancelled|permission|denied|securityexception|eacces/i.test(raw)) {
    return { kind: 'permission', reason: '无权限或授权已失效' }
  }
  if (/image-too-large/i.test(raw)) return { kind: 'too-large', reason: '图片过大' }
  if (/image-unsupported|unsupported format/i.test(raw)) return { kind: 'unsupported', reason: '不支持的图片格式' }
  if (/image-decode-failed|decode/i.test(raw)) return { kind: 'decode', reason: '图片无法解码' }
  if (/remote-image|remote/i.test(raw)) return { kind: 'remote', reason: '远程图片（离线导出不下载）' }
  if (/not-permitted|path not permitted/i.test(raw)) return { kind: 'permission', reason: '无权限读取' }
  return { kind: 'other', reason: '读取失败' }
}

export function describeExportError(message: string, kind: ExportKind): string {
  const raw = (message || '').trim()
  if (/export-busy/i.test(raw)) return '导出正在进行中，请稍候'
  if (/cancelled/i.test(raw)) return '已取消导出'
  if (/export-target-is-source/i.test(raw)) return '不能覆盖 Markdown 原文件，请另选目标文件名'
  if (/pdf-renderer-unavailable/i.test(raw)) return '无法导出 PDF：未找到 Microsoft Edge 浏览器'
  if (/export-permission|permission|denied|security/i.test(raw)) return '导出失败：没有写入权限或授权已失效'
  if (/export-render-failed|pdf-render/i.test(raw)) return `生成 PDF 失败${raw ? `（${raw}）` : ''}`
  if (/export-write-failed|disk full|no space|eacces/i.test(raw)) return `写入目标文件失败${raw ? `（${raw}）` : ''}`
  if (kind === 'pdf' && !raw) return '生成 PDF 失败'
  return raw ? `导出失败：${raw}` : '导出失败'
}

// ---- DOM sanitising / cleanup ------------------------------------------------

const EXPORT_FORBID_TAGS = [
  'script',
  'iframe',
  'frame',
  'frameset',
  'object',
  'embed',
  'applet',
  'form',
  'link',
  'base',
  'meta',
  'style',
  'noscript',
  'video',
  'audio',
  'source',
  'track',
]

const EXPORT_FORBID_ATTR = [
  'srcset',
  'imagesrcset',
  'ping',
  'action',
  'formaction',
  'srcdoc',
  'background',
  'poster',
  'autofocus',
]

export function sanitizeExportHtml(html: string): string {
  try {
    if (typeof DOMPurify.sanitize === 'function') {
      return DOMPurify.sanitize(html, {
        FORBID_TAGS: EXPORT_FORBID_TAGS,
        FORBID_ATTR: EXPORT_FORBID_ATTR,
        KEEP_CONTENT: false,
      })
    }
  } catch {
    /* no DOM: fall back to the conservative string strip below */
  }
  return html
    .replace(/\son[a-z]+\s*=\s*"(?:[^"]*)"/gi, '')
    .replace(/\son[a-z]+\s*=\s*'(?:[^']*)'/gi, '')
    .replace(/\son[a-z]+\s*=\s*[^\s>]+/gi, '')
    .replace(/<\/?(?:script|iframe|frame|frameset|object|embed|applet|form|link|base|meta|style|noscript|video|audio|source|track)\b[^>]*>/gi, '')
    .replace(/\s(?:srcset|imagesrcset|ping|action|formaction|srcdoc|background|poster)\s*=\s*"[^"]*"/gi, '')
}

function safeStyleAttr(style: string): string {
  return style
    .split(';')
    .filter((decl) => decl.trim() && !/url\s*\(|expression\s*\(|@import|behavior\s*:|-moz-binding/i.test(decl))
    .join(';')
}

export function cleanupExportRoot(root: HTMLElement): void {
  // Raw html_block wrappers only exist for preview scroll sync; flatten them.
  for (const wrap of Array.from(root.querySelectorAll<HTMLElement>('div[data-source-line]'))) {
    wrap.replaceWith(...Array.from(wrap.childNodes))
  }
  for (const el of Array.from(root.querySelectorAll(`*`))) {
    const tag = el.tagName.toLowerCase()
    if (EXPORT_FORBID_TAGS.includes(tag)) {
      el.remove()
      continue
    }
    for (const attr of Array.from(el.attributes)) {
      const name = attr.name.toLowerCase()
      if (name.startsWith('on') || EXPORT_FORBID_ATTR.includes(name)) {
        el.removeAttribute(attr.name)
        continue
      }
      if (name === 'style') {
        const cleaned = safeStyleAttr(attr.value)
        if (cleaned) el.setAttribute('style', cleaned)
        else el.removeAttribute('style')
      }
    }
    if (tag === 'a' || tag === 'area') {
      const href = (el.getAttribute('href') || '').trim()
      if (href && !href.startsWith('#') && !/^(https?:|mailto:)/i.test(href)) el.removeAttribute('href')
      if (/^https?:/i.test(href)) {
        el.setAttribute('rel', 'noopener noreferrer')
        el.setAttribute('target', '_blank')
      }
    }
    if (el instanceof SVGElement) {
      for (const attr of ['href', 'xlink:href']) {
        const v = el.getAttribute(attr)
        if (v && !v.trim().startsWith('#')) el.removeAttribute(attr)
      }
    }
    if (el.classList.contains('md-math')) {
      el.removeAttribute('role')
      el.removeAttribute('tabindex')
      el.removeAttribute('data-math-line')
      el.removeAttribute('data-math-display')
      el.removeAttribute('data-math-error')
    }
    el.removeAttribute('data-source-line')
  }
  root.querySelectorAll('svg image, image').forEach((n) => n.remove())
  root.querySelectorAll('use').forEach((n) => {
    for (const attr of ['href', 'xlink:href']) {
      const v = n.getAttribute(attr)
      if (v && !v.trim().startsWith('#')) n.removeAttribute(attr)
    }
  })
  root.querySelectorAll('.copy-btn').forEach((n) => n.remove())
  // Match the preview: wide tables sit in their own horizontal scroll box.
  for (const table of Array.from(root.querySelectorAll('table'))) {
    if (table.parentElement?.closest('.table-scroll')) continue
    const wrap = document.createElement('div')
    wrap.className = 'table-scroll'
    table.replaceWith(wrap)
    wrap.appendChild(table)
  }
}

export function escapeExportHtml(s: string): string {
  return s
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;')
}

export function replaceMissingImage(img: HTMLImageElement, reason: string): HTMLElement {
  const span = document.createElement('span')
  span.className = 'export-image-missing'
  span.setAttribute('role', 'img')
  const label = img.getAttribute('alt') || img.getAttribute('src') || '图片'
  span.textContent = `图片无法嵌入：${label}（${reason}）`
  const parent = img.parentElement
  if (parent) parent.replaceChild(span, img)
  return span
}

export function inlineImageElements(root: HTMLElement, src: string, dataUrl: string): void {
  for (const img of Array.from(root.querySelectorAll<HTMLImageElement>('img'))) {
    if ((img.getAttribute('src') || '') === src) {
      img.setAttribute('src', dataUrl)
    }
  }
}

// ---- CSS ---------------------------------------------------------------------

export const EXPORT_EXTRA_CSS = `
/* v0.4.0 P1-05/P1-06 self-contained export styles */
html, body.export-body { height: auto; min-height: 100%; margin: 0; padding: 0; }
body.export-body { background: #fff; color: #1c293f; }
.export-app { display: block; height: auto; min-height: 100vh; }
.export-app .export-content.preview { overflow: visible; padding: 28px 28px 40px; max-width: 900px; margin: 0 auto; height: auto; min-height: 0; }
.export-app .md-math { cursor: default; }
.export-app .md-math:focus { outline: none; }
.export-app .copy-btn, .export-app .img-retry { display: none !important; }
.export-app .table-scroll { overflow-x: auto; max-width: 100%; }
.export-app img { max-width: 100%; height: auto; }
.export-image-missing {
  display: block; margin: 10px 0; padding: 10px 12px; border: 1px dashed #b8c0cf;
  border-radius: 6px; background: #f5f7fc; color: #5a6982; font-size: 13px; overflow-wrap: anywhere;
}
.export-app.dark .export-image-missing { background: #1c263a; border-color: #334159; color: #b4c1d7; }
.export-app pre.hljs, .export-app pre code.hljs { background: transparent; }
.export-app pre code.hljs { display: block; overflow: visible; padding: 0; }
.export-app .hljs-comment, .export-app .hljs-quote { color: #6e7781; font-style: italic; }
.export-app .hljs-keyword, .export-app .hljs-selector-tag, .export-app .hljs-built_in, .export-app .hljs-name { color: #cf222e; }
.export-app .hljs-string, .export-app .hljs-attr, .export-app .hljs-char, .export-app .hljs-regexp, .export-app .hljs-addition { color: #0a3069; }
.export-app .hljs-number, .export-app .hljs-literal, .export-app .hljs-symbol, .export-app .hljs-bullet { color: #0550ae; }
.export-app .hljs-title, .export-app .hljs-section, .export-app .hljs-function { color: #8250df; }
.export-app .hljs-type, .export-app .hljs-class, .export-app .hljs-variable, .export-app .hljs-template-variable, .export-app .hljs-params { color: #953800; }
.export-app .hljs-tag { color: #116329; }
.export-app .hljs-meta { color: #8250df; }
.export-app .hljs-deletion { color: #82071e; }
.export-app.dark .hljs-comment, .export-app.dark .hljs-quote { color: #8b949e; }
.export-app.dark .hljs-keyword, .export-app.dark .hljs-selector-tag, .export-app.dark .hljs-built_in { color: #ff7b72; }
.export-app.dark .hljs-string, .export-app.dark .hljs-attr, .export-app.dark .hljs-char, .export-app.dark .hljs-regexp { color: #a5d6ff; }
.export-app.dark .hljs-number, .export-app.dark .hljs-literal, .export-app.dark .hljs-symbol, .export-app.dark .hljs-bullet { color: #79c0ff; }
.export-app.dark .hljs-title, .export-app.dark .hljs-section, .export-app.dark .hljs-function, .export-app.dark .hljs-meta { color: #d2a8ff; }
.export-app.dark .hljs-type, .export-app.dark .hljs-class, .export-app.dark .hljs-variable, .export-app.dark .hljs-template-variable { color: #ffa657; }
.export-app.dark .hljs-tag, .export-app.dark .hljs-name { color: #7ee787; }
/* A4 paged document shared by the live preview and the exported PDF. */
.pdf-page {
  position: relative; width: 210mm; height: 296.8mm; box-sizing: border-box;
  padding: var(--pdf-mt, 15mm) var(--pdf-mr, 15mm) var(--pdf-mb, 15mm) var(--pdf-ml, 15mm);
  background: #fff; color: #1c293f; overflow: hidden;
  break-after: page; page-break-after: always;
  -webkit-print-color-adjust: exact; print-color-adjust: exact;
}
.pdf-page:last-child { break-after: auto; page-break-after: auto; }
.pdf-page .pdf-content.preview {
  /* The measuring host lives outside .app. Use the same font inside the dialog and on paper. */
  font-family: "Segoe UI", "Microsoft YaHei UI", "PingFang SC", sans-serif;
  width: 100%; height: 100% !important; padding: 0 !important; margin: 0 !important;
  max-width: none !important; min-height: 0 !important; overflow: hidden !important;
  display: flow-root; font-size: 14px !important; line-height: 1.7 !important;
}
.pdf-page .pdf-header {
  position: absolute; left: var(--pdf-ml, 15mm); right: var(--pdf-mr, 15mm);
  top: max(3mm, calc(var(--pdf-mt, 15mm) * 0.22));
  font-size: 8pt; line-height: 1.2; color: #5a6982;
  white-space: nowrap; overflow: hidden; text-overflow: ellipsis;
  border-bottom: 0.3pt solid #d5dbe6; padding-bottom: 1mm;
  font-family: "Segoe UI", "Microsoft YaHei UI", "PingFang SC", sans-serif;
}
.pdf-page .pdf-footer {
  position: absolute; left: var(--pdf-ml, 15mm); right: var(--pdf-mr, 15mm);
  bottom: max(3mm, calc(var(--pdf-mb, 15mm) * 0.22));
  display: flex; justify-content: space-between; gap: 4mm;
  font-size: 8pt; line-height: 1.2; color: #5a6982;
  border-top: 0.3pt solid #d5dbe6; padding-top: 1mm;
  font-family: "Segoe UI", "Microsoft YaHei UI", "PingFang SC", sans-serif;
}
.pdf-page .pdf-footer-text { flex: 1; min-width: 0; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.pdf-page .pdf-page-number { flex: none; white-space: nowrap; }
.pdf-page .pdf-content h1 { font-size: 22px; line-height: 1.4; margin: 0 0 10px; }
.pdf-page .pdf-content h2 { font-size: 18px; line-height: 1.4; margin: 14px 0 6px; }
.pdf-page .pdf-content h3 { font-size: 16px; line-height: 1.4; margin: 12px 0 5px; }
.pdf-page .pdf-content h4, .pdf-page .pdf-content h5, .pdf-page .pdf-content h6 { font-size: 14px; margin: 10px 0 4px; }
.pdf-page .pdf-content p { margin: 0 0 8px; overflow-wrap: anywhere; }
.pdf-page .pdf-content ul, .pdf-page .pdf-content ol { margin: 6px 0 8px; padding-left: 22px; }
.pdf-page .pdf-content blockquote { margin: 8px 0; padding: 8px 12px; font-size: 13px; }
.pdf-page .pdf-content pre {
  margin: 8px 0; padding: 9px 10px; font-size: 11.5px; line-height: 1.5;
  white-space: pre-wrap; overflow: visible; border-radius: 4px;
}
.pdf-page .pdf-content pre code { white-space: pre-wrap; word-break: break-word; font-size: inherit; }
.pdf-page .pdf-content img {
  max-width: 100%; height: auto;
  max-height: calc(296.8mm - var(--pdf-mt, 15mm) - var(--pdf-mb, 15mm) - 8mm);
}
.pdf-page .pdf-content .table-scroll { overflow: visible; margin: 8px 0; }
.pdf-page .pdf-content table {
  width: 100% !important; max-width: 100% !important; table-layout: fixed;
  font-size: 10px; margin: 0;
}
.pdf-page .pdf-content col { width: auto !important; }
.pdf-page .pdf-content th, .pdf-page .pdf-content td {
  padding: 4px 5px; vertical-align: top; overflow-wrap: anywhere; word-break: break-word;
  white-space: normal;
}
.pdf-page .pdf-content .md-math-block { margin: 8px 0; overflow: visible; max-width: 100%; }
.pdf-page .pdf-content .md-math-block .katex-display { overflow: visible; margin: 0; padding: 0; }
.pdf-page .pdf-content .md-math-inline { overflow: visible; vertical-align: middle; }
.pdf-page .pdf-content .md-frontmatter { margin: 0 0 10px; }
.pdf-page .pdf-content .md-mermaid { white-space: pre-wrap; overflow-wrap: anywhere; }
.pdf-preview-sheet .pdf-page { box-shadow: 0 2px 12px rgba(16, 36, 76, 0.22); }
`

export const PDF_DOCUMENT_CSS = `
@page { size: A4; margin: 0; }
html, body.export-body { width: 210mm; height: auto; margin: 0; padding: 0; background: #fff; }
body.pdf-body { background: #fff; color: #1c293f; }
body.pdf-body .export-app { min-height: 0; }
.pdf-document { margin: 0; padding: 0; }
`

const EXPORT_CSP =
  "default-src 'none'; script-src 'none'; style-src 'unsafe-inline'; img-src data:; font-src data:; " +
  "media-src 'none'; connect-src 'none'; object-src 'none'; frame-src 'none'; base-uri 'none'; form-action 'none'"

function htmlDocument(title: string, body: string, css: string): string {
  return (
    `<!DOCTYPE html>\n<html lang="zh-CN">\n<head>\n` +
    `<meta charset="utf-8">\n` +
    `<meta name="viewport" content="width=device-width, initial-scale=1">\n` +
    `<meta http-equiv="Content-Security-Policy" content="${EXPORT_CSP}">\n` +
    `<meta name="generator" content="simplify2md">\n` +
    `<title>${escapeExportHtml(title)}</title>\n` +
    `<style>\n${css}\n</style>\n` +
    `</head>\n<body class="export-body">\n${body}\n</body>\n</html>\n`
  )
}

export function buildStandaloneHtml(opts: {
  title: string
  bodyHtml: string
  baseCss: string
  extraCss?: string
  dark?: boolean
}): string {
  const css = `${opts.baseCss || ''}\n${opts.extraCss || EXPORT_EXTRA_CSS}`
  const appClass = `app export-app${opts.dark ? ' dark' : ''}`
  const body =
    `<div class="${appClass}">` +
    `<main class="preview export-content">${opts.bodyHtml}</main>` +
    `</div>`
  return htmlDocument(opts.title, body, css)
}

export function wrapPdfDocument(opts: {
  title: string
  pagesHtml: string
  baseCss: string
}): string {
  const css = `${opts.baseCss || ''}\n${EXPORT_EXTRA_CSS}\n${PDF_DOCUMENT_CSS}`
  const body =
    `<div class="app export-app">` +
    `<div class="pdf-document">${opts.pagesHtml}</div>` +
    `</div>`
  return htmlDocument(opts.title, body, css).replace(
    '<body class="export-body">',
    '<body class="export-body pdf-body">',
  )
}

export function ensureExportStyle(): void {
  if (typeof document === 'undefined') return
  if (document.getElementById('md-export-style')) return
  const style = document.createElement('style')
  style.id = 'md-export-style'
  style.textContent = EXPORT_EXTRA_CSS
  document.head.appendChild(style)
}

function trimFontFallbacks(css: string): string {
  return css
    .replace(/,\s*url\([^)]*\.woff\)\s*format\(["']?woff["']?\)/gi, '')
    .replace(/,\s*url\([^)]*\.ttf\)\s*format\(["']?truetype["']?\)/gi, '')
}

async function fetchAsDataUrl(url: string): Promise<string> {
  const res = await fetch(url)
  if (!res.ok) throw new Error(`font fetch ${res.status}: ${url}`)
  const buf = await res.arrayBuffer()
  const bytes = new Uint8Array(buf)
  let bin = ''
  const chunk = 0x8000
  for (let i = 0; i < bytes.length; i += chunk) {
    bin += String.fromCharCode(...bytes.subarray(i, i + chunk))
  }
  const mime = /\.woff2(\?|$)/i.test(url) ? 'font/woff2' : /\.ttf(\?|$)/i.test(url) ? 'font/ttf' : 'font/woff'
  return `data:${mime};base64,${btoa(bin)}`
}

/**
 * Serialize every stylesheet in the running app (excluding our injected export
 * style) and inline url(...) assets as data URLs. KaTeX's woff2 fonts are the
 * only assets expected; the output is fully offline.
 */
export async function collectBaseCss(): Promise<string> {
  if (typeof document === 'undefined') return ''
  let css = ''
  for (const sheet of Array.from(document.styleSheets)) {
    const owner = sheet.ownerNode as HTMLElement | null
    // Only app stylesheets live in <head>; document raw <style> blocks inserted
    // into the preview body must never leak into the export CSS.
    if (!owner || owner.closest?.('head') !== document.head) continue
    if (owner.id === 'md-export-style' || owner.closest?.('#md-export-style')) continue
    try {
      for (const rule of Array.from(sheet.cssRules)) css += rule.cssText + '\n'
    } catch {
      /* ignore unreadable cross-origin sheet (none expected in this app) */
    }
  }
  css = trimFontFallbacks(css)
  const urls = new Set<string>()
  for (const m of css.matchAll(/url\((['"]?)([^'")]+)\1\)/gi)) {
    const raw = m[2].trim()
    if (raw && !raw.startsWith('data:') && !raw.startsWith('#')) urls.add(raw)
  }
  const inlined = new Map<string, string>()
  for (const raw of urls) {
    try {
      const abs = new URL(raw, document.baseURI).href
      inlined.set(raw, await fetchAsDataUrl(abs))
    } catch {
      /* leave unresolved; export tests assert no external resources remain */
    }
  }
  for (const [raw, dataUrl] of inlined) {
    css = css.split(raw).join(dataUrl)
  }
  return css
}
