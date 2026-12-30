// A4 PDF pagination for v0.4.0 P1-06.
//
// The exported PDF HTML and the in-app preview share the exact same page DOM:
// fixed A4 sheets with explicit header/footer chrome and content blocks
// distributed without cutting normal images, formulas or table rows.
import { ensureExportStyle, normalizePdfSettings, type ExportPdfSettings } from './export-doc'

export interface PaginatedPdf {
  pages: string[]
  pagesHtml: string
  pageCount: number
  settings: ExportPdfSettings
}

const VOID_TAGS = new Set([
  'area', 'base', 'br', 'col', 'embed', 'hr', 'img', 'input', 'link', 'meta', 'param', 'source', 'track', 'wbr',
])

/**
 * Split highlighted code HTML at newline boundaries while keeping open inline
 * tags balanced on every line, so a long code block can continue on the next
 * PDF page with its highlight colours intact.
 */
export function splitHtmlLines(html: string): string[] {
  const lines: string[] = []
  const stack: { name: string; open: string }[] = []
  let cur = ''
  let i = 0
  const closing = () => stack.slice().reverse().map((t) => `</${t.name}>`).join('')
  const opening = () => stack.map((t) => t.open).join('')
  while (i < html.length) {
    const ch = html[i]
    if (ch === '<') {
      const end = html.indexOf('>', i)
      if (end < 0) {
        cur += html.slice(i)
        break
      }
      const tagText = html.slice(i, end + 1)
      cur += tagText
      const closeMatch = /^<\s*\/\s*([a-zA-Z0-9:-]+)/.exec(tagText)
      if (closeMatch) {
        const name = closeMatch[1].toLowerCase()
        for (let k = stack.length - 1; k >= 0; k--) {
          if (stack[k].name === name) {
            stack.splice(k, 1)
            break
          }
        }
      } else if (!/^<\s*[!?]/.test(tagText)) {
        const openMatch = /^<\s*([a-zA-Z0-9:-]+)/.exec(tagText)
        if (openMatch) {
          const name = openMatch[1].toLowerCase()
          if (!/\/\s*>$/.test(tagText) && !VOID_TAGS.has(name)) stack.push({ name, open: tagText })
        }
      }
      i = end + 1
      continue
    }
    if (ch === '\n' || ch === '\r') {
      lines.push(cur + closing())
      cur = opening()
      i += ch === '\r' && html[i + 1] === '\n' ? 2 : 1
      continue
    }
    cur += ch
    i++
  }
  lines.push(cur + closing())
  return lines
}

function createPageElement(settings: ExportPdfSettings): HTMLElement {
  const page = document.createElement('section')
  page.className = 'pdf-page'
  const margin = `${settings.marginMm}mm`
  page.style.setProperty('--pdf-mt', margin)
  page.style.setProperty('--pdf-mr', margin)
  page.style.setProperty('--pdf-mb', margin)
  page.style.setProperty('--pdf-ml', margin)
  const header = document.createElement('div')
  header.className = 'pdf-header'
  const content = document.createElement('div')
  content.className = 'pdf-content preview export-content'
  const footer = document.createElement('div')
  footer.className = 'pdf-footer'
  const footerText = document.createElement('span')
  footerText.className = 'pdf-footer-text'
  const pageNumber = document.createElement('span')
  pageNumber.className = 'pdf-page-number'
  footer.append(footerText, pageNumber)
  page.append(header, content, footer)
  return page
}

function fillPageChrome(pages: HTMLElement[], settings: ExportPdfSettings): void {
  const headerText = settings.headerEnabled ? settings.headerText.trim() : ''
  const footerText = settings.footerEnabled ? settings.footerText.trim() : ''
  pages.forEach((page, index) => {
    const header = page.querySelector<HTMLElement>('.pdf-header')
    if (header) {
      header.textContent = headerText
      header.style.display = headerText ? '' : 'none'
    }
    const footer = page.querySelector<HTMLElement>('.pdf-footer')
    if (footer) {
      const text = footer.querySelector<HTMLElement>('.pdf-footer-text')
      if (text) {
        text.textContent = footerText
        text.style.display = footerText ? '' : 'none'
      }
      const num = footer.querySelector<HTMLElement>('.pdf-page-number')
      if (num) {
        num.textContent = settings.pageNumbers ? `第 ${index + 1} 页 / 共 ${pages.length} 页` : ''
        num.style.display = settings.pageNumbers ? '' : 'none'
      }
      footer.style.display = footerText || settings.pageNumbers ? '' : 'none'
    }
  })
}

async function waitForAssets(root: HTMLElement): Promise<void> {
  const fonts = (document as Document & { fonts?: FontFaceSet }).fonts
  if (fonts?.ready) {
    try {
      await fonts.ready
    } catch {
      /* keep going; formulas still render with fallback metrics */
    }
  }
  const images = Array.from(root.querySelectorAll('img'))
  await Promise.all(
    images.map(async (img) => {
      if (typeof img.decode === 'function') {
        try {
          await img.decode()
        } catch {
          /* the placeholder/failed image stays in flow */
        }
      }
    }),
  )
}

function scaleWideMath(root: HTMLElement, width: number): void {
  for (const katex of Array.from(root.querySelectorAll<HTMLElement>('.md-math-block .katex'))) {
    const w = katex.getBoundingClientRect().width
    if (w > width + 0.5) {
      const factor = Math.max(0.3, (width - 1) / w)
      katex.style.setProperty('zoom', String(factor))
    }
  }
  for (const katex of Array.from(root.querySelectorAll<HTMLElement>('.md-math-inline .katex'))) {
    const w = katex.getBoundingClientRect().width
    if (w > width + 0.5) {
      const factor = Math.max(0.3, (width - 1) / w)
      katex.style.setProperty('zoom', String(factor))
    }
  }
}

// A cut is either between Unicode code points or after an indivisible object.
// Keep both range endpoints anchored in the paragraph to preserve nested markup.
function paragraphCuts(root: HTMLElement) {
  const cuts: { node: Node; offset: number }[] = []
  function visit(node: Node, index: number) {
    if (node.nodeType === Node.TEXT_NODE) {
      const text = node.textContent || ''
      let offset = 0
      for (const char of text) {
        offset += char.length
        cuts.push({ node, offset })
      }
    } else if (node instanceof Element && (node.matches('img, svg, .md-math, table, pre, .table-scroll, br') || !node.childNodes.length)) {
      cuts.push({ node: node.parentNode!, offset: index + 1 })
    } else {
      node.childNodes.forEach(visit)
    }
  }
  root.childNodes.forEach(visit)
  return cuts
}

class PageBuilder {
  pages: HTMLElement[] = []
  current: HTMLElement | null = null
  content: HTMLElement | null = null

  constructor(
    private readonly host: HTMLElement,
    private readonly settings: ExportPdfSettings,
  ) {}

  newPage(): void {
    const page = createPageElement(this.settings)
    this.host.appendChild(page)
    this.pages.push(page)
    this.current = page
    this.content = page.querySelector('.pdf-content') as HTMLElement
  }

  ensurePage(): HTMLElement {
    if (!this.current || !this.content) this.newPage()
    return this.content as HTMLElement
  }

  get isEmpty(): boolean {
    return !this.content || this.content.childNodes.length === 0
  }

  fits(): boolean {
    const c = this.content
    if (!c) return true
    return c.scrollHeight <= c.clientHeight + 0.5
  }

  canPlace(node: Node): boolean {
    const c = this.ensurePage()
    c.appendChild(node)
    if (this.fits()) return true
    c.removeChild(node)
    return false
  }

  place(node: Node): void {
    if (node.nodeType === Node.TEXT_NODE && !(node.textContent || '').trim()) return
    this.ensurePage()
    if (this.canPlace(node)) return
    if (!this.isEmpty) {
      this.newPage()
      if (this.canPlace(node)) return
    }
    this.splitOversized(node)
  }

  shrinkElementToFit(el: HTMLElement): void {
    if (this.fits()) return
    for (const size of [11, 10, 9]) {
      el.style.fontSize = `${size}px`
      el.style.lineHeight = '1.3'
      if (this.fits()) return
    }
  }

  private splitOversized(node: Node): void {
    if (node.nodeType !== Node.ELEMENT_NODE) {
      this.content!.appendChild(node)
      return
    }
    const el = node as HTMLElement
    const tag = el.tagName.toLowerCase()
    if (tag === 'table') return this.splitTable(el as HTMLTableElement)
    if (tag === 'pre') return this.splitPre(el)
    if (tag === 'ul' || tag === 'ol') return this.splitList(el)
    if (['blockquote', 'div', 'section', 'article', 'details', 'figure', 'aside', 'header', 'footer'].includes(tag)) {
      return this.splitContainer(el)
    }
    if (tag === 'img' || el.classList.contains('md-math-block')) {
      this.content!.appendChild(el)
      this.shrinkElementToFit(el)
      return
    }
    if (['p', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'li', 'dt', 'dd'].includes(tag)) {
      return this.splitTextBlock(el)
    }
    if (el.children.length > 0) return this.splitContainer(el)
    this.content!.appendChild(el)
    this.shrinkElementToFit(el)
  }

  private cloneEmptyContainer(el: HTMLElement): HTMLElement {
    return el.cloneNode(false) as HTMLElement
  }

  private splitContainer(block: HTMLElement): void {
    const children = Array.from(block.childNodes)
    if (!children.length) {
      this.content!.appendChild(block)
      return
    }
    let wrapper = this.cloneEmptyContainer(block)
    this.content!.appendChild(wrapper)
    let idx = 0
    while (idx < children.length) {
      const clone = children[idx].cloneNode(true)
      wrapper.appendChild(clone)
      if (this.fits()) {
        idx++
        continue
      }
      wrapper.removeChild(clone)
      if (wrapper.childNodes.length === 0) {
        wrapper.appendChild(clone)
        if (clone instanceof HTMLElement) this.shrinkElementToFit(wrapper)
        idx++
        if (idx < children.length) {
          this.newPage()
          wrapper = this.cloneEmptyContainer(block)
          this.content!.appendChild(wrapper)
        }
        continue
      }
      this.newPage()
      wrapper = this.cloneEmptyContainer(block)
      this.content!.appendChild(wrapper)
    }
    // Avoid leaving an empty cloned wrapper on the last page.
    if (!wrapper.childNodes.length) wrapper.remove()
  }

  private splitTable(table: HTMLTableElement): void {
    const headerRows = Array.from(table.querySelectorAll<HTMLTableRowElement>(':scope > thead > tr'))
    const tbodyRows = Array.from(table.querySelectorAll<HTMLTableRowElement>(':scope > tbody > tr'))
    const directRows = Array.from(table.querySelectorAll<HTMLTableRowElement>(':scope > tr'))
    const rows = directRows.length ? directRows : tbodyRows
    if (!rows.length) {
      this.content!.appendChild(table)
      this.shrinkElementToFit(table)
      return
    }
    const makeFragment = (): { table: HTMLTableElement; tbody: HTMLElement } => {
      const clone = table.cloneNode(false) as HTMLTableElement
      if (idx === 0 && table.caption) clone.appendChild(table.caption.cloneNode(true))
      const colgroup = table.querySelector(':scope > colgroup')
      if (colgroup) clone.appendChild(colgroup.cloneNode(true))
      if (headerRows.length) {
        const thead = document.createElement('thead')
        for (const tr of headerRows) thead.appendChild(tr.cloneNode(true))
        clone.appendChild(thead)
      }
      const tbody = document.createElement('tbody')
      clone.appendChild(tbody)
      return { table: clone, tbody }
    }
    let idx = 0
    while (idx < rows.length) {
      const frag = makeFragment()
      this.content!.appendChild(frag.table)
      let placed = 0
      while (idx < rows.length) {
        const row = rows[idx].cloneNode(true) as HTMLTableRowElement
        frag.tbody.appendChild(row)
        // Reserve the footer together with the final row, including on retry.
        const footer = idx === rows.length - 1 ? table.tFoot?.cloneNode(true) : null
        if (footer) frag.table.appendChild(footer)
        if (this.fits()) {
          idx++
          placed++
          continue
        }
        frag.tbody.removeChild(row)
        if (placed && footer) frag.table.removeChild(footer)
        if (placed === 0) {
          // Keep rows intact. Final validation rejects a row that still overflows.
          frag.tbody.appendChild(row)
          this.shrinkElementToFit(frag.table)
          idx++
          placed++
        }
        break
      }
      if (placed === 0) {
        // Defensive progress guarantee: never loop without consuming a row.
        const row = rows[idx]?.cloneNode(true) as HTMLTableRowElement | undefined
        if (row) {
          frag.tbody.appendChild(row)
          idx++
        } else {
          frag.table.remove()
          break
        }
      }
      if (idx < rows.length) this.newPage()
    }
  }

  private splitPre(pre: HTMLElement): void {
    const code = pre.querySelector('code')
    const sourceHtml = code ? code.innerHTML : pre.innerHTML
    const lines = splitHtmlLines(sourceHtml)
    let idx = 0
    while (idx < lines.length) {
      const preFrag = pre.cloneNode(false) as HTMLElement
      const codeFrag = document.createElement('code')
      if (code) {
        for (const attr of Array.from(code.attributes)) codeFrag.setAttribute(attr.name, attr.value)
      }
      preFrag.appendChild(codeFrag)
      this.content!.appendChild(preFrag)
      let count = 0
      while (idx < lines.length) {
        const tpl = document.createElement('template')
        tpl.innerHTML = lines[idx]
        const nodes = Array.from(tpl.content.childNodes)
        const sep = codeFrag.childNodes.length ? document.createTextNode('\n') : null
        if (sep) codeFrag.appendChild(sep)
        const appended: Node[] = []
        for (const n of nodes) {
          codeFrag.appendChild(n)
          appended.push(n)
        }
        if (this.fits()) {
          idx++
          count++
          continue
        }
        for (const n of appended) codeFrag.removeChild(n)
        if (sep) codeFrag.removeChild(sep)
        if (count === 0) {
          if (sep) codeFrag.appendChild(sep)
          for (const n of nodes) codeFrag.appendChild(n)
          this.shrinkElementToFit(preFrag)
          idx++
          count++
        }
        break
      }
      if (idx < lines.length) this.newPage()
    }
  }

  private splitList(list: HTMLElement): void {
    const tag = list.tagName.toLowerCase()
    const items = Array.from(list.children).filter((c) => c.tagName.toLowerCase() === 'li') as HTMLElement[]
    if (!items.length) {
      this.content!.appendChild(list)
      this.shrinkElementToFit(list)
      return
    }
    const baseStart = tag === 'ol' ? parseInt(list.getAttribute('start') || '1', 10) || 1 : 1
    let consumed = 0
    let idx = 0
    while (idx < items.length) {
      const frag = list.cloneNode(false) as HTMLElement
      if (tag === 'ol') {
        const start = baseStart + consumed
        if (start !== 1) frag.setAttribute('start', String(start))
        else frag.removeAttribute('start')
      }
      this.content!.appendChild(frag)
      let placed = 0
      while (idx < items.length) {
        const li = items[idx].cloneNode(true) as HTMLElement
        frag.appendChild(li)
        if (this.fits()) {
          idx++
          consumed++
          placed++
          continue
        }
        frag.removeChild(li)
        if (placed === 0) {
          frag.remove()
          this.splitTextBlock(li, frag)
          idx++
          consumed++
          placed++
        }
        break
      }
      if (placed === 0) {
        const li = items[idx]?.cloneNode(true) as HTMLElement | undefined
        if (li) {
          frag.appendChild(li)
          idx++
          consumed++
        } else {
          frag.remove()
          break
        }
      }
      if (idx < items.length) this.newPage()
    }
  }

  private splitTextBlock(el: HTMLElement, list?: HTMLElement): void {
    const cuts = paragraphCuts(el)
    const slice = (start: number, end: number) => {
      const range = document.createRange()
      range.selectNodeContents(el)
      if (start) range.setStart(cuts[start - 1].node, cuts[start - 1].offset)
      if (end < cuts.length) range.setEnd(cuts[end - 1].node, cuts[end - 1].offset)
      const part = el.cloneNode(false) as HTMLElement
      part.appendChild(range.cloneContents())
      if (list) {
        const wrapper = list.cloneNode(false) as HTMLElement
        if (start > 0) part.style.listStyleType = 'none'
        wrapper.appendChild(part)
        return wrapper
      }
      return part
    }
    let start = 0
    while (start < cuts.length) {
      let lo = start + 1
      let hi = cuts.length
      let best = start
      while (lo <= hi) {
        const mid = Math.floor((lo + hi) / 2)
        const trial = slice(start, mid)
        this.content!.appendChild(trial)
        const fits = this.fits()
        trial.remove()
        if (fits) {
          best = mid
          lo = mid + 1
        } else {
          hi = mid - 1
        }
      }
      if (best === start) throw new Error('段落中的单个元素超过可打印区域，请调整图片或页边距')
      this.content!.appendChild(slice(start, best))
      start = best
      if (start < cuts.length) this.newPage()
    }
  }
}

export async function paginatePdf(
  bodyHtml: string,
  opts: { title: string; settings?: Partial<ExportPdfSettings> | null },
): Promise<PaginatedPdf> {
  if (typeof document === 'undefined') throw new Error('paginatePdf requires a browser DOM')
  ensureExportStyle()
  const settings = normalizePdfSettings(opts.settings, opts.title)
  const host = document.createElement('div')
  host.className = 'app export-app pdf-measure-host'
  host.setAttribute('aria-hidden', 'true')
  host.style.cssText =
    'position:absolute;left:-20000px;top:0;width:210mm;height:auto!important;min-height:0!important;visibility:hidden;pointer-events:none;'
  document.body.appendChild(host)
  try {
    const probe = createPageElement(settings)
    host.appendChild(probe)
    const probeContent = probe.querySelector('.pdf-content') as HTMLElement
    probeContent.innerHTML = bodyHtml
    await waitForAssets(probeContent)
    const contentWidth = probeContent.clientWidth
    scaleWideMath(probeContent, contentWidth)
    const nodes: Node[] = []
    for (const child of Array.from(probeContent.childNodes)) {
      if (child.nodeType === Node.TEXT_NODE && !(child.textContent || '').trim()) continue
      if (child instanceof HTMLElement && child.classList.contains('table-scroll')) {
        const table = child.querySelector(':scope > table')
        if (table) {
          nodes.push(table)
          continue
        }
      }
      nodes.push(child)
    }
    probe.remove()
    const builder = new PageBuilder(host, settings)
    builder.newPage()
    for (const node of nodes) builder.place(node)
    if (!builder.pages.length) builder.newPage()
    fillPageChrome(builder.pages, settings)
    await waitForAssets(host)
    for (const [index, page] of builder.pages.entries()) {
      const content = page.querySelector<HTMLElement>('.pdf-content')!
      if (content.scrollHeight > content.clientHeight + 1 || content.scrollWidth > content.clientWidth + 1) {
        throw new Error('第 ' + (index + 1) + ' 页内容超出可打印区域，请调整内容或页边距')
      }
    }
    const pages = builder.pages.map((page) => page.outerHTML)
    return { pages, pagesHtml: pages.join('\n'), pageCount: pages.length, settings }
  } finally {
    host.remove()
  }
}
