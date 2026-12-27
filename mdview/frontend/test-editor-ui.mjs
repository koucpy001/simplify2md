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
        }
        if (method === 'ClearRecents') window.recent = []
        const replies = { GetRecents: window.recent || [], ListDrafts: [], GetStartupFile: '', OpenFile: window.file,
          ReadFileAt: window.previous, PickSavePath: window.savePath, CheckForUpdate: {} }
        window.__bridgeResolve(id, JSON.stringify(replies[method] ?? null))
      },
    }
  })
  await page.goto(server.resolvedUrls.local[0])
  await page.locator('.mode-preview').waitFor()
})

const click = name => page.getByRole('button', { name, exact: true }).click()
const editor = () => page.locator('.cm-content')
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
