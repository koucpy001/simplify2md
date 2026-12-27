// Run after npm run build (desktop or --mode android). Vite dev does not
// reproduce production font inlining or the packaged CSS asset paths.
import assert from 'node:assert/strict'
import { existsSync, readFileSync } from 'node:fs'
import { after, before, test } from 'node:test'
import { chromium } from 'playwright-core'
import { preview } from 'vite'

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
  const doc = { path: 'paper.md', name: 'paper.md', content, encoding: 'utf-8', newline: 'lf' }
  await page.exposeFunction('hostCall', (method, ...args) => {
    if (method === 'LoadImageForSrc') return images.get(decodeURIComponent(args[0]))
    if (method === 'SaveFile') doc.content = args[1]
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
  return { page, doc }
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

test('packaged KaTeX fonts, lazy images and save/reopen', async t => {
  const content = [
    '# 图文', '积分 $\\int_0^1 x^2 dx$',
    '$$\n\\bigg[\\begin{matrix}1&2\\\\3&4\\end{matrix}\\bigg]\n$$',
    '![图一](<images/图 1.png>)', '段落\n\n'.repeat(50), '![图二](images/b.svg)',
  ].join('\n\n')
  const images = new Map([
    ['images/图 1.png', { mime: 'image/png', b64: readFileSync('src/assets/images/logo-universal.png', 'base64') }],
    ['images/b.svg', { mime: 'image/svg+xml', b64: Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="32" height="16"><circle r="8"/></svg>').toString('base64') }],
  ])
  const { page, doc } = await openPaper(t, content, images)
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
