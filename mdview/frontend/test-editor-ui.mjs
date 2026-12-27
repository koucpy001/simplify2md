// Run from mdview/frontend with node --test test-editor-ui.mjs (Edge on Windows,
// otherwise install Chromium with npx playwright-core install chromium).
import assert from 'node:assert/strict'
import { after, before, beforeEach, test } from 'node:test'
import { chromium } from 'playwright-core'
import { createServer } from 'vite'

let server, browser, page
const phone = { width: 360, height: 800 }
before(async () => {
  server = await createServer({ mode: 'android', server: { host: '127.0.0.1', port: 0 } })
  await server.listen()
  browser = await chromium.launch({ channel: process.platform === 'win32' ? 'msedge' : undefined })
})
after(async () => {
  await browser?.close()
  await server?.close()
})

beforeEach(async t => {
  page = await browser.newPage({ viewport: phone })
  page.setDefaultTimeout(5000)
  const errors = []
  page.on('pageerror', e => errors.push(e.message))
  t.after(async () => {
    await page.close()
    assert.deepEqual(errors, [])
  })
  // Only the native host is simulated. Vue, CodeMirror and the bridge run as shipped.
  await page.addInitScript(() => {
    window.__bridge = {
      __bridgeCall(id, method, args) {
        if (method === 'OpenFile' && window.cancelOpen) return window.__bridgeReject(id, 'cancelled')
        if (method === 'SaveFile') {
          if (window.failSave) return window.__bridgeReject(id, '磁盘空间不足')
          window.saved = JSON.parse(args)
          return window.__bridgeResolve(id, 'null')
        }
        if (method === 'ClearRecents') window.recent = []
        if (method === 'SaveDraft') {
          const [key, content] = JSON.parse(args)
          window.drafts = { ...(window.drafts || {}), [key]: content }
          return window.__bridgeResolve(id, 'null')
        }
        if (method === 'ListDrafts') {
          const keys = Object.keys(window.drafts || {})
          return window.__bridgeResolve(id, JSON.stringify(keys.map(key => ({ key, modTime: 1 }))))
        }
        if (method === 'LoadDraft') {
          const key = JSON.parse(args)[0]
          const content = (window.drafts || {})[key]
          if (content === undefined) return window.__bridgeReject(id, 'draft not found')
          return window.__bridgeResolve(id, JSON.stringify(content))
        }
        if (method === 'ClearDraft') {
          const key = JSON.parse(args)[0]
          if (window.drafts) delete window.drafts[key]
          return window.__bridgeResolve(id, 'null')
        }
        if (method === 'LoadImageForSrc') {
          window.lastImageRequest = JSON.parse(args)
          const src = JSON.parse(args)[0]
          const result = (window.imageResults || {})[src]
          if (result && result.error) return window.__bridgeReject(id, result.error)
          return window.__bridgeResolve(id, JSON.stringify(result ? { mime: result.mime, b64: result.b64 } : null))
        }
        if (method === 'ReadFileAt') {
          const path = JSON.parse(args)[0]
          const file = window.files && Object.prototype.hasOwnProperty.call(window.files, path)
            ? window.files[path]
            : window.previous
          return window.__bridgeResolve(id, JSON.stringify(file ?? null))
        }
        const replies = { GetRecents: window.recent || [], ListDrafts: [], GetStartupFile: '', OpenFile: window.file,
          PickSavePath: window.savePath, CheckForUpdate: {} }
        window.__bridgeResolve(id, JSON.stringify(replies[method] ?? null))
      },
    }
  })
  await page.goto(server.resolvedUrls.local[0])
  await page.locator('.mode-preview').waitFor()
})

const click = name => page.getByRole('button', { name, exact: true }).click()
const editor = () => page.locator('.cm-content')
const PNG_1PX = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAFgwJ/lK3Q6wAAAABJRU5ErkJggg=='
const SVG_LARGE_B64 = Buffer.from(
  '<svg xmlns="http://www.w3.org/2000/svg" width="1600" height="1200"><rect width="1600" height="1200" fill="#4a90d9"/></svg>',
).toString('base64')
async function openPreview(name, content) {
  await page.evaluate(file => { window.file = file }, {
    name, path: 'content://test/' + name, content, encoding: 'utf-8', newline: 'lf',
  })
  await click('打开')
  await page.locator('.path').filter({ hasText: name }).waitFor()
  if (await page.locator('.main.mode-edit').count()) await click('预览')
}
async function open(name, content) {
  await page.evaluate(file => { window.file = file }, {
    name, path: 'content://test/' + name, content, encoding: 'utf-8',
    newline: content.includes('\r\n') ? 'crlf' : 'lf',
  })
  await click('打开')
  await page.locator('.path').filter({ hasText: name }).waitFor()
  await click('编辑')
  await editor().focus()
}

test('undo stays inside the current document', async () => {
  await open('A.md', 'AAA')
  await open('B.md', 'BBB')
  await page.keyboard.press('Control+z')
  assert.equal(await editor().innerText(), 'BBB')
  assert.equal(await page.locator('.dirty-dot').count(), 0)
  await page.keyboard.press('Control+End')
  await page.keyboard.insertText('!')
  assert.equal(await editor().innerText(), 'BBB!')
  await page.keyboard.press('Control+z')
  assert.equal(await editor().innerText(), 'BBB')
  // C has the same text as B, but must not inherit the redo of '!'.
  await click('保存')
  await page.locator('.dirty-dot').waitFor({ state: 'hidden' })
  await open('C.md', 'BBB')
  await page.keyboard.press('Control+y')
  assert.equal(await editor().innerText(), 'BBB')
  assert.equal(await page.locator('.dirty-dot').count(), 0)
})

const crlf = '# A\r\n\r\nB\r\n\r\nXYZ'
test('find selects the last match in a CRLF file', async () => {
  await open('find.md', crlf)
  await click('查找')
  await page.locator('.findbar input').fill('XYZ')
  await page.keyboard.press('F3')
  assert.equal(await page.evaluate(() => window.getSelection().toString()), 'XYZ')
})

test('character count uses editor offsets and save retains CRLF metadata', async () => {
  await open('stats.md', crlf)
  await click('更多')
  const stats = page.locator('.stats')
  assert.match(await stats.innerText(), /\b11 字符/)
  await page.keyboard.press('Escape')
  await editor().focus()
  await page.keyboard.press('Control+End')
  await page.keyboard.insertText('!')
  await click('更多')
  await stats.filter({ hasText: '12 字符' }).waitFor()
  await page.keyboard.press('Escape')
  await click('保存')
  assert.deepEqual(await page.evaluate(() => window.saved),
    ['content://test/stats.md', '# A\n\nB\n\nXYZ!', 'utf-8', 'crlf'])
})

test('rotation docks the outline then returns to an unobstructed phone', async () => {
  await click('更多')
  await click('大纲')
  await page.locator('.outline-mask').waitFor()
  await page.setViewportSize({ width: 800, height: 360 })
  await page.locator('.outline:not(.outline-drawer)').waitFor()
  assert.equal((await page.locator('.outline').boundingBox()).width, 220)
  await page.setViewportSize(phone)
  await page.locator('.overflow-btn').waitFor()
  await page.waitForFunction(() => !document.querySelector('.outline,.outline-mask'))
  await click('更多')
  await click('大纲')
  await page.locator('.outline-drawer').waitFor()
})

test('a long document keeps the current section in view through rotation', async () => {
  const chapters = Array.from({ length: 35 }, (_, i) => '## 第' + i + '节\n\n' + '清晨的阳光落在海面上。'.repeat(14))
  await open('长文.md', chapters.join('\n\n'))
  await click('预览')
  const heading = page.getByRole('heading', { name: '第20节' })
  await heading.evaluate(el => el.scrollIntoView())
  await page.waitForFunction(() => document.querySelector('.progress-bar').style.width !== '0%')
  for (const viewport of [{ width: 800, height: 360 }, phone]) {
    await page.setViewportSize(viewport)
    await page.waitForFunction(width => innerWidth === width &&
      Math.abs(document.querySelectorAll('.preview h2')[20].getBoundingClientRect().top -
        document.querySelector('.preview').getBoundingClientRect().top) < 3, viewport.width)
  }
})

test('phone toolbar stays compact and recent files respect the dirty guard', async () => {
  await page.evaluate(() => {
    window.recent = [{ id: 'content://test/old', name: '旧文档.md' }]
    window.previous = { path: window.recent[0].id, name: '旧文档.md', content: 'old' }
  })
  const top = async () => (await page.locator('.main').boundingBox()).y
  assert.equal(await top(), 84)
  await open('手记.md', 'new')
  assert.equal(await top(), 84)
  await page.keyboard.insertText('!')
  await click('打开')
  await click('旧文档.md')
  await click('取消')
  assert.match(await editor().innerText(), /!/)
  await click('打开')
  await click('旧文档.md')
  await click('继续打开')
  await page.locator('.path').filter({ hasText: '旧文档.md' }).waitFor()
  assert.equal(await editor().innerText(), 'old')
  await click('打开')
  await click('清空记录')
  await page.locator('.status').filter({ hasText: '已清空最近记录' }).waitFor()
})

test('desktop mode switch is centered, with a separate status bar and compact menus', async () => {
  for (const width of [1920, 1280, 1024, 960, 853, 800, 641]) {
    await page.setViewportSize({ width, height: 800 })
    const bar = await page.locator('.toolbar').boundingBox()
    const seg = await page.locator('.seg').boundingBox()
    assert.equal(bar.height, 46)
    assert.ok(Math.abs(seg.x + seg.width / 2 - width / 2) < 1)
    assert.equal((await page.locator('.statusline').boundingBox()).y, 770)
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), width)
  }
  await click('更多')
  await click('暗色')
  await page.locator('.app.dark').waitFor()
  await click('更多')
  await click('检查更新')
  await page.locator('.status').filter({ hasText: '已是最新版本' }).waitFor()
})

test('desktop recent menu, save-as shortcut and compact outline preserve the open document', async () => {
  await page.setViewportSize({ width: 1280, height: 800 })
  await page.evaluate(() => {
    window.recent = [{ id: 'D:/旧文档.md', name: '旧文档.md' }]
    window.previous = { path: window.recent[0].id, name: '旧文档.md', content: '# 旧文档' }
    window.savePath = 'D:/副本.md'
  })
  await open('笔记.md', '# 笔记')
  await page.getByRole('button', { name: '最近文件' }).press('Enter')
  await click('旧文档.md')
  await page.locator('.path').filter({ hasText: '旧文档.md' }).waitFor()
  await page.keyboard.press('Control+Shift+s')
  assert.equal(await page.evaluate(() => window.saved[0]), 'D:/副本.md')
  await click('分屏')
  await click('大纲')
  for (const pane of ['.editor', '.preview']) assert.equal((await page.locator(pane).boundingBox()).width, 530)
  await page.setViewportSize({ width: 740, height: 800 })
  await page.locator('.outline').waitFor({ state: 'hidden' })
  await click('大纲')
  await page.locator('.outline-link').filter({ hasText: '旧文档' }).waitFor()
  assert.equal(await editor().innerText(), '# 旧文档')
})

test('save failure keeps edits, exposes retry, and clears only after success', async () => {
  await open('draft.md', 'text')
  await page.keyboard.insertText('!')
  await page.evaluate(() => { window.failSave = true })
  await page.keyboard.press('Control+s')
  await page.getByText(/磁盘空间不足/).waitFor()
  assert.equal(await page.locator('.dirty-dot').count(), 1)
  await page.evaluate(() => { window.failSave = false })
  await click('重试')
  await page.locator('.dirty-dot').waitFor({ state: 'hidden' })
  assert.equal(await page.getByText(/磁盘空间不足/).count(), 0)
})

test('failed save on exit leaves recovery actions accessible', async () => {
  await open('退出.md', 'text')
  await page.keyboard.insertText('!')
  await page.evaluate(() => {
    window.failSave = true
    window.__bridgeEmit('mdview:confirm-exit', 'null')
  })
  await click('保存并退出')
  await page.getByText(/磁盘空间不足/).waitFor()
  assert.equal(await page.locator('.modal-mask').count(), 0)
  assert.equal(await page.locator('.dirty-dot').count(), 1)
  await page.evaluate(() => { window.failSave = false })
  await click('重试')
  await page.locator('.dirty-dot').waitFor({ state: 'hidden' })
})

test('back dismisses the top panel before native exit handling', async () => {
  const back = () => page.evaluate(() => window.dispatchEvent(new Event('mdview:back', { cancelable: true })))
  await click('查找')
  await click('更多')
  assert.equal(await back(), false)
  assert.equal(await page.locator('.overflow-menu').count(), 0)
  assert.equal(await page.locator('.findbar').count(), 1)
  assert.equal(await back(), false)
  assert.equal(await back(), true)
})

test('find keeps focus through partial matches and F3 cycles matches', async () => {
  await open('find.md', 'apple apricot apple')
  await page.keyboard.press('Control+f')
  await page.locator('.findbar input').pressSequentially('apple')
  assert.equal(await page.locator('.findbar input').inputValue(), 'apple')
  assert.equal(await editor().innerText(), 'apple apricot apple')
  await page.keyboard.press('F3')
  assert.equal(await page.locator('.find-count').innerText(), '2/2')
  await page.keyboard.press('Escape')
  assert.equal(await page.locator('.findbar').count(), 0)
})

test('cancelling the native picker after switch confirmation retains unsaved edits', async () => {
  await open('保留.md', 'original')
  await page.keyboard.insertText('!')
  await page.evaluate(() => { window.cancelOpen = true })
  await page.keyboard.press('Control+o')
  await click('继续打开')
  assert.equal(await page.locator('.dirty-dot').count(), 1)
  assert.match(await editor().innerText(), /!/)
})

test('read-only SAF uses save-as once and then saves to the selected destination', async () => {
  await page.evaluate(() => {
    window.file = { name: '只读.md', path: 'content://old', content: '原文', readonly: true }
    window.recent = [{ name: '新文件.md', id: 'content://new' }]
    window.savePath = 'content://new'
  })
  await click('打开')
  await click('另存为')
  await page.locator('.path').filter({ hasText: '新文件.md' }).waitFor()
  assert.equal(await page.evaluate(() => window.saved[0]), 'content://new')
  await page.evaluate(() => { window.savePath = null; window.saved = null })
  await click('保存')
  assert.equal(await page.evaluate(() => window.saved[0]), 'content://new')
})

test('mobile preview contains wide content and anchors find to the resized viewport', async () => {
  await page.setViewportSize({ width: 320, height: 640 })
  await open('很长的文档名'.repeat(8) + '.md', '# 标题\n\n| A | B |\n|---|---|\n| ' + 'x'.repeat(180) + ' | test |\n\n$$x^2$$\n\n```js\nlet x=1\n```')
  await click('预览')
  await page.locator('.katex').first().waitFor()
  await page.locator('.copy-btn').waitFor()
  assert.ok(await page.locator('.table-scroll').evaluate(el => el.scrollWidth > el.clientWidth))
  assert.ok(await page.locator('.preview').evaluate(el => el.scrollWidth === el.clientWidth))
  const buttons = await page.locator('.toolbar button:visible').evaluateAll(els => els.map(el => el.getBoundingClientRect()))
  assert.equal(buttons.length, 6)
  assert.ok(buttons.every(b => b.width >= 48 && b.height >= 48 && b.right <= 320))
  await click('查找')
  await page.setViewportSize({ width: 320, height: 330 })
  const find = await page.locator('.findbar').boundingBox()
  assert.equal(find.y + find.height, 330)
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), 320)
})

test('v0.3.1 image failures distinguish missing, permission and format and retry in place', async () => {
  await page.evaluate(() => {
    window.imageResults = {
      'images/missing.png': { error: 'image-missing: images/missing.png' },
      'images/denied.png': { error: 'image-permission: images/denied.png' },
      'images/weird.txt': { error: 'image-unsupported-format: .txt' },
    }
  })
  await openPreview('图.md', '![a](images/missing.png)\n\n![b](images/denied.png)\n\n![c](images/weird.txt)')
  const errors = page.locator('.img-error')
  await errors.first().waitFor()
  assert.equal(await errors.count(), 3)
  const texts = await errors.allInnerTexts()
  assert.match(texts[0], /文件缺失/)
  assert.match(texts[1], /权限不足/)
  assert.match(texts[2], /格式不支持/)
  await page.evaluate(b64 => {
    window.imageResults['images/missing.png'] = { mime: 'image/png', b64 }
  }, PNG_1PX)
  await errors.first().getByRole('button', { name: '重试' }).click()
  await page.waitForFunction(() => {
    const img = document.querySelector('.preview img')
    return img && !img.hidden && img.src.startsWith('data:image/png;base64,') && img.complete && img.naturalWidth > 0
  })
  assert.equal(await page.locator('.img-error').count(), 2)
  assert.equal(await page.locator('.preview img').count(), 3)
  assert.ok(await page.locator('.preview img').first().isVisible())
})

test('v0.3.1 lightbox zooms, pans to image edges, shows original and restores scroll', async () => {
  await page.setViewportSize({ width: 800, height: 800 })
  await page.evaluate(b64 => {
    window.imageResults = { 'images/big.svg': { mime: 'image/svg+xml', b64 } }
  }, SVG_LARGE_B64)
  const filler = Array.from({ length: 24 }, (_, i) => `段落 ${i}\n\n${'文字'.repeat(40)}`).join('\n\n')
  await openPreview('图集.md', '# 图集\n\n' + filler + '\n\n![big](images/big.svg)\n\n' + filler)
  const img = page.locator('.preview img').first()
  await img.scrollIntoViewIfNeeded()
  await page.waitForFunction(() => {
    const i = document.querySelector('.preview img')
    return i && !i.dataset.lazy && i.complete && i.naturalWidth === 1600
  })
  const before = await page.locator('.preview').evaluate(el => el.scrollTop)
  await img.evaluate(el => el.click())
  await page.locator('.img-lightbox').waitFor()
  await page.waitForFunction(() => {
    const i = document.querySelector('.img-lightbox-img')
    return i && i.complete && i.naturalWidth === 1600
  })
  await page.mouse.move(400, 400)
  await page.mouse.wheel(0, -400)
  await page.waitForFunction(() => {
    const m = /scale\(([\d.]+)\)/.exec(document.querySelector('.img-lightbox-img').style.transform)
    return m && Number(m[1]) > 1.2
  })
  await page.locator('.img-lightbox-bar').getByRole('button', { name: '原图' }).click()
  await page.waitForFunction(() => {
    const m = /scale\(([\d.]+)\)/.exec(document.querySelector('.img-lightbox-img').style.transform)
    return m && Math.abs(Number(m[1]) - 1600 / 736) < 0.05
  })
  assert.equal((await page.locator('.img-lightbox-pct').innerText()).trim(), '100%')
  await page.mouse.move(400, 400)
  await page.mouse.down()
  await page.mouse.move(900, 750, { steps: 6 })
  await page.mouse.up()
  const dragged = await page.locator('.img-lightbox-img').evaluate(el => ({
    transform: el.style.transform,
    rect: el.getBoundingClientRect().toJSON(),
  }))
  const tx = Number(/translate\(([-\d.]+)px/.exec(dragged.transform)?.[1] || 0)
  assert.ok(tx > 0 && tx <= 400.5, `translate x should clamp at image edge, got ${tx}`)
  assert.ok(Math.abs(dragged.rect.left) < 2, `image left edge should reach viewport edge, got ${dragged.rect.left}`)
  await page.mouse.dblclick(400, 400)
  await page.waitForFunction(() => /scale\(1\)/.test(document.querySelector('.img-lightbox-img').style.transform))
  await page.mouse.dblclick(400, 400)
  await page.waitForFunction(() => /scale\(2\)/.test(document.querySelector('.img-lightbox-img').style.transform))
  await page.keyboard.press('Escape')
  await page.locator('.img-lightbox').waitFor({ state: 'detached' })
  assert.equal(await page.locator('.preview').evaluate(el => el.scrollTop), before)
})

test('v0.3.1 touch lightbox supports pinch zoom and double-tap', async () => {
  await page.evaluate(b64 => {
    window.imageResults = { 'images/big.svg': { mime: 'image/svg+xml', b64 } }
  }, SVG_LARGE_B64)
  await openPreview('触屏.md', '![big](images/big.svg)')
  const img = page.locator('.preview img').first()
  await page.waitForFunction(() => {
    const i = document.querySelector('.preview img')
    return i && !i.dataset.lazy && i.complete && i.naturalWidth === 1600
  })
  await img.click()
  await page.locator('.img-lightbox').waitFor()
  await page.waitForFunction(() => {
    const i = document.querySelector('.img-lightbox-img')
    return i && i.complete && i.naturalWidth === 1600
  })
  await page.evaluate(() => {
    const img = document.querySelector('.img-lightbox-img')
    const fire = (type, id, x, y) => img.dispatchEvent(new PointerEvent(type, {
      pointerId: id, pointerType: 'touch', clientX: x, clientY: y,
      bubbles: true, cancelable: true, isPrimary: id === 1,
    }))
    fire('pointerdown', 1, 130, 400)
    fire('pointerdown', 2, 230, 400)
    fire('pointermove', 1, 80, 400)
    fire('pointermove', 2, 280, 400)
    fire('pointerup', 1, 80, 400)
    fire('pointerup', 2, 280, 400)
  })
  await page.waitForFunction(() => /scale\(2(\.0+)?\)/.test(document.querySelector('.img-lightbox-img').style.transform))
  await page.evaluate(() => {
    const img = document.querySelector('.img-lightbox-img')
    const fire = (type, x, y) => img.dispatchEvent(new PointerEvent(type, {
      pointerId: 1, pointerType: 'touch', clientX: x, clientY: y,
      bubbles: true, cancelable: true, isPrimary: true,
    }))
    for (let i = 0; i < 2; i++) {
      fire('pointerdown', 180, 400)
      fire('pointerup', 180, 400)
    }
  })
  await page.waitForFunction(() => /scale\(1\)/.test(document.querySelector('.img-lightbox-img').style.transform))
})

test('v0.3.1 reading settings apply immediately, persist, reset, and narrow screens contain content', async () => {
  await page.setViewportSize({ width: 1280, height: 800 })
  const wideFormula = '$$' + Array.from({ length: 12 }, (_, i) => `a_{${i}} b_{${i}}`).join(' + ') + '$$'
  await openPreview('排版.md', '# 标题\n\n正文段落。\n\n![宽图](images/wide.svg)\n\n| A | B |\n|---|---|\n| ' + 'x'.repeat(200) + ' | y |\n\n' + wideFormula)
  await click('更多')
  await click('阅读设置')
  const dialog = page.locator('.reading-settings')
  await dialog.waitFor()
  await dialog.locator('select').selectOption('serif')
  const setRange = async (label, value) => {
    await dialog.locator(`input[aria-label="${label}"]`).evaluate((el, v) => {
      el.value = String(v)
      el.dispatchEvent(new Event('input', { bubbles: true }))
    }, value)
  }
  await setRange('字号', 20)
  await setRange('行距', 2)
  await setRange('正文宽度', 900)
  await page.waitForFunction(() => {
    const cs = getComputedStyle(document.querySelector('.preview'))
    return cs.fontSize === '20px' && cs.lineHeight === '40px' && cs.fontFamily.includes('SimSun')
  })
  const padLeft = await page.locator('.preview').evaluate(el => parseFloat(getComputedStyle(el).paddingLeft))
  assert.ok(Math.abs(padLeft - (1280 - 900) / 2) < 1, `padding-left ${padLeft}`)
  await page.reload()
  await page.locator('.app').waitFor()
  const vars = await page.locator('.app').evaluate(el => {
    const s = getComputedStyle(el)
    return {
      font: s.getPropertyValue('--reading-font'),
      size: s.getPropertyValue('--reading-font-size').trim(),
      lh: s.getPropertyValue('--reading-line-height').trim(),
      width: s.getPropertyValue('--reading-width').trim(),
    }
  })
  assert.equal(vars.size, '20px')
  assert.equal(vars.lh, '2')
  assert.equal(vars.width, '900px')
  assert.match(vars.font, /SimSun/)
  await click('更多')
  await click('阅读设置')
  await dialog.waitFor()
  await dialog.getByRole('button', { name: '恢复默认' }).click()
  await dialog.getByRole('button', { name: '完成' }).click()
  await page.waitForFunction(() =>
    getComputedStyle(document.querySelector('.app')).getPropertyValue('--reading-font-size').trim() === '16px')
  // Narrow screen with the widest reading settings still contains images,
  // tables and formulas (own scroll regions, no page horizontal overflow).
  await page.setViewportSize({ width: 320, height: 640 })
  await page.evaluate(b64 => {
    window.imageResults = { 'images/wide.svg': { mime: 'image/svg+xml', b64 } }
  }, SVG_LARGE_B64)
  await openPreview('窄屏.md', '# 标题\n\n![宽图](images/wide.svg)\n\n| A | B |\n|---|---|\n| ' + 'x'.repeat(180) + ' | test |\n\n' + wideFormula)
  await click('更多')
  await click('阅读设置')
  await dialog.waitFor()
  await dialog.locator('select').selectOption('kai')
  await setRange('字号', 22)
  await setRange('正文宽度', 1200)
  await dialog.getByRole('button', { name: '完成' }).click()
  await page.waitForFunction(() => {
    const pv = document.querySelector('.preview')
    const img = pv?.querySelector('img')
    return img && !img.dataset.lazy && img.complete && img.naturalWidth > 0 &&
      pv.scrollWidth === pv.clientWidth && document.documentElement.scrollWidth === 320
  })
  assert.ok(await page.locator('.table-scroll').evaluate(el => el.scrollWidth > el.clientWidth))
})

test('v0.3.1 reading position is remembered per document across switch, restart, rotation and font size', async () => {
  const makeDoc = title => Array.from({ length: 35 }, (_, i) =>
    `## ${title} 第${i}节\n\n${'清晨的阳光落在海面上。'.repeat(18)}`).join('\n\n')
  const makeFile = name => ({
    name, path: 'content://test/' + name, content: makeDoc(name[0]),
    encoding: 'utf-8', newline: 'lf',
  })
  const files = {
    'content://test/A.md': makeFile('A.md'),
    'content://test/B.md': makeFile('B.md'),
  }
  const recents = [
    { id: 'content://test/A.md', name: 'A.md' },
    { id: 'content://test/B.md', name: 'B.md' },
  ]
  await page.addInitScript(({ files, recent }) => {
    window.files = files
    window.recent = recent
  }, { files, recent: recents })
  const nearTop = async (text, tolerance = 4) => {
    await page.waitForFunction(({ text, tolerance }) => {
      const pv = document.querySelector('.preview')
      const h = [...pv.querySelectorAll('h2')].find(el => el.textContent === text)
      if (!h) return false
      const diff = h.getBoundingClientRect().top - pv.getBoundingClientRect().top
      return diff >= -2 && diff <= tolerance
    }, { text, tolerance })
  }
  const gotoSection = async text => {
    await page.getByRole('heading', { name: text }).evaluate(el => el.scrollIntoView())
    await page.waitForFunction(() => document.querySelector('.preview').scrollTop > 100)
    await page.waitForTimeout(400)
  }
  await page.reload()
  await page.locator('.path').filter({ hasText: 'A.md' }).waitFor()
  await page.getByRole('heading', { name: 'A 第20节' }).waitFor()
  await gotoSection('A 第20节')
  await click('打开')
  await click('B.md')
  await page.locator('.path').filter({ hasText: 'B.md' }).waitFor()
  await gotoSection('B 第12节')
  // Restart: recents[0] is B and B restores its own paragraph.
  await page.addInitScript(({ files, recent }) => {
    window.files = files
    window.recent = recent
  }, { files, recent: [recents[1], recents[0]] })
  await page.reload()
  await page.locator('.path').filter({ hasText: 'B.md' }).waitFor()
  await nearTop('B 第12节')
  // Opening A again restores A's own paragraph.
  await click('打开')
  await click('A.md')
  await page.locator('.path').filter({ hasText: 'A.md' }).waitFor()
  await nearTop('A 第20节')
  for (const viewport of [{ width: 800, height: 360 }, phone]) {
    await page.setViewportSize(viewport)
    await page.waitForFunction(width => innerWidth === width, viewport.width)
    await nearTop('A 第20节')
  }
  await click('更多')
  await click('阅读设置')
  const dialog = page.locator('.reading-settings')
  await dialog.waitFor()
  await dialog.locator('input[aria-label="字号"]').evaluate(el => {
    el.value = '22'
    el.dispatchEvent(new Event('input', { bubbles: true }))
  })
  await dialog.getByRole('button', { name: '完成' }).click()
  await nearTop('A 第20节')
})

test('v0.3.1 theme can follow the system after a manual choice, preserving content and position', async () => {
  await page.emulateMedia({ colorScheme: 'dark' })
  await page.locator('.app.dark').waitFor()
  const content = Array.from({ length: 35 }, (_, i) =>
    `## 第${i}节\n\n${'清晨的阳光落在海面上。'.repeat(18)}`).join('\n\n') + '\n\n主题保留标记'
  await openPreview('主题.md', content)
  await click('编辑')
  await editor().focus()
  await page.keyboard.press('Control+End')
  await page.keyboard.insertText(' XYZ')
  await click('预览')
  const heading = page.getByRole('heading', { name: '第10节' })
  await heading.evaluate(el => el.scrollIntoView())
  await page.waitForFunction(() => document.querySelector('.preview').scrollTop > 100)
  const scrollBefore = await page.locator('.preview').evaluate(el => el.scrollTop)
  // Manual light choice (phone: theme toggle lives in 更多).
  await click('更多')
  await click('亮色')
  await page.waitForFunction(() => !document.querySelector('.app.dark'))
  assert.equal(await page.locator('.preview').evaluate(el => el.scrollTop), scrollBefore)
  assert.match(await page.locator('.preview').innerText(), /主题保留标记 XYZ/)
  // While a manual choice is active, system changes do not override it.
  await page.emulateMedia({ colorScheme: 'light' })
  await page.emulateMedia({ colorScheme: 'dark' })
  await page.waitForTimeout(60)
  assert.equal(await page.locator('.app.dark').count(), 0)
  // Switch back to follow-system: dark system applies again.
  await click('更多')
  await click('跟随系统主题')
  await page.locator('.app.dark').waitFor()
  assert.equal(await page.locator('.preview').evaluate(el => el.scrollTop), scrollBefore)
  // Live system change while following system keeps content and position.
  await page.emulateMedia({ colorScheme: 'light' })
  await page.waitForFunction(() => !document.querySelector('.app.dark'))
  assert.equal(await page.locator('.preview').evaluate(el => el.scrollTop), scrollBefore)
  assert.match(await page.locator('.preview').innerText(), /主题保留标记 XYZ/)
})

test('v0.3.1 webview restart offers the natively stored draft for recovery', async () => {
  // Android renderer exit recreates the WebView (page reload fresh JS context)
  // while DraftStore stays in filesDir; startup must offer the draft and recover.
  await page.addInitScript(() => {
    window.drafts = { untitled: '# 渲染进程退出前的草稿\n\n恢复内容' }
  })
  await page.reload()
  await page.locator('.modal-title').filter({ hasText: '未保存的草稿' }).waitFor()
  await click('恢复')
  await page.locator('.preview').filter({ hasText: '恢复内容' }).waitFor()
  assert.match(await page.locator('.path').innerText(), /无标题|未标题/)
  assert.equal(await page.locator('.dirty-dot').count(), 1)
})

test('v0.3.1 split edits render through the worker and raw HTML stays sanitized', async () => {
  await page.setViewportSize({ width: 1280, height: 800 })
  await open('分屏.md', '# 标题\n\n正文')
  await click('分屏')
  await page.locator('.preview').filter({ hasText: '正文' }).waitFor()
  await editor().focus()
  await page.keyboard.press('Control+End')
  await page.keyboard.insertText('\n\n新增**加粗**内容')
  await page.locator('.preview').filter({ hasText: '新增加粗内容' }).waitFor()
  assert.equal(await page.locator('.preview strong').filter({ hasText: '加粗' }).count(), 1)
  await click('保存')
  await page.locator('.dirty-dot').waitFor({ state: 'hidden' })
  await open('原始.md', '# A\n\n<img src="x" onerror="window.__xss=1">\n\n正文')
  await click('分屏')
  await page.locator('.preview').filter({ hasText: '正文' }).waitFor()
  await editor().focus()
  await page.keyboard.press('Control+End')
  await page.keyboard.insertText('\n\n<img src="y" onerror="window.__xss=2">')
  await page.waitForFunction(() => document.querySelectorAll('.preview img').length === 2)
  assert.deepEqual(
    await page.locator('.preview img').evaluateAll(els => els.map(el => el.getAttribute('onerror'))),
    [null, null],
  )
  assert.equal(await page.evaluate(() => window.__xss), undefined)
})

test('image paths follow edited front matter and save-as destinations', async () => {
  await page.evaluate(b64 => {
    window.imageResults = { 'figure.svg': { mime: 'image/svg+xml', b64 } }
    window.savePath = 'content://new/folder/copy.md'
  }, SVG_LARGE_B64)
  await openPreview('root.md', '---\nimageRoot: old\n---\n\n![](figure.svg)')
  await page.waitForFunction(() => window.lastImageRequest?.[2] === 'old')
  await click('编辑')
  await editor().focus()
  await page.keyboard.press('Control+a')
  await page.keyboard.insertText('---\nimageRoot: new\n---\n\n![](figure.svg)')
  await click('预览')
  await page.waitForFunction(() => window.lastImageRequest?.[2] === 'new')
  await page.keyboard.press('Control+Shift+s')
  await page.waitForFunction(() => window.lastImageRequest?.[1] === window.savePath)
})

test('switching to edit before the split preview debounce keeps statistics current', async () => {
  await page.setViewportSize({ width: 1280, height: 800 })
  await open('stats.md', 'abc')
  await click('分屏')
  await editor().focus()
  await page.keyboard.insertText('123')
  await click('编辑')
  await page.locator('.stats').filter({ hasText: '6 字符' }).waitFor()
})

test('v0.3.1 edit mode defers preview work and flushes it immediately when shown', async () => {
  await page.setViewportSize({ width: 1280, height: 800 })
  await open('延迟.md', '# 开始')
  await page.keyboard.press('Control+End')
  await page.keyboard.insertText('\n\n新增内容XYZ')
  await click('预览')
  await page.locator('.preview').filter({ hasText: '新增内容XYZ' }).waitFor()
  await page.locator('.preview').filter({ hasText: '开始' }).waitFor()
})
