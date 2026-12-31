// Run after npm run build (desktop or --mode android). Vite dev does not
// reproduce production font inlining or the packaged CSS asset paths.
import assert from 'node:assert/strict'
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, before, test } from 'node:test'
import { pathToFileURL } from 'node:url'
import { chromium } from 'playwright-core'
import { preview } from 'vite'
import { unzipSync, strFromU8 } from 'fflate'

let server, browser
before(async () => {
  server = await preview({ preview: { host: '127.0.0.1', port: 0 } })
  browser = await chromium.launch({ channel: process.platform === 'win32' ? 'msedge' : undefined })
})
after(async () => {
  await browser?.close()
  server?.httpServer.close()
})

async function openPaper(t, content, images) {
  const page = await browser.newPage({ viewport: { width: 360, height: 800 } })
  t.after(() => page.close())
  page.setDefaultTimeout(5000)
  // Only serve the fixture's listed images. The Go suite checks filesystem decoding.
  const doc = { sha256: 'initial', path: 'paper.md', name: 'paper.md', content, encoding: 'utf-8', newline: content.includes('\r\n') ? 'crlf' : 'lf' }
  const captured = { html: '', pdfHtml: '', zip: '' }
  await page.exposeFunction('hostCall', (method, ...args) => {
    if (method === 'LoadImageForSrc') return images.get(decodeURIComponent(args[0]))
    if (method === 'OpenFile') return { ...doc, name: 'note.md', path: 'note.md', content:'# 第二份文档' }
    if (method === 'GetFileState') return { exists: true, sha256: doc.sha256, size: doc.content.length }
    if (method === 'SaveFile') {
      doc.content = args[1]
      doc.sha256 = 'hash:' + doc.content
      return doc.sha256
    }
    if (method === 'SaveZipExport') {
      captured.zip = args[1]
      return 'exports/' + args[0]
    }
    if (method === 'SaveHtmlExport') {
      captured.html = args[1]
      return 'exports/' + args[0]
    }
    if (method === 'SavePdfExport') {
      captured.pdfHtml = args[1]
      return 'exports/' + args[0]
    }
    return ({ GetStartupFile: doc.path, ReadFileAt: doc, GetRecents: [], ListDrafts: [] })[method] ?? null
  })
  await page.addInitScript(() => {
    window.runtime = { EventsOnMultiple() {} }
    window.go = { main: { App: new Proxy({}, { get: (_, m) => (...args) => window.hostCall(m, ...args) }) } }
    window.__bridge = { async __bridgeCall(id, method, args) {
      const value = await window.hostCall(method, ...JSON.parse(args))
      window.__bridgeResolve(id, JSON.stringify(value))
    } }
  })
  await page.goto(server.resolvedUrls.local[0])
  await page.locator('.preview .katex').first().waitFor()
  return { page, doc, captured }
}

async function checkContent(page, count, formulas, blocks) {
  const imgs = page.locator('.preview img')
  assert.equal(await imgs.count(), count)
  for (let i = 0; i < count; i++) {
    await imgs.nth(i).evaluate(img => img.scrollIntoView({ block: 'center' }))
    await page.waitForFunction(i => {
      const img = document.querySelectorAll('.preview img')[i]
      return !img.dataset.lazy && img.complete && img.naturalWidth > 1
    }, i)
  }
  assert.equal(await page.locator('.katex-error').count(), 0)
  assert.equal(await page.locator('.katex .katex-html').count(), formulas)
  assert.equal(await page.locator('.katex-display').count(), blocks)
  const failed = await page.evaluate(async () => {
    const faces = [...document.fonts].filter(f => f.family.startsWith('KaTeX_'))
    await Promise.allSettled(faces.map(f => f.load()))
    return faces.filter(f => f.status !== 'loaded').map(f => f.family)
  })
  assert.deepEqual(failed, [])
  assert.ok(await page.evaluate(() => [...document.fonts].some(f => f.family === 'KaTeX_Size3' && f.status === 'loaded')))
}

test('packaged export retries an unavailable module and still opens PDF', async t => {
  const { page, captured } = await openPaper(t, '# Retry\n\n$x$', new Map())
  const start = async name => {
    await page.getByRole('button', { name: '更多', exact: true }).click()
    await page.getByRole('button', { name, exact: true }).click()
  }
  await page.route('**/export-tools-*.js', route => route.abort(), { times: 1 })
  await start('导出 HTML')
  await page.locator('.status').filter({ hasText: '加载失败' }).waitFor()
  await start('导出 HTML')
  await page.locator('.status').filter({ hasText: '已导出' }).waitFor()
  assert.match(captured.html, /Retry/)
  await start('导出 PDF')
  await page.locator('.pdf-dialog').waitFor()
  assert.equal(await page.locator('.pdf-dialog').evaluate(el => getComputedStyle(el).display), 'flex')
  await page.locator('.pdf-preview-sheet').first().waitFor()
  await page.locator('.pdf-dialog').getByRole('button', { name: '取消' }).click()
  await page.locator('.pdf-dialog').waitFor({ state: 'hidden' })
  assert.equal(await page.locator('.app').evaluate(el => el.offsetHeight), page.viewportSize().height)
})

test('packaged ZIP retains UTF-8 BOM and CRLF bytes', async t => {
  const content = '\uFEFF# 中文标题\r\n\r\n$x + y$\r\n'
  const { page, captured } = await openPaper(t, content, new Map())
  await page.getByRole('button', { name: '更多', exact: true }).click()
  await page.getByRole('button', { name: '打包 ZIP', exact: true }).click()
  const files = unzipSync(Buffer.from(await waitCaptured(() => captured.zip), 'base64'))
  assert.deepEqual(Buffer.from(files['paper.md']), Buffer.from(content))
})

test('packaged KaTeX fonts, lazy images and save/reopen', async t => {
  const content = [
    '\uFEFF# 图文', '积分 $\\int_0^1 x^2 dx$',
    '$$\n\\bigg[\\begin{matrix}1&2\\\\3&4\\end{matrix}\\bigg]\n$$',
    '![图一](<images/图 1.png>)', '段落\n\n'.repeat(50), '![图二](images/b.svg)',
  ].join('\n\n')
  const images = new Map([
    ['images/图 1.png', { mime: 'image/png', b64: readFileSync('src/assets/images/logo-universal.png', 'base64') }],
    ['images/b.svg', { mime: 'image/svg+xml', b64: Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="32" height="16"><circle r="8"/></svg>').toString('base64') }],
  ])
  const { page, doc } = await openPaper(t, content, images)
  assert.deepEqual(await page.locator('.preview h1').allTextContents(), ['图文'])
  await checkContent(page, 2, 2, 1)
  await page.locator('.preview img').last().click()
  await page.locator('.img-lightbox-img').waitFor()
  await page.keyboard.press('Escape')
  await page.getByRole('button', { name: '编辑', exact: true }).click()
  await page.locator('.cm-content').focus()
  await page.keyboard.press('Control+End')
  await page.keyboard.insertText('\n\n复测')
  await page.keyboard.press('Control+s')
  await page.locator('.dirty-dot').waitFor({ state: 'hidden' })
  assert.equal(doc.content, content + '\n\n复测')
  await page.getByRole('button', { name: '预览', exact: true }).click()
  await page.reload()
  await page.locator('.preview').filter({ hasText: '复测' }).waitFor()
  await checkContent(page, 2, 2, 1)
})

const paper = '../../hybrid_auto/Frequency_Modulation_Nonlinearity_Correction_for_FMCW_SAL_Based_on_WVD_With_Gradient_Rotation_Enhancement.md'
test('hybrid_auto paper renders all figures and formulas', { skip: !existsSync(paper) }, async t => {
  const images = new Map()
  for (let i = 1; i <= 13; i++) {
    const src = 'images/figure-' + i + '.jpg'
    images.set(src, { mime: 'image/jpeg', b64: readFileSync('../../hybrid_auto/' + src, 'base64') })
  }
  const { page } = await openPaper(t, readFileSync(paper, 'utf8'), images)
  await checkContent(page, 13, 62, 16)
})

test('workspace P1 hybrid_auto warm switch preserves the paper and its reading position', { skip: !existsSync(paper) }, async t => {
  const images = new Map()
  for (let i=1;i<=13;i++) {
    const src = 'images/figure-' + i + '.jpg'
    images.set(src,{mime:'image/jpeg',b64:readFileSync('../../hybrid_auto/'+src,'base64')})
  }
  const {page} = await openPaper(t, readFileSync(paper, 'utf8'), images)
  await page.setViewportSize({width:1280,height:800})
  const tap = name => page.getByRole('button',{name,exact:true}).click()
  await tap('更多')
  await tap('文档工作区')
  await tap('收起工作区')
  await page.locator('.preview').evaluate(p=>{p.scrollTop=1500})
  await page.waitForTimeout(300)
  await tap('打开')
  await page.locator('.preview h1').filter({hasText:'第二份文档'}).waitFor()
  const times=await page.evaluate(async()=>{
    const results=[]
    const [paper, note]=document.querySelectorAll('.doc-tab button:first-child')
    for(let i=0;i<23;i++){
      const start=performance.now()
      paper.click()
      await new Promise(requestAnimationFrame)
      if(document.querySelectorAll('.preview .katex').length!==62) throw Error('missing math')
      if(i>=3) results.push(performance.now()-start)
      if(i===22)break
      note.click()
      await new Promise(requestAnimationFrame)
    }
    return results.sort((a,b)=>a-b)
  })
  console.log('paper switch median / p95',times[9],times[18])
  assert.ok(await page.locator('.preview').evaluate(p=>p.scrollTop>1000))
  await checkContent(page,13,62,16)
})

async function waitCaptured(getter, timeout = 10000) {
  const start = Date.now()
  while (!getter()) {
    if (Date.now() - start > timeout) throw new Error('timed out waiting for export capture')
    await new Promise(r => setTimeout(r, 30))
  }
  return getter()
}

test('packaged offline export HTML/PDF are self-contained and work without network', async t => {
  const logo = readFileSync('src/assets/images/logo-universal.png', 'base64')
  const content = [
    '# 导出样例', '',
    '中文正文 **加粗**', '',
    '![图](images/logo.png)', '',
    '$$E = mc^2$$', '',
    '```js', 'const answer = 42', '```', '',
    '| 列一 | 列二 |', '| --- | --- |', '| 值 | 中文 |',
  ].join('\n')
  const images = new Map([['images/logo.png', { mime: 'image/png', b64: logo }]])
  const { page, captured } = await openPaper(t, content, images)
  await page.setViewportSize({ width: 1280, height: 800 })

  await page.getByRole('button', { name: '更多', exact: true }).click()
  await page.getByRole('button', { name: '导出 HTML', exact: true }).click()
  const html = await waitCaptured(() => captured.html)
  assert.ok(html.includes('data:image/png;base64,' + logo))
  assert.ok(html.includes('data:font/woff2;base64,'))
  assert.ok(!/<script\b/i.test(html) && !html.includes('/assets/'))

  const dir = mkdtempSync(join(tmpdir(), 'mdview-built-export-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const file = join(dir, 'export.html')
  writeFileSync(file, html, 'utf8')
  const ctx = await browser.newContext({ offline: true, viewport: { width: 1280, height: 800 } })
  t.after(() => ctx.close())
  const off = await ctx.newPage()
  const external = []
  off.on('request', r => { if (/^https?:/i.test(r.url())) external.push(r.url()) })
  await off.goto(pathToFileURL(file).href)
  await off.locator('.preview').waitFor()
  const info = await off.evaluate(async () => {
    await document.fonts.ready
    const imgs = [...document.querySelectorAll('.preview img')]
    await Promise.all(imgs.map(i => i.decode().catch(() => {})))
    return {
      images: imgs.length,
      imagesOk: imgs.every(i => i.complete && i.naturalWidth > 0),
      katex: document.querySelectorAll('.katex').length,
      katexErrors: document.querySelectorAll('.katex-error').length,
      hljs: document.querySelectorAll('.hljs-keyword').length,
      tables: document.querySelectorAll('.preview table').length,
      fonts: [...document.fonts].filter(f => f.family.startsWith('KaTeX_') && f.status === 'loaded').length,
      text: document.querySelector('.preview')?.textContent || '',
    }
  })
  assert.equal(info.images, 1)
  assert.equal(info.imagesOk, true)
  assert.equal(info.katex, 1)
  assert.equal(info.katexErrors, 0)
  assert.ok(info.hljs >= 1)
  assert.equal(info.tables, 1)
  assert.ok(info.fonts >= 1)
  assert.ok(info.text.includes('中文正文'))
  assert.deepEqual(external, [])

  await page.getByRole('button', { name: '更多', exact: true }).click()
  await page.getByRole('button', { name: '导出 PDF', exact: true }).click()
  await page.locator('.pdf-dialog').waitFor()
  await page.waitForFunction(() => /^共 \d+ 页 · A4$/.test(document.querySelector('.pdf-page-count')?.textContent || ''), null, { timeout: 15000 })
  await page.waitForFunction(() => !document.querySelector('.pdf-dialog .pdf-btn.primary')?.disabled, null, { timeout: 15000 })
  await page.locator('.pdf-dialog .pdf-btn.primary').click()
  const pdfHtml = await waitCaptured(() => captured.pdfHtml)
  assert.ok(pdfHtml.includes('@page { size: A4; margin: 0; }'))
  assert.ok(pdfHtml.includes('第 1 页 / 共 '))
  assert.ok(pdfHtml.includes('中文正文'))
  assert.ok(pdfHtml.includes('data:image/png;base64,' + logo))
  assert.ok(pdfHtml.includes('data:font/woff2;base64,'))
  assert.ok(!/<script\b/i.test(pdfHtml) && !pdfHtml.includes('/assets/'))
})

test('hybrid_auto paper offline HTML/PDF export keeps 13 images, 62 formulas, Chinese and fonts', { skip: !existsSync(paper) }, async t => {
  const images = new Map()
  for (let i = 1; i <= 13; i++) {
    const src = 'images/figure-' + i + '.jpg'
    images.set(src, { mime: 'image/jpeg', b64: readFileSync('../../hybrid_auto/' + src, 'base64') })
  }
  const content = readFileSync(paper, 'utf8') + '\n\n## 中文标注\n\n中文显示与公式字体验证：频率调制非线性校正。\n'
  const { page, captured } = await openPaper(t, content, images)
  await page.setViewportSize({ width: 1280, height: 800 })

  await page.getByRole('button', { name: '更多', exact: true }).click()
  await page.getByRole('button', { name: '导出 HTML', exact: true }).click()
  const html = await waitCaptured(() => captured.html, 20000)
  assert.equal((html.match(/data:image\/jpeg;base64,/g) || []).length, 13)
  assert.ok(!html.includes('katex-error'))
  assert.ok(html.includes('data:font/woff2;base64,'))
  assert.ok(html.includes('中文显示与公式字体验证'))
  assert.ok(!/<script\b/i.test(html) && !/<img[^>]+src="(?!data:)/i.test(html))

  const dir = mkdtempSync(join(tmpdir(), 'mdview-paper-export-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const file = join(dir, 'paper.html')
  writeFileSync(file, html, 'utf8')
  const ctx = await browser.newContext({ offline: true, viewport: { width: 1280, height: 800 } })
  t.after(() => ctx.close())
  const off = await ctx.newPage()
  const external = []
  off.on('request', r => { if (/^https?:/i.test(r.url())) external.push(r.url()) })
  await off.goto(pathToFileURL(file).href)
  await off.locator('.preview').waitFor()
  const info = await off.evaluate(async () => {
    await document.fonts.ready
    const imgs = [...document.querySelectorAll('.preview img')]
    await Promise.all(imgs.map(i => i.decode().catch(() => {})))
    return {
      imgs: imgs.length,
      imgsOk: imgs.every(i => i.complete && i.naturalWidth > 0),
      formulas: document.querySelectorAll('.katex .katex-html').length,
      errors: document.querySelectorAll('.katex-error').length,
      tables: document.querySelectorAll('.preview table').length,
      fonts: [...document.fonts].filter(f => f.family.startsWith('KaTeX_') && f.status === 'loaded').length,
      text: document.querySelector('.preview')?.textContent || '',
    }
  })
  assert.equal(info.imgs, 13)
  assert.equal(info.imgsOk, true)
  assert.equal(info.formulas, 62)
  assert.equal(info.errors, 0)
  assert.ok(info.tables >= 2)
  assert.ok(info.fonts >= 1)
  assert.ok(info.text.includes('频率调制非线性校正'))
  assert.deepEqual(external, [])

  await page.getByRole('button', { name: '更多', exact: true }).click()
  await page.getByRole('button', { name: '导出 PDF', exact: true }).click()
  await page.locator('.pdf-dialog').waitFor()
  await page.waitForFunction(() => /^共 \d+ 页 · A4$/.test(document.querySelector('.pdf-page-count')?.textContent || ''), null, { timeout: 30000 })
  const preview = await page.evaluate(() => ({
    pages: document.querySelectorAll('.pdf-preview-sheet').length,
    font: getComputedStyle(document.querySelector('.pdf-preview-sheet .pdf-content')).fontFamily,
    fits: [...document.querySelectorAll('.pdf-preview-sheet .pdf-content')].every(el => el.scrollHeight <= el.clientHeight + 1),
  }))
  assert.ok(preview.pages >= 3 && preview.fits)
  assert.match(preview.font, /^"?Segoe UI/)
  await page.waitForFunction(() => !document.querySelector('.pdf-dialog .pdf-btn.primary')?.disabled, null, { timeout: 30000 })
  await page.locator('.pdf-dialog .pdf-btn.primary').click()
  const pdfHtml = await waitCaptured(() => captured.pdfHtml, 20000)
  assert.ok(pdfHtml.includes('@page { size: A4; margin: 0; }'))
  assert.equal((pdfHtml.match(/class="pdf-page"/g) || []).length, preview.pages)
  assert.ok(!pdfHtml.includes('katex-error'))
  assert.ok(pdfHtml.includes('中文显示与公式字体验证'))
  assert.ok(pdfHtml.includes('data:font/woff2;base64,'))
  assert.ok(!/<script\b/i.test(pdfHtml) && !/<img[^>]+src="(?!data:)/i.test(pdfHtml))

  const pdfPage = await browser.newPage()
  t.after(() => pdfPage.close())
  await pdfPage.setContent(pdfHtml, { waitUntil: 'load' })
  const pdfDom = await pdfPage.evaluate(async () => {
    await document.fonts.ready
    const imgs = [...document.querySelectorAll('.pdf-page img')]
    await Promise.all(imgs.map(i => i.decode().catch(() => {})))
    return {
      formulas: document.querySelectorAll('.pdf-page .katex .katex-html').length,
      images: imgs.length,
      imagesOk: imgs.every(i => i.complete && i.naturalWidth > 0),
    }
  })
  assert.equal(pdfDom.formulas, 62)
  assert.equal(pdfDom.images, 13)
  assert.equal(pdfDom.imagesOk, true)
  const pdf = await pdfPage.pdf({ preferCSSPageSize: true, printBackground: true })
  assert.equal(pdf.subarray(0, 5).toString(), '%PDF-')
  assert.ok(pdf.length > 10000)
})

test('PDF preserves multiple large images, mixed paragraphs and Unicode across sheets', async t => {
  const canvasPage = await browser.newPage()
  const b64 = await canvasPage.evaluate(() => {
    const c = document.createElement('canvas')
    c.width = c.height = 600
    const ctx = c.getContext('2d')
    ctx.fillStyle = '#245674'
    ctx.fillRect(0, 0, 600, 600)
    return c.toDataURL().split(',')[1]
  })
  await canvasPage.close()
  const run = '中文段落🧪'.repeat(1000)
  const content = [
    '![a](a.png)![b](a.png) PAIR_END',
    '![c](a.png)' + run + '$x^2$' + run + '![d](a.png) MIX_END',
    'A'.repeat(1600) + ' URL_END',
  ].join('\n\n')
  const { page, captured } = await openPaper(t, content, new Map([['a.png', { mime: 'image/png', b64 }]]))
  await page.setViewportSize({ width: 1280, height: 800 })
  for (const kind of ['HTML', 'PDF']) {
    await page.getByRole('button', { name: '更多', exact: true }).click()
    await page.getByRole('button', { name: '导出 ' + kind, exact: true }).click()
    if (kind === 'HTML') await waitCaptured(() => captured.html)
  }
  const save = page.locator('.pdf-dialog .pdf-btn.primary')
  await page.waitForFunction(() => document.querySelector('.pdf-export-error') || document.querySelector('.pdf-dialog .pdf-btn.primary:enabled'))
  assert.equal(await page.locator('.pdf-export-error').count(), 0)
  await save.click()
  const pdfHtml = await waitCaptured(() => captured.pdfHtml)
  const check = await browser.newPage({ offline: true })
  t.after(() => check.close())
  for (const html of [captured.html, pdfHtml]) {
    await check.setContent(html)
    await check.evaluate(async () => {
      await Promise.all([...document.images].map(img => img.decode()))
      await document.fonts.ready
    })
    assert.equal(await check.locator('img').count(), 4)
    assert.equal(await check.locator('.katex-html').count(), 1)
    const text = (await check.locator('.preview').allTextContents()).join('')
    assert.equal(text.split(run).length, 3)
    for (const marker of ['PAIR_END', 'MIX_END', 'URL_END']) assert.ok(text.includes(marker))
    assert.ok(await check.locator('.pdf-content').evaluateAll(nodes => nodes.every(el =>
      el.scrollHeight <= el.clientHeight + 1 && el.scrollWidth <= el.clientWidth + 1)))
  }
  assert.ok(await check.locator('.pdf-page').count() >= 4)
  const pdf = await check.pdf({ preferCSSPageSize: true, printBackground: true })
  assert.equal(pdf.subarray(0, 5).toString(), '%PDF-')
})

test('ZIP opens the hybrid_auto paper using only its extracted files', { skip: !existsSync(paper) }, async t => {
  const images = new Map()
  for (let i = 1; i <= 13; i++) {
    const src = 'images/figure-' + i + '.jpg'
    images.set(src, { mime: 'image/jpeg', b64: readFileSync('../../hybrid_auto/' + src, 'base64') })
  }
  const source = readFileSync(paper, 'utf8').replace(/\r\n/g, '\n')
  const { page, captured } = await openPaper(t, source, images)
  await page.getByRole('button', { name: '更多', exact: true }).click()
  await page.getByRole('button', { name: '打包 ZIP', exact: true }).click()
  const archive = unzipSync(Buffer.from(await waitCaptured(() => captured.zip, 20000), 'base64'))
  assert.equal(Object.keys(archive).length, 14)
  const extracted = strFromU8(archive['paper.md'])
  assert.equal(extracted, source)
  const local = new Map()
  for (const [path, img] of images) {
    const b64 = Buffer.from(archive[path]).toString('base64')
    assert.equal(b64, img.b64)
    local.set(path, { mime: 'image/jpeg', b64 })
  }
  const reopened = await openPaper(t, extracted, local)
  await checkContent(reopened.page, 13, 62, 16)
})

test('packaged Markdown worker shares the renderer and parses math and highlighted code', async t => {
  const { page } = await openPaper(t, '$x$', new Map())
  await page.setViewportSize({ width: 1280, height: 800 })
  const workerPromise = page.waitForEvent('worker', { timeout: 5000 })
  await page.getByRole('button', { name: '分屏', exact: true }).click()
  await page.locator('.cm-content').focus()
  await page.keyboard.press('Control+End')
  await page.keyboard.insertText('\n\n$y^2$\n\n~~~js\nconst answer = 42\n~~~')
  const worker = await workerPromise
  await page.locator('.preview .hljs-keyword').waitFor()
  assert.equal(await page.locator('.preview .katex').count(), 2)
  assert.ok(await worker.evaluate(() => typeof self.onmessage === 'function'))
  const script = await (await page.request.get(worker.url())).text()
  const shared = await page.locator('link[rel="modulepreload"][href*="/markdown-"]').getAttribute('href')
  assert.ok(script.includes(shared.split('/').pop()), 'renderer must be shared')
  // A prefix insertion moves both the math source and retained code block.
  const code = await page.locator('.preview pre > code').elementHandle()
  await page.keyboard.press('Control+Home')
  await page.keyboard.insertText('引言\n\n')
  await page.locator('.preview .md-math[data-math-line="5"]').waitFor()
  assert.ok(await code.evaluate(el => el.isConnected && el.dataset.sourceLine === '7'))
  await page.keyboard.press('Control+z')
  await page.locator('.preview .md-math[data-math-line="1"]').waitFor()
  assert.ok(await code.evaluate(el => el.isConnected && el.dataset.sourceLine === '5'))
})

test('P2-04 500-image ZIP memory and byte fidelity', {skip: !process.env.MEASURE_ZIP}, async t => {
  const jpg = readFileSync('../../hybrid_auto/images/figure-1.jpg')
  const image = { mime:'image/jpeg', b64:jpg.toString('base64') }
  const paths = Array.from({length:500}, (_,i)=>'images/'+i+'.jpg')
  const source = '$x$\n\n'+paths.map(p=>'![]('+p+')').join('\n\n')
  const {page} = await openPaper(t, source, new Map(paths.map(p=>[p,image])))
  await page.evaluate(image => {
    const host = window.hostCall
    window.hostCall = async (m,...args) => {
      if (m==='LoadImageForSrc') return image
      if (m==='SaveZipExport') {
        if (args.length===3) { window.archive=args[1]; return args[0] }
        const [,chunk,,id,index,total]=args
        window.parts ??= []
        if (!id || index!==window.parts.length || chunk.length>1048576) throw Error('invalid chunk')
        window.parts.push(chunk)
        if (window.parts.length===total) { window.archive=window.parts; return args[0] }
        return 'next'
      }
      return host(m,...args)
    }
  }, image)
  await page.getByRole('button',{name:'更多',exact:true}).click()
  const button = page.getByRole('button',{name:'打包 ZIP',exact:true})
  await button.waitFor()
  const cdp = await page.context().newCDPSession(page)
  await cdp.send('HeapProfiler.collectGarbage')
  let peak=0
  const sample=async()=>{
    const h=await cdp.send('Runtime.getHeapUsage')
    peak=Math.max(peak,(h.usedSize+h.backingStorageSize)/1048576)
  }
  await sample()
  const start=Date.now()
  const timer=setInterval(sample,8)
  try {
    await button.evaluate(b=>b.click())
    await page.waitForFunction(()=>!!window.archive,null,{timeout:30000})
    await sample()
  } finally { clearInterval(timer) }
  console.log('ZIP ms, peak MiB',Date.now()-start,peak)
  const data=await page.evaluate(()=>window.archive)
  const files=unzipSync(Buffer.from(Array.isArray(data)?data.join(''):data,'base64'))
  assert.equal(Object.keys(files).length,501)
  for(const path of paths) assert.ok(jpg.equals(files[path]),path)
  assert.equal(strFromU8(files['paper.md']),source)
})
