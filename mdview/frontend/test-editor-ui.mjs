// Run from mdview/frontend with node --test test-editor-ui.mjs (Edge on Windows,
// otherwise install Chromium with npx playwright-core install chromium).
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, before, beforeEach, test } from 'node:test'
import { pathToFileURL } from 'node:url'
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
        if (method === 'PickWorkspace') return window.__bridgeResolve(id, JSON.stringify(window.tree || ''))
        if (method === 'ReadWorkspaceText') {
          const [,path] = JSON.parse(args)
          ;(window.scanned ??= []).push(path)
          const text = window.files?.[path]?.content ?? window.scanText
          if (text == null) return window.__bridgeReject(id, 'unreadable')
          if (window.pauseScan) { window.finishScan = () => window.__bridgeResolve(id, JSON.stringify(text)); return }
          return window.__bridgeResolve(id, JSON.stringify(text))
        }
        if (method === 'ListWorkspace') {
          window.listed = JSON.parse(args)
          ;(window.lists ??= []).push(window.listed)
          if (window.nodes) return window.__bridgeResolve(id, JSON.stringify(window.nodes[window.listed[1]] || []))
          if (window.treeError) return window.__bridgeReject(id, window.treeError)
          return window.__bridgeResolve(id, JSON.stringify([{ name: '论文.md', id: 'a', directory: false }]))
        }
        if (method === 'SaveDraft' && window.failDraft) return window.__bridgeReject(id, 'no space')
        if (method === 'OpenFile' && window.delayOpen) {
          window.delayOpen = false
          const result = JSON.stringify(window.file)
          window.finishOpen = () => window.__bridgeResolve(id, result)
          return
        }
        if (method === 'OpenFile' && window.cancelOpen) return window.__bridgeReject(id, 'cancelled')
        if (method === 'SaveFile') {
          if (window.failSave) return window.__bridgeReject(id, window.failSaveMessage || '磁盘空间不足')
          window.saved = JSON.parse(args).slice(0, 4)
          const [path, content] = window.saved
          const receipt = { exists: true, sha256: 'hash:' + content, size: content.length }
          window.fileStates ??= {}
          window.fileStates[path] = { ...receipt }
          window.opLog = window.opLog || []
          window.opLog.push('save:' + window.saved[0])
          if (typeof window.afterSave === 'function') window.afterSave(window.saved)
          return window.__bridgeResolve(id, JSON.stringify(receipt.sha256))
        }
        if (method === 'GetFileState') {
          const path = JSON.parse(args)[0]
          const errors = window.fileStateErrors || {}
          if (Object.prototype.hasOwnProperty.call(errors, path)) {
            return window.__bridgeReject(id, errors[path])
          }
          const states = window.fileStates || {}
          if (Object.prototype.hasOwnProperty.call(states, path)) {
            return window.__bridgeResolve(id, JSON.stringify(states[path]))
          }
          const exists = path === window.file?.path
          return window.__bridgeResolve(id, JSON.stringify({ exists, sha256: exists ? 'initial' : '', size: 0 }))
        }
        if (method === 'CreateBackup') {
          const path = JSON.parse(args)[0]
          window.backupCalls = window.backupCalls || []
          window.backupCalls.push(path)
          window.opLog = window.opLog || []
          window.opLog.push('backup:' + path)
          if (window.failBackup) {
            return window.__bridgeReject(id, typeof window.failBackup === 'string' ? window.failBackup : 'backup-failed: disk full')
          }
          const backups = window.backups = window.backups || {}
          const list = backups[path] = backups[path] || []
          const backupId = String(1700000000000 + list.length + 1)
          const content = (window.backupContents && window.backupContents[path]) || ''
          list.unshift({
            id: backupId, createdAt: Number(backupId), size: content.length,
            content, encoding: 'utf-8', newline: 'lf',
          })
          return window.__bridgeResolve(id, 'null')
        }
        if (method === 'ListBackups') {
          const path = JSON.parse(args)[0]
          if (window.failListBackups) return window.__bridgeReject(id, 'permission denied')
          const list = ((window.backups || {})[path] || []).map(b => ({
            id: b.id, createdAt: b.createdAt, size: b.size,
          }))
          return window.__bridgeResolve(id, JSON.stringify(list))
        }
        if (method === 'LoadBackup') {
          const [path, backupId] = JSON.parse(args)
          const item = ((window.backups || {})[path] || []).find(b => b.id === backupId)
          if (!item) return window.__bridgeReject(id, 'backup-not-found')
          const { content, encoding, newline, id: rid, createdAt } = item
          return window.__bridgeResolve(id, JSON.stringify({ id: rid, createdAt, content, encoding, newline }))
        }
        if (method === 'ClearRecents') window.recent = []
        if (method === 'SaveDraft' && window.delayDraft) {
          window.delayDraft = false
          window.finishDraft = () => window.__bridge.__bridgeCall(id, method, args)
          return
        }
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
          window.clearDraftCalls = (window.clearDraftCalls || 0) + 1
          if (window.drafts) delete window.drafts[key]
          return window.__bridgeResolve(id, 'null')
        }
        if (method === 'LoadImageForSrc') {
          window.lastImageRequest = JSON.parse(args)
          window.imageRequests = window.imageRequests || []
          window.imageRequests.push(window.lastImageRequest)
          const src = JSON.parse(args)[0]
          const result = (window.imageResults || {})[src]
          const respond = () => {
            if (result && result.error) return window.__bridgeReject(id, result.error)
            if (!result) return window.__bridgeResolve(id, 'null')
            const payload = { mime: result.mime }
            if (result.b64 !== undefined) payload.b64 = result.b64
            if (result.url !== undefined) payload.url = result.url
            if (result.size !== undefined) payload.size = result.size
            return window.__bridgeResolve(id, JSON.stringify(payload))
          }
          if (window.imageDelayMs) setTimeout(respond, window.imageDelayMs)
          else respond()
          return
        }
        if (method === 'SetImmersive') {
          window.immersiveCalls = window.immersiveCalls || []
          window.immersiveCalls.push(JSON.parse(args))
          return window.__bridgeResolve(id, 'null')
        }
        if (method === 'SaveImageAs') {
          const call = JSON.parse(args)
          window.imageSaveCalls = window.imageSaveCalls || []
          window.imageSaveCalls.push(call)
          if (window.failImageSave) {
            return window.__bridgeReject(id, typeof window.failImageSave === 'string'
              ? window.failImageSave : 'image-save-failed: disk full')
          }
          if (window.cancelImageSave) return window.__bridgeResolve(id, '""')
          const dest = window.imageSavePath || ('content://saved/' + call[3])
          return window.__bridgeResolve(id, JSON.stringify(dest))
        }
        if (method === 'RevealImage') {
          const call = JSON.parse(args)
          window.revealCalls = window.revealCalls || []
          window.revealCalls.push(call)
          if (window.failReveal) return window.__bridgeReject(id, window.failReveal)
          return window.__bridgeResolve(id, 'null')
        }
        if (method === 'SaveZipExport') {
          window.zipArgs = JSON.parse(args)
          return window.__bridgeResolve(id, JSON.stringify('content://exports/document.zip'))
        }
        if (method === 'SaveHtmlExport' || method === 'SavePdfExport') {
          const call = JSON.parse(args)
          window.exportCalls = window.exportCalls || []
          window.exportCalls.push({ method, args: call })
          const failed = method === 'SaveHtmlExport' ? window.failHtmlExport : window.failPdfExport
          if (failed) {
            return window.__bridgeReject(id, window.exportFailMessage || (method === 'SaveHtmlExport'
              ? 'export-write-failed: disk full' : 'export-render-failed: edge failed'))
          }
          if (method === 'SaveHtmlExport' ? window.cancelHtmlExport : window.cancelPdfExport) {
            return window.__bridgeResolve(id, '""')
          }
          const dest = method === 'SaveHtmlExport'
            ? (window.htmlExportPath || ('content://exports/' + call[0].replace(/\.[^.]+$/, '') + '.html'))
            : (window.pdfExportPath || ('content://exports/' + call[0].replace(/\.[^.]+$/, '') + '.pdf'))
          const delay = Number(window.exportDelayMs || 0)
          if (delay > 0) setTimeout(() => window.__bridgeResolve(id, JSON.stringify(dest)), delay)
          else window.__bridgeResolve(id, JSON.stringify(dest))
          return
        }
        if (method === 'SetWorkspaceDocuments') window.pinned = JSON.parse(args)[2]
        if (method === 'ReadFileAt') {
          if (!window.firstPins) window.firstPins=window.pinned || []
          const path = JSON.parse(args)[0]
          const file = window.files && Object.prototype.hasOwnProperty.call(window.files, path)
            ? window.files[path]
            : window.previous
          return window.__bridgeResolve(id, JSON.stringify(file ?? null))
        }
        const replies = { GetRecents: window.recent || [], ListDrafts: [], GetStartupFile: '', OpenFile: window.file && { sha256: 'initial', ...window.file },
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
async function cancelPinch(selector) {
  const target = page.locator(selector)
  const transform = await target.evaluate(el => el.style.transform)
  await target.evaluate(el => {
    const fire = (type, id, x) => el.dispatchEvent(new PointerEvent(type, {
      pointerId: id, pointerType: 'touch', clientX: x, clientY: 300, bubbles: true,
    }))
    fire('pointerdown', 1, 135)
    fire('pointerdown', 2, 185)
    fire('pointermove', 2, 285)
    fire('pointercancel', 2, 285)
    fire('pointerup', 1, 135)
  })
  assert.equal(await target.evaluate(el => el.style.transform), transform)
}

const sha1 = value => createHash('sha1').update(value).digest('hex')

async function openTracked(name, content, opts = {}) {
  const path = opts.path || 'content://test/' + name
  const sha = opts.sha256 || 'sha-v1'
  const encoding = opts.encoding || 'utf-8'
  const newline = opts.newline || 'lf'
  await page.evaluate(({ file, baseline }) => {
    window.file = file
    window.fileStates = { ...(window.fileStates || {}), [file.path]: baseline }
    window.backups = window.backups || {}
  }, {
    file: { name, path, content, encoding, newline, sha256: sha },
    baseline: { exists: true, sha256: sha, size: content.length },
  })
  await click('打开')
  await page.locator('.path').filter({ hasText: name }).waitFor()
  await click('编辑')
  await editor().focus()
  return path
}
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

test('P0-01 draft failure is visible and retry writes the newest snapshot within two seconds', async () => {
  const key = sha1(await openTracked('retry.md', 'a'))
  await page.evaluate(() => { window.failDraft = true })
  await page.keyboard.press('Control+End')
  await page.keyboard.insertText('甲')
  await page.locator('.draft-error').waitFor({ timeout: 2000 })
  await page.keyboard.insertText('乙')
  await page.evaluate(() => { window.failDraft = false })
  await click('重试草稿')
  await page.waitForFunction(k => window.drafts?.[k] === 'a甲乙', key, { timeout: 2000 })
  await page.keyboard.insertText('丙')
  await page.waitForFunction(k => window.drafts?.[k] === 'a甲乙丙', key, { timeout: 2000 })
  assert.equal(await page.locator('.dirty-dot').count(), 1)
})

test('P0-02 late picker cannot replace edits made while waiting', async () => {
  await openTracked('first.md', 'original')
  await page.evaluate(() => { window.delayOpen = true; window.file = { path: 'other.md', content: 'late' } })
  await page.keyboard.press('Control+o')
  await page.waitForFunction(() => !!window.finishOpen)
  await editor().focus()
  await page.keyboard.press('Control+End')
  await page.keyboard.insertText('!')
  await page.evaluate(() => window.finishOpen())
  await page.waitForTimeout(100)
  assert.equal(await editor().innerText(), 'original!')
  assert.equal(await page.locator('.dirty-dot').count(), 1)
})

test('P0-01 continuous input flushes before five seconds without an idle gap', async () => {
  const key = sha1(await openTracked('持续.md', 'start'))
  await page.keyboard.press('Control+End')
  const start = Date.now()
  do {
    await page.keyboard.insertText('字')
    await page.waitForTimeout(250)
  } while (Date.now() - start < 4350)
  assert.match(await page.evaluate(k => window.drafts?.[k], key), /^start字+$/)
  await page.waitForFunction(k => window.drafts?.[k] === document.querySelector('.cm-content').innerText, key, { timeout: 2000 })
})

test('P0-01 ten slow writes with background flush and ten failures recover the latest edit', async () => {
  const key = sha1(await openTracked('slow.md', 'a'))
  const flush = () => page.evaluate(() => window.dispatchEvent(new Event('pagehide')))
  await page.keyboard.press('Control+End')
  for (let i = 0; i < 10; i++) {
    await page.evaluate(() => { window.finishDraft = null; window.delayDraft = true })
    await page.keyboard.insertText('b')
    await flush()
    await page.waitForFunction(() => !!window.finishDraft)
    await page.keyboard.insertText('c')
    await flush()
    await page.evaluate(() => window.finishDraft())
    await page.waitForFunction(k => window.drafts?.[k] === document.querySelector('.cm-content').innerText, key)
    await page.evaluate(() => { window.failDraft = true })
    await page.keyboard.insertText('d')
    await flush()
    await page.locator('.draft-error').waitFor()
    await page.evaluate(() => { window.failDraft = false })
    await click('重试草稿')
    await page.locator('.draft-error').waitFor({ state: 'hidden' })
    assert.equal(await page.evaluate(k => window.drafts[k], key), 'a' + 'bcd'.repeat(i + 1))
    await editor().focus()
    await page.keyboard.press('Control+End')
  }
})

test('P0-02 100 rapid same-name switches and a stale open response stay isolated', async () => {
  const paths = ['content://left/同名.md', 'content://right/同名.md']
  await page.evaluate(paths => {
    window.files = Object.fromEntries(paths.map((path, index) => [path, {
      path, name: '同名.md', content: '# 第' + index + '篇', encoding: 'utf-8',
      newline: index ? 'crlf' : 'lf', sha256: 'doc' + index,
    }]))
    window.file = { path: 'late', content: '迟到的结果' }
    window.delayOpen = true
  }, paths)
  await click('打开')
  await page.waitForFunction(() => !!window.finishOpen)
  for (let i = 0; i < 100; i++) {
    await page.evaluate(path => window.__bridgeEmit('mdview:open-path', JSON.stringify(path)), paths[i % 2])
    await page.waitForFunction(n => document.querySelector('.cm-content')?.textContent === '# 第' + n + '篇', i % 2)
  }
  await page.evaluate(() => window.finishOpen())
  await page.waitForFunction(() => document.querySelector('.preview h1')?.textContent.includes('第1篇'))
  await click('编辑')
  await editor().focus()
  await page.keyboard.press('Control+z')
  assert.equal(await editor().innerText(), '# 第1篇')
  await page.keyboard.insertText('末')
  await page.evaluate(() => window.dispatchEvent(new Event('pagehide')))
  await page.waitForFunction(k => window.drafts?.[k]?.includes('末'), sha1(paths[1]))
  assert.equal(await page.evaluate(k => window.drafts?.[k], sha1(paths[0])), undefined)
})

test('P0-01 ten cold starts restore only the last completed native snapshot', async () => {
  let expected = '恢复'
  const key = sha1('session')
  await page.addInitScript(() => {
    window.drafts = JSON.parse(localStorage.getItem('test-cold-drafts') || '{}')
  })
  await page.evaluate(data => localStorage.setItem('test-cold-drafts', JSON.stringify(data)), { [key]: expected })
  for (let i = 0; i < 10; i++) {
    await page.reload()
    const modal = page.locator('.draft-recovery')
    await modal.getByRole('button', { name: '恢复', exact: true }).click()
    await click('编辑')
    assert.equal(await editor().innerText(), expected)
    await editor().focus()
    await page.keyboard.press('Control+End')
    await page.keyboard.insertText(String(i))
    expected += i
    await page.evaluate(() => window.dispatchEvent(new Event('pagehide')))
    await page.waitForFunction(([key, expected]) => window.drafts[key] === expected, [key, expected])
    await page.evaluate(() => localStorage.setItem('test-cold-drafts', JSON.stringify(window.drafts)))
    await page.keyboard.insertText('尚未写入')
  }
})

test('P0-02 unnamed drafts do not overwrite a deferred legacy draft', async () => {
  await page.evaluate(() => { window.drafts = { untitled: 'older' } })
  await click('编辑')
  await editor().focus()
  await page.keyboard.insertText('最新')
  await page.evaluate(() => window.dispatchEvent(new Event('pagehide')))
  await page.waitForFunction(() => Object.values(window.drafts).includes('最新'))
  assert.equal(await page.evaluate(() => window.drafts.untitled), 'older')
})

test('P0-03 cancelled, unavailable and revoked workspaces leave the document usable', async () => {
  await openTracked('single.md', '原文')
  await page.keyboard.insertText('未保存')
  await click('更多')
  await click('工作区授权')
  await click('选择文件夹')
  assert.equal(await page.evaluate(() => window.listed), undefined)
  await page.evaluate(() => { window.tree = 'content://tree/test' })
  await click('选择文件夹')
  await page.getByText(/1 个 Markdown/).waitFor()
  assert.deepEqual(await page.evaluate(() => window.listed), ['content://tree/test', ''])
  for (const err of ['workspace-permission', 'workspace-unsupported', 'workspace-unavailable']) {
    await page.evaluate(e => { window.treeError = e }, err)
    await click('重新检查')
    await page.locator('.workspace-error').waitFor()
    assert.match(await page.locator('.workspace-error').innerText(), /单独打开/)
  }
  await click('完成')
  assert.equal(await editor().innerText(), '未保存原文')
  assert.equal(await page.locator('.dirty-dot').count(), 1)
})

async function workspace(width = 1280) {
  await page.setViewportSize({ width, height: 800 })
  await click('更多')
  await click('文档工作区')
  await page.locator('.workspace-pane').waitFor({ timeout: 1500 })
}
async function workspaceFiles(count) {
  await page.evaluate(count => {
    window.files = {}
    for (let i=0; i<count; i++) {
      const path = 'content://test/' + i
      window.files[path] = { path, name: '文档' + i + '.md', content: '# 标题' + i + '\n\n正文', sha256:'v1' }
    }
  }, count)
}
async function openNative(i) {
  await page.evaluate(i => window.__bridgeEmit('mdview:open-path', JSON.stringify('content://test/' + i)), i)
  await page.locator('.path').filter({ hasText: '文档' + i + '.md' }).waitFor()
}
test('workspace P1-01 lazy folders, quick path selection and workspace replacement', async () => {
  await workspace()
  await workspaceFiles(2)
  await page.evaluate(() => {
    window.tree = 'D:/论文'
    window.nodes = { '': [{ id:'子目录', name:'中文 子目录', directory:true }, { id:'content://test/0', name:'Paper.md', directory:false }],
      子目录: [{ id:'content://test/1', name:'Paper.md', directory:false }] }
  })
  await click('选择文件夹')
  await page.getByText('中文 子目录', {exact:true}).click()
  await page.waitForFunction(() => window.lists.length === 2)
  assert.deepEqual(await page.evaluate(() => window.lists), [['D:/论文',''], ['D:/论文','子目录']])
  await page.keyboard.press('Control+p')
  await page.getByLabel('搜索文件名或相对路径').fill('中文 子目录/pap')
  await page.locator('.quick-result').click()
  await page.locator('.path').filter({hasText:'文档1.md'}).waitFor()
  await page.evaluate(() => { window.tree='D:/新'; window.nodes={'':[]} })
  await click('选择文件夹')
  await page.keyboard.press('Control+p')
  await page.getByLabel('搜索文件名或相对路径').fill('paper')
  assert.equal(await page.locator('.quick-result').count(), 0)
})
test('workspace P1-02 a changed formula replaces its warm preview across tabs', async () => {
  await workspace()
  await workspaceFiles(2)
  await page.evaluate(() => { window.files['content://test/0'].content = '$x$\n\n'.repeat(20) })
  await openNative(0)
  await openNative(1)
  await openNative(0)
  assert.equal(await page.locator('.preview .katex').count(), 20)
  await click('编辑')
  await editor().focus()
  await page.keyboard.press('Control+a')
  await page.keyboard.insertText('$y$')
  await click('预览')
  await openNative(1)
  await openNative(0)
  assert.equal(await page.locator('.preview .katex').count(), 1)
  assert.match(await page.locator('.preview').textContent(), /y/)
})

test('workspace P1-02 dirty tabs, duplicate opens, undo and failed close', async () => {
  await workspace()
  await workspaceFiles(2)
  await openNative(0)
  await click('编辑')
  await editor().focus()
  await page.keyboard.press('Control+End')
  await page.keyboard.insertText('修改')
  await openNative(1)
  await openNative(0)
  assert.equal(await page.locator('.doc-tab').count(), 2)
  assert.match(await editor().innerText(), /修改/)
  await editor().focus()
  await page.keyboard.press('Control+z')
  assert.doesNotMatch(await editor().innerText(), /修改/)
  await page.keyboard.press('Control+Tab')
  await page.locator('.path').filter({hasText:'文档1.md'}).waitFor()
  await page.keyboard.press('Control+Shift+Tab')
  await page.locator('.path').filter({hasText:'文档0.md'}).waitFor()
  await page.keyboard.press('Control+w')
  await click('取消')
  await page.evaluate(() => { window.failSave=true; window.fileStates={'content://test/0':{exists:true,sha256:'v1'}} })
  await page.keyboard.press('Control+w')
  await click('保存并关闭')
  await page.locator('.save-error').waitFor()
  assert.equal(await page.locator('.doc-tab').count(),2)
  await page.keyboard.press('Control+w')
  await click('放弃修改')
  await page.locator('.path').filter({hasText:'文档1.md'}).waitFor()
})

test('workspace P1-03 session order, per-tab mode, missing file, opt-out and delayed draft recovery', async () => {
  await workspace()
  await workspaceFiles(3)
  for (const i of [0,1,2,0]) await openNative(i)
  await click('编辑')
  await page.addInitScript(() => {
    window.files = {}
    for (const i of [0,2]) {
      const path = 'content://test/' + i
      window.files[path] = { name: '文档'+i+'.md', content:'# 标题'+i, path, sha256:'v1' }
    }
    window.recent = [{id:'content://test/0', name:'文档0.md'}]
  })
  await page.reload()
  await page.locator('.mode-edit').waitFor()
  await page.getByText(/无法恢复/).waitFor()
  assert.deepEqual(await page.locator('.doc-tab button:first-child').allTextContents(), ['文档0.md','文档2.md'])
  await page.keyboard.press('Control+Tab')
  await page.locator('.mode-preview').waitFor()
  await click('工作区')
  await page.getByLabel('启动时恢复文档').uncheck()
  await page.addInitScript(() => { window.drafts={ untitled: '异常退出草稿' } })
  await page.reload()
  await page.locator('.draft-recovery').waitFor()
  await click('暂不')
  assert.doesNotMatch(await page.locator('.path').innerText(), /文档0/)
  assert.equal(await page.evaluate(() => localStorage.getItem('mdview.workspace.session')), null)
})

test('workspace P1-05 200 headings, nested fences, duplicate jump and per-tab folding', async () => {
  await workspace()
  await workspaceFiles(2)
  await page.evaluate(() => {
    const items = Array.from({length:200}, (_,i) => (i%10===0 ? '# 章节'+i : '## 同名标题')+'\n\n内容'+i+'\n'.repeat(2))
    window.files['content://test/0'].content = items.join('\n')+'\n~~~~\n```\n# 伪标题\n```\n~~~~'
  })
  await openNative(0)
  await click('大纲')
  assert.equal(await page.locator('.outline-item').count(), 200)
  await page.locator('.outline-arrow').first().click()
  assert.equal(await page.locator('.outline-item').count(), 20)
  await page.getByLabel('筛选标题').fill('同名')
  assert.equal(await page.locator('.outline-item').count(), 180)
  await page.locator('.outline-link').nth(90).click()
  await page.waitForFunction(() => document.querySelectorAll('.preview h2')[90].getBoundingClientRect().top < 200)
  await page.getByLabel('筛选标题').fill('')
  assert.equal(await page.locator('.outline-item').count(),20)
  await openNative(1)
  await openNative(0)
  assert.equal(await page.locator('.outline-item').count(),20)
})

for (const [width,count] of [[1280,10],[360,5]]) {
  test('workspace P1-02 loaded switch P95 on ' + width, async () => {
    await workspace(width)
    await workspaceFiles(count)
    for (let i=0;i<count;i++) await openNative(i)
    if (width===360) {
      await click('文档 · 5')
      assert.equal(await page.locator('.mobile-doc').count(),5)
      await page.locator('.mobile-doc button').first().click()
      await page.locator('.workspace-pane').waitFor({state:'hidden'})
    }
    const times = await page.evaluate(async count => {
      const times = []
      for (let i=1;i<=23;i++) {
        const start = performance.now()
        window.__bridgeEmit('mdview:open-path', JSON.stringify('content://test/' + (i % count)))
        do { await new Promise(requestAnimationFrame) }
        while (!document.querySelector('.preview h1')?.textContent.includes('标题'+(i%count)) && performance.now()-start < 1000)
        if (performance.now()-start>=1000) throw Error('switch timed out')
        if(i>3) times.push(performance.now()-start)
      }
      return times.sort((a,b)=>a-b)
    },count)
    console.log('switch', width, times[9], times[18])
    assert.ok(times[18] <= 200)
    assert.ok(await page.evaluate(() => document.body.scrollWidth <= innerWidth))
  })
}

test('workspace P1-04 1000 root entries and 5000 indexed paths', async () => {
  await workspace()
  await page.evaluate(() => {
    window.tree = 'D:/资料'
    const files = n => Array.from({length:n}, (_,i)=>({name:'Paper'+i+'.md', id:n+'-'+i, directory:false}))
    window.nodes = {'':[{id:'dir',name:'资料夹',directory:true}, ...files(999)],dir:files(4001)}
  })
  const start=Date.now()
  await click('选择文件夹')
  await page.locator('.tree-entry').first().waitFor()
  const first=Date.now()-start
  assert.ok(first<1000)
  assert.equal(await page.evaluate(()=>window.lists.length),1)
  await page.locator('.tree-entry').first().click()
  await page.keyboard.press('Control+p')
  await page.getByText(/5000 个结果/).waitFor()
  const times=await page.evaluate(async()=>{
    const field=document.querySelector('.quick input')
    const values=[]
    for(let i=0;i<23;i++){
      const start=performance.now()
      field.value='资料夹/pAPer'+(3000+i)
      field.dispatchEvent(new Event('input',{bubbles:true}))
      await new Promise(requestAnimationFrame)
      if(!document.querySelector('.quick-result')?.textContent.includes(String(3000+i))) throw Error('wrong result')
      if(i>=3)values.push(performance.now()-start)
    }
    return values.sort((a,b)=>a-b)
  })
  console.log('root',first,'search',times[9],times[18])
  assert.ok(times[18]<=150)
})

test('workspace P1-02 busy draft, background conflicts and safe save-as', async () => {
  await workspace()
  await workspaceFiles(2)
  await openNative(0)
  await click('编辑')
  await editor().focus()
  await page.evaluate(()=> { window.delayDraft = true })
  await page.keyboard.insertText('新')
  await page.evaluate(() => window.dispatchEvent(new Event('pagehide')))
  await page.waitForFunction(()=>!!window.finishDraft)
  await page.evaluate(()=>window.__bridgeEmit('mdview:open-path', JSON.stringify('content://test/1')))
  await page.waitForTimeout(70)
  await page.evaluate(()=>window.finishDraft())
  await page.locator('.path').filter({hasText:'文档1.md'}).waitFor({timeout:1300})
  await page.evaluate(()=>{window.savePath='content://test/0'})
  await click('另存为')
  await page.locator('.status').filter({hasText:'其他标签'}).waitFor()
  assert.equal(await page.evaluate(()=>window.saved), undefined)
  await page.evaluate(()=>{window.fileStates={'content://test/0':{exists:true,sha256:'outside'}}})
  await openNative(0)
  await click('保存')
  await page.getByRole('button',{name:'确认覆盖'}).waitFor()
  await click('取消')
  assert.match(await editor().innerText(), /新/)
})

test('workspace P1-03 restores paragraph, folds and the selected draft in its own tab', async () => {
  await workspace()
  const docs = [0,1].map(i => ({
    path:'content://test/'+i, name:'文档'+i+'.md', sha256:'v1',
    content: Array.from({length:70},(_,j)=>'# 大纲'+j+'\n\n## 章节'+j+'\n\n'+'正文'.repeat(50)).join('\n\n')
  }))
  const files=Object.fromEntries(docs.map(d=>[d.path,d]))
  await page.evaluate(files=>{window.files=files},files)
  await openNative(1)
  await openNative(0)
  await click('大纲')
  await page.locator('.outline-arrow').first().click()
  await page.locator('.preview h2').nth(32).evaluate(el=>el.scrollIntoView())
  await page.waitForTimeout(420)
  await page.addInitScript(({files,key})=>{window.files=files;window.drafts={[key]:'仅属于文档1'}},{files,key:sha1(docs[1].path)})
  await page.reload()
  await page.locator('.draft-recovery').waitFor()
  assert.equal(await page.locator('.outline-item').count(),70)
  assert.ok(await page.locator('.preview h2').nth(32).evaluate(el=>Math.abs(el.getBoundingClientRect().top-el.closest('.preview').getBoundingClientRect().top)<50))
  await click('恢复')
  await page.locator('.path').filter({hasText:'文档1.md'}).waitFor()
  assert.match(await editor().textContent(),/仅属于文档1/)
  assert.equal(await page.locator('.doc-tab').count(),2)
  await openNative(0)
  assert.doesNotMatch(await editor().textContent(),/仅属于文档1/)
})

test('workspace P1-02 same Android file opened through tree and picker stays in one tab',async()=>{
  await workspace()
  const path='content://test/tree/primary%3Aarea/document/primary%3Aarea%2Fpaper.md'
  await page.evaluate(path=>{
    window.files={[path]:{path,name:'paper.md',content:'原文',readonly:true}}
    window.__bridgeEmit('mdview:open-path',JSON.stringify(path))
  },path)
  await page.locator('.path').filter({hasText:'paper.md'}).waitFor()
  await page.evaluate(()=>window.__bridgeEmit('mdview:open-path',JSON.stringify('content://test/document/primary%3Aarea%2Fpaper.md')))
  await page.waitForTimeout(50)
  assert.equal(await page.locator('.doc-tab').count(),1)
  assert.doesNotMatch(await page.locator('.status').innerText(),/无法读取/)
})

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
  await dialog.getByLabel('正文字体').selectOption('serif')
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
  await dialog.getByLabel('正文字体').selectOption('kai')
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

test('v0.4.0 modified conflict cancels safely and save-as leaves the original untouched', async () => {
  await page.setViewportSize({ width: 1280, height: 800 })
  const path = await openTracked('冲突.md', '原始内容')
  await page.evaluate(p => {
    window.fileStates[p] = { exists: true, sha256: 'sha-v2-same-length', size: 4 }
    window.savePath = 'content://test/copy.md'
  }, path)
  await editor().focus()
  await page.keyboard.press('Control+End')
  await page.keyboard.insertText('本地修改')
  await click('保存')
  const modal = page.locator('.conflict-modal')
  await modal.waitFor()
  assert.match(await modal.innerText(), /外部/)
  await modal.getByRole('button', { name: '取消', exact: true }).click()
  assert.equal(await page.locator('.dirty-dot').count(), 1)
  assert.match(await editor().innerText(), /本地修改/)
  assert.equal(await page.evaluate(() => window.saved), undefined)

  await click('保存')
  await modal.waitFor()
  await modal.getByRole('button', { name: '另存为', exact: true }).click()
  await page.locator('.path').filter({ hasText: 'copy.md' }).waitFor()
  assert.deepEqual(await page.evaluate(() => window.saved), [
    'content://test/copy.md', '原始内容本地修改', 'utf-8', 'lf',
  ])
  assert.equal(await page.locator('.dirty-dot').count(), 0)
  assert.equal(await page.evaluate(p => window.fileStates[p].sha256, path), 'sha-v2-same-length')
})

test('v0.4.0 overwrite backs up external bytes first and refreshes the baseline', async () => {
  await page.setViewportSize({ width: 1280, height: 800 })
  const path = await openTracked('覆盖.md', 'AAAA')
  await editor().focus()
  await page.keyboard.press('Control+End')
  await page.keyboard.insertText('!')
  await page.evaluate(p => {
    window.fileStates[p] = { exists: true, sha256: 'external-v2', size: 4 }
    window.backupContents = { [p]: '外部内容' }
    window.afterSave = ([savedPath, content]) => {
      window.fileStates[savedPath] = { exists: true, sha256: 'hash:' + content, size: content.length }
    }
  }, path)
  await click('保存')
  const modal = page.locator('.conflict-modal')
  await modal.waitFor()
  await modal.getByRole('button', { name: '确认覆盖', exact: true }).click()
  await page.locator('.dirty-dot').waitFor({ state: 'hidden' })
  assert.deepEqual(await page.evaluate(() => window.saved), [path, 'AAAA!', 'utf-8', 'lf'])
  assert.deepEqual(await page.evaluate(() => window.opLog), ['backup:' + path, 'save:' + path])
  const backups = await page.evaluate(p => window.backups[p], path)
  assert.equal(backups.length, 1)
  assert.equal(backups[0].content, '外部内容')

  // The refreshed baseline makes the next unchanged-file save non-conflicting,
  // and auto-backup still snapshots the previous bytes first.
  await editor().focus()
  await page.keyboard.press('Control+End')
  await page.keyboard.insertText('?')
  await page.evaluate(() => { window.opLog = [] })
  await click('保存')
  await page.locator('.dirty-dot').waitFor({ state: 'hidden' })
  assert.equal(await page.locator('.conflict-modal').count(), 0)
  assert.deepEqual(await page.evaluate(() => window.opLog), ['backup:' + path, 'save:' + path])
})

test('v0.4.0 deleted and unreadable conflicts show specific reasons and keep edits', async () => {
  const path = await openTracked('删除.md', '原文')
  await editor().focus()
  await page.keyboard.insertText('改')
  await page.evaluate(p => {
    window.fileStates[p] = { exists: false, sha256: '', size: 0 }
  }, path)
  await click('保存')
  const modal = page.locator('.conflict-modal')
  await modal.waitFor()
  assert.match(await modal.innerText(), /删除/)
  await modal.getByRole('button', { name: '取消', exact: true }).click()
  assert.equal(await page.locator('.dirty-dot').count(), 1)
  assert.match(await editor().innerText(), /改/)

  await page.evaluate(p => {
    delete window.fileStates[p]
    window.fileStateErrors = { [p]: 'SecurityException: Permission Denial: read permission revoked' }
  }, path)
  await click('保存')
  await modal.waitFor()
  assert.match(await modal.innerText(), /权限/)
  await modal.getByRole('button', { name: '取消', exact: true }).click()
  assert.match(await editor().innerText(), /改/)
  assert.equal(await page.locator('.save-error').count(), 0)
})

test('v0.4.0 backup failure aborts overwrite and reports the reason with retry', async () => {
  const path = await openTracked('备份失败.md', '原文')
  await editor().focus()
  await page.keyboard.press('Control+End')
  await page.keyboard.insertText('!')
  await page.evaluate(() => {
    window.failBackup = 'permission denied'
    window.opLog = []
  })
  await click('保存')
  const errorBar = page.locator('.save-error')
  await errorBar.filter({ hasText: /自动备份失败/ }).waitFor()
  assert.match(await errorBar.innerText(), /权限/)
  assert.equal(await page.locator('.dirty-dot').count(), 1)
  assert.equal(await page.evaluate(() => window.saved), undefined)
  assert.deepEqual(await page.evaluate(() => window.opLog), ['backup:' + path])

  await page.evaluate(() => { window.failBackup = false })
  await click('重试')
  await page.locator('.dirty-dot').waitFor({ state: 'hidden' })
  assert.deepEqual(await page.evaluate(() => window.saved), [path, '原文!', 'utf-8', 'lf'])
})

test('v0.4.0 permission write failure keeps edits and allows save-as', async () => {
  const path = await openTracked('权限.md', '原文')
  await editor().focus()
  await page.keyboard.press('Control+End')
  await page.keyboard.insertText('新')
  await page.evaluate(() => {
    window.failSave = true
    window.failSaveMessage = 'write-failed: SecurityException: Permission Denial'
    window.savePath = 'content://test/新副本.md'
  })
  await click('保存')
  const errorBar = page.locator('.save-error')
  await errorBar.filter({ hasText: /权限/ }).waitFor()
  assert.equal(await page.locator('.dirty-dot').count(), 1)
  assert.match(await editor().innerText(), /新/)
  await page.evaluate(() => { window.failSave = false })
  await errorBar.getByRole('button', { name: '另存为', exact: true }).click()
  await page.locator('.path').filter({ hasText: '新副本.md' }).waitFor()
  assert.deepEqual(await page.evaluate(() => window.saved), [
    'content://test/新副本.md', '原文新', 'utf-8', 'lf',
  ])
  assert.equal(await page.locator('.dirty-dot').count(), 0)
  assert.equal(await page.evaluate(p => window.fileStates[p].sha256, path), 'sha-v1')
})

test('v0.4.0 backup dialog explains policy, persists toggle and disables pre-save snapshots', async () => {
  await page.setViewportSize({ width: 1280, height: 800 })
  const path = await openTracked('备份开关.md', '新的内容')
  await click('更多')
  await click('备份与恢复')
  const dialog = page.locator('.backup-dialog')
  await dialog.waitFor()
  const policy = await dialog.innerText()
  assert.match(policy, /触发时机/)
  assert.match(policy, /保留策略/)
  assert.match(policy, /最近 5 份/)
  const toggle = dialog.locator('input[type="checkbox"]')
  assert.equal(await toggle.isChecked(), true)
  await toggle.uncheck()
  assert.equal(await page.evaluate(() => localStorage.getItem('mdview.autoBackup')), '0')
  await dialog.getByRole('button', { name: '完成', exact: true }).click()

  await editor().focus()
  await page.keyboard.press('Control+End')
  await page.keyboard.insertText('!')
  await page.evaluate(() => { window.opLog = [] })
  await click('保存')
  await page.locator('.dirty-dot').waitFor({ state: 'hidden' })
  assert.deepEqual(await page.evaluate(() => window.saved), [path, '新的内容!', 'utf-8', 'lf'])
  assert.equal(await page.evaluate(() => (window.backupCalls || []).length), 0)

  await page.reload()
  await page.locator('.app').waitFor()
  await click('更多')
  await click('备份与恢复')
  await dialog.waitFor()
  assert.equal(await toggle.isChecked(), false)
  await toggle.check()
  assert.equal(await page.evaluate(() => localStorage.getItem('mdview.autoBackup')), '1')
  await dialog.getByRole('button', { name: '完成', exact: true }).click()
})

test('v0.4.0 backup restore loads editor only and preserves original encoding/newline', async () => {
  await page.setViewportSize({ width: 1280, height: 800 })
  const path = await openTracked('编码.md', '当前磁盘内容')
  await page.evaluate(p => {
    window.backups = {
      [p]: [
        { id: '1700000000002', createdAt: 1700000000002, size: 15, content: '旧版内容\r\n第二行', encoding: 'gb18030', newline: 'crlf' },
        { id: '1700000000001', createdAt: 1700000000001, size: 8, content: '更旧', encoding: 'gb18030', newline: 'crlf' },
      ],
    }
  }, path)
  await click('更多')
  await click('备份与恢复')
  const dialog = page.locator('.backup-dialog')
  await dialog.waitFor()
  const rows = dialog.locator('.backup-row')
  await rows.first().waitFor()
  assert.equal(await rows.count(), 2)
  assert.match(await rows.first().innerText(), /15 B/)
  await rows.first().getByRole('button', { name: '对比', exact: true }).click()
  await dialog.getByText('旧版内容', {exact:false}).first().waitFor()
  assert.match(await dialog.innerText(), /当前磁盘内容/)
  assert.equal(await page.evaluate(()=>window.saved),undefined)
  await dialog.getByRole('button',{name:'取消恢复'}).click()
  assert.match(await editor().innerText(), /当前磁盘内容/)
  await rows.first().getByRole('button',{name:'对比'}).click()
  await dialog.getByRole('button',{name:'确认恢复'}).click()
  await dialog.waitFor({ state: 'detached' })
  await page.locator('.status').filter({ hasText: '已载入备份' }).waitFor()
  assert.equal(await page.locator('.dirty-dot').count(), 1)
  assert.match(await editor().innerText(), /旧版内容/)
  assert.equal(await page.evaluate(() => window.saved), undefined)
  assert.equal(await page.evaluate(p => window.fileStates[p].sha256, path), 'sha-v1')
  await page.locator('.enc').filter({ hasText: 'GB18030' }).waitFor()
  await page.locator('.newline').filter({ hasText: 'CRLF' }).waitFor()
  await page.evaluate(p=>window.fileStates[p].sha256='changed',path)
  await click('保存')
  const conflict=page.locator('.conflict-modal')
  await conflict.getByRole('button',{name:'取消',exact:true}).click()
  assert.equal(await page.evaluate(()=>window.saved),undefined)

  await page.evaluate(p => {
    window.fileStates[p].sha256='sha-v1'
    window.afterSave = ([savedPath]) => {
      window.fileStates[savedPath] = { exists: true, sha256: 'sha-new', size: 12 }
    }
  }, path)
  await click('保存')
  await page.locator('.dirty-dot').waitFor({ state: 'hidden' })
  assert.deepEqual(await page.evaluate(() => window.saved), [path, '旧版内容\n第二行', 'gb18030', 'crlf'])
})

test('v0.4.0 draft recovery lists multiple drafts, previews and restores without cross-document overwrite', async () => {
  const pathA = 'content://test/A.md'
  const pathB = 'content://test/B.md'
  const keyA = sha1(pathA)
  const keyB = sha1(pathB)
  const files = {
    [pathA]: { name: 'A.md', path: pathA, content: 'A 磁盘原文', encoding: 'utf-8', newline: 'lf' },
    [pathB]: { name: 'B.md', path: pathB, content: 'B 磁盘原文', encoding: 'utf-8', newline: 'lf' },
  }
  const recents = [{ id: pathA, name: 'A.md' }, { id: pathB, name: 'B.md' }]
  await page.addInitScript(({ files, recent, drafts }) => {
    localStorage.setItem('mdview.autoBackup', '0')
    window.files = files
    window.previous = files[recent[0].id]
    window.recent = recent
    window.drafts = drafts
  }, {
    files,
    recent: recents,
    drafts: { [keyA]: 'A 文档草稿内容', [keyB]: 'B 文档草稿内容' },
  })
  await page.reload()
  await page.locator('.path').filter({ hasText: 'A.md' }).waitFor()
  const modal = page.locator('.draft-recovery')
  await modal.waitFor()
  await page.waitForFunction(() => document.querySelectorAll('.draft-item').length === 2)
  const items = modal.locator('.draft-item')
  assert.match(await modal.innerText(), /A\.md/)
  assert.match(await modal.innerText(), /B\.md/)
  await items.filter({ hasText: 'B.md' }).click()
  assert.match(await modal.locator('.draft-preview pre').innerText(), /B 文档草稿内容/)
  await modal.getByRole('button', { name: '恢复', exact: true }).click()
  await modal.waitFor({ state: 'detached' })
  await page.locator('.preview').filter({ hasText: 'B 文档草稿内容' }).waitFor()
  assert.match(await page.locator('.path').innerText(), /无标题|未标题/)
  assert.equal(await page.locator('.dirty-dot').count(), 1)
  assert.equal(await page.evaluate(() => window.saved), undefined)
  assert.equal(await page.evaluate(p => window.files[p].content, pathA), 'A 磁盘原文')
  assert.equal(await page.evaluate(p => window.files[p].content, pathB), 'B 磁盘原文')
})

test('v0.4.0 draft recovery discard clears only the selected draft and 暂不 keeps the rest', async () => {
  const keyOther = sha1('content://test/other.md')
  await page.addInitScript(({ keyOther }) => {
    window.files = {}
    window.recent = []
    window.drafts = { untitled: '无标题草稿内容', [keyOther]: '其他文档草稿内容' }
  }, { keyOther })
  await page.reload()
  const modal = page.locator('.draft-recovery')
  await modal.waitFor()
  await page.waitForFunction(() => document.querySelectorAll('.draft-item').length === 2)
  await modal.getByRole('button', { name: '放弃', exact: true }).click()
  await page.waitForFunction(() => document.querySelectorAll('.draft-item').length === 1)
  assert.equal(await page.evaluate(() => window.drafts.untitled), undefined)
  assert.equal(await page.evaluate(k => window.drafts[k], keyOther), '其他文档草稿内容')
  await modal.getByRole('button', { name: '暂不', exact: true }).click()
  await modal.waitFor({ state: 'detached' })
  assert.equal(await page.evaluate(k => window.drafts[k], keyOther), '其他文档草稿内容')
})

test('v0.4.0 saving a restored draft still detects external changes', async () => {
  const path = 'content://test/草稿文档.md'
  const key = sha1(path)
  const file = { name: '草稿文档.md', draftDigest:sha1('恢复后的草稿内容'), path, content: '磁盘原文', encoding: 'utf-8', newline: 'lf', sha256: 'sha-base' }
  await page.addInitScript(({ file, key }) => {
    window.files = { [file.path]: file }
    window.previous = file
    window.recent = [{ id: file.path, name: file.name }]
    window.drafts = { [key]: '恢复后的草稿内容' }
    localStorage.setItem('mdview.draftBase.'+key, JSON.stringify({baseline:'sha-base',content:file.draftDigest}))
    window.fileStates = { [file.path]: { exists: true, sha256: 'sha-base', size: 4 } }
  }, { file, key })
  await page.reload()
  const draftModal = page.locator('.draft-recovery')
  await draftModal.waitFor()
  await draftModal.getByRole('button', { name: '恢复', exact: true }).click()
  await draftModal.waitFor({ state: 'detached' })
  await page.locator('.path').filter({ hasText: '草稿文档.md' }).waitFor()
  await page.evaluate(p => {
    window.fileStates[p] = { exists: true, sha256: 'sha-external', size: 4 }
  }, path)
  await click('编辑')
  await click('保存')
  const conflict = page.locator('.conflict-modal')
  await conflict.waitFor()
  assert.match(await conflict.innerText(), /外部/)
  await conflict.getByRole('button', { name: '取消', exact: true }).click()
  assert.match(await editor().innerText(), /恢复后的草稿内容/)
  assert.equal(await page.evaluate(() => window.saved), undefined)

  // Once the external state matches the baseline again, saving succeeds and
  // clears the draft so a restart cannot prompt with stale content.
  await page.evaluate(p => {
    window.fileStates[p] = { exists: true, sha256: 'sha-base', size: 4 }
  }, path)
  await click('保存')
  await page.locator('.dirty-dot').waitFor({ state: 'hidden' })
  assert.deepEqual(await page.evaluate(() => window.saved), [path, '恢复后的草稿内容', 'utf-8', 'lf'])
  assert.equal(await page.evaluate(k => window.drafts[k], key), undefined)
})

// ---- v0.4.0 P1-01 immersive reading ----------------------------------------

test('v0.4.0 P1 immersive desktop F11 hides chrome, hover shows toolbar, Esc restores layout and position', async () => {
  await page.setViewportSize({ width: 1280, height: 800 })
  const content = Array.from({ length: 32 }, (_, i) =>
    `## 第${i}节\n\n${'清晨的阳光落在海面上，正文用于验证沉浸阅读进度与章节定位。'.repeat(8)}`).join('\n\n')
  await openPreview('沉浸.md', content)
  await click('分屏')
  await page.locator('.preview h2').first().waitFor()
  await click('大纲')
  await page.locator('.outline').waitFor()
  const heading = page.getByRole('heading', { name: '第16节' })
  await heading.evaluate(el => el.scrollIntoView())
  await page.waitForFunction(() => document.querySelector('.preview').scrollTop > 200)
  await page.waitForFunction(() => document.querySelector('.outline-item.active')?.textContent?.includes('第16节'))
  const before = await page.locator('.preview').evaluate(el => ({
    top: el.scrollTop,
    rect: [...el.querySelectorAll('h2')].find(h => h.textContent === '第16节').getBoundingClientRect().top -
      el.getBoundingClientRect().top,
  }))

  await page.keyboard.press('F11')
  await page.locator('.app.immersive').waitFor()
  assert.deepEqual((await page.evaluate(() => window.immersiveCalls)).at(-1), [true, false])
  assert.equal(await page.locator('.toolbar').isVisible(), false)
  assert.equal(await page.locator('.statusline').isVisible(), false)
  assert.equal(await page.locator('.outline').count(), 0)
  const hud = page.locator('.reading-hud')
  await hud.waitFor()
  assert.match(await hud.innerText(), /第16节/)
  assert.match(await hud.innerText(), /\d+%/)
  assert.match(await hud.innerText(), /约 \d+ 分钟/)
  const percent = Number((await hud.locator('.reading-hud-progress').innerText()).replace('%', ''))
  assert.ok(percent > 0 && percent < 100, `unexpected middle progress ${percent}`)
  await page.waitForFunction(h => {
    const pv = document.querySelector('.preview')
    const h2 = [...pv.querySelectorAll('h2')].find(x => x.textContent === '第16节')
    return h2 && Math.abs(h2.getBoundingClientRect().top - pv.getBoundingClientRect().top - h.rect) < 6
  }, before)
  assert.ok(await page.locator('.immersive-progress .progress-bar').evaluate(el => parseFloat(el.style.width) > 0))
  // Mouse to the top reveals the overlay toolbar; the outline stays reachable.
  await page.mouse.move(200, 8)
  await page.locator('.toolbar').waitFor({ state: 'visible' })
  assert.equal((await page.locator('.toolbar').boundingBox()).y, 0)
  await click('大纲')
  await page.locator('.outline').waitFor()
  // Esc closes the outline first, then exits immersive reading.
  await page.keyboard.press('Escape')
  await page.locator('.outline').waitFor({ state: 'detached' })
  assert.equal(await page.locator('.app.immersive').count(), 1)
  await click('大纲')
  await page.locator('.outline').waitFor()
  await page.keyboard.press('Escape')
  await page.locator('.outline').waitFor({ state: 'detached' })
  await page.keyboard.press('Escape')
  await page.locator('.app.immersive').waitFor({ state: 'detached' })
  assert.deepEqual((await page.evaluate(() => window.immersiveCalls)).at(-1), [false, false])
  assert.equal(await page.locator('.main.mode-split').count(), 1)
  await page.locator('.outline').waitFor()
  await page.waitForFunction(h => {
    const pv = document.querySelector('.preview')
    const h2 = [...pv.querySelectorAll('h2')].find(x => x.textContent === '第16节')
    return h2 && Math.abs(h2.getBoundingClientRect().top - pv.getBoundingClientRect().top - h.rect) < 6
  }, before)
})

test('v0.4.0 P1 immersive phone tap toggles toolbar, back closes layers then exits, metrics and preferences persist', async () => {
  const content = Array.from({ length: 28 }, (_, i) =>
    `## 第${i}节\n\n${'海风穿过清晨的窗口，阅读进度随之变化。'.repeat(10)}`).join('\n\n')
  await openPreview('手机沉浸.md', content)
  // Reading preferences persist and drive the progress bar visibility + keep-awake flag.
  await click('更多')
  await click('阅读设置')
  const settings = page.locator('.reading-settings')
  await settings.waitFor()
  await settings.locator('input[aria-label="沉浸阅读时屏幕常亮"]').check()
  await settings.locator('input[aria-label="显示阅读进度条"]').uncheck()
  await settings.getByRole('button', { name: '完成' }).click()
  const prefs = await page.evaluate(() => localStorage.getItem('mdview.immersivePrefs'))
  assert.match(prefs, /"keepAwake":true/)
  assert.match(prefs, /"showProgressBar":false/)
  assert.equal(await page.locator('.progress-track').count(), 0)
  // Enter Android immersive reading from 更多.
  await click('更多')
  await click('沉浸阅读')
  await page.locator('.app.immersive').waitFor()
  assert.deepEqual((await page.evaluate(() => window.immersiveCalls)).at(-1), [true, true])
  assert.equal(await page.locator('.immersive-progress').count(), 0)
  assert.equal(await page.locator('.toolbar').isVisible(), false)
  const hud = page.locator('.reading-hud')
  await hud.waitFor()
  assert.match(await hud.innerText(), /第0节/)
  assert.match(await hud.innerText(), /0%/)
  assert.match(await hud.innerText(), /约 \d+ 分钟/)
  // Quick outline entry on the HUD opens the overlay drawer on phones.
  await page.locator('.reading-hud-outline').click()
  await page.locator('.outline-drawer').waitFor()
  await page.locator('.outline-mask').click({ position: { x: 10, y: 10 } })
  await page.locator('.outline-drawer').waitFor({ state: 'detached' })
  // Tap blank preview padding shows toolbar; tapping again hides it.
  await page.locator('.preview').click({ position: { x: 4, y: 300 } })
  await page.locator('.toolbar').waitFor({ state: 'visible' })
  await page.locator('.preview').click({ position: { x: 4, y: 300 } })
  await page.locator('.toolbar').waitFor({ state: 'hidden' })
  // Scroll to the end: 100% and 已读完.
  await page.locator('.preview').evaluate(el => { el.scrollTop = el.scrollHeight })
  await page.waitForFunction(() => document.querySelector('.reading-hud-progress')?.textContent === '100%')
  assert.match(await hud.innerText(), /已读完/)
  // Back closes the top overlay first (menu), then exits immersive mode.
  await page.locator('.preview').click({ position: { x: 4, y: 300 } })
  await click('更多')
  await page.locator('.overflow-menu').waitFor()
  assert.equal(await page.evaluate(() => window.dispatchEvent(new Event('mdview:back', { cancelable: true }))), false)
  assert.equal(await page.locator('.overflow-menu').count(), 0)
  assert.equal(await page.locator('.app.immersive').count(), 1)
  assert.equal(await page.evaluate(() => window.dispatchEvent(new Event('mdview:back', { cancelable: true }))), false)
  await page.locator('.app.immersive').waitFor({ state: 'detached' })
  assert.deepEqual((await page.evaluate(() => window.immersiveCalls)).at(-1), [false, true])
  // Preferences survive a reload.
  await page.reload()
  await page.locator('.app').waitFor()
  await click('更多')
  await click('阅读设置')
  await settings.waitFor()
  assert.equal(await settings.locator('input[aria-label="沉浸阅读时屏幕常亮"]').isChecked(), true)
  assert.equal(await settings.locator('input[aria-label="显示阅读进度条"]').isChecked(), false)
})

test('v0.4.0 P1 immersive short and empty documents report sensible metrics and taps on interactive content do not toggle', async () => {
  await page.evaluate(b64 => {
    window.imageResults = { 'images/one.png': { mime: 'image/png', b64, size: 68 } }
  }, PNG_1PX)
  await openPreview('链接公式图.md', '# 标题\n\n[外部链接](https://example.com)\n\n正文 $x^2$ 结束\n\n![图](images/one.png)')
  await page.waitForFunction(() => {
    const img = document.querySelector('.preview img')
    return img && !img.dataset.lazy && img.complete && img.naturalWidth > 0
  })
  await click('更多')
  await click('沉浸阅读')
  await page.locator('.app.immersive').waitFor()
  assert.match(await page.locator('.reading-hud').innerText(), /100%/)
  assert.match(await page.locator('.reading-hud').innerText(), /已读完/)
  await page.locator('.preview').click({ position: { x: 4, y: 300 } })
  await page.locator('.toolbar').waitFor({ state: 'visible' })
  // Selecting text by dragging must not toggle the toolbar.
  const para = page.locator('.preview p').filter({ hasText: '正文' })
  const pbox = await para.boundingBox()
  await page.mouse.move(pbox.x + 5, pbox.y + pbox.height / 2)
  await page.mouse.down()
  await page.mouse.move(pbox.x + pbox.width - 5, pbox.y + pbox.height / 2, { steps: 5 })
  await page.mouse.up()
  assert.ok((await page.evaluate(() => window.getSelection().toString())).length > 0)
  assert.equal(await page.locator('.toolbar').isVisible(), true)
  await page.evaluate(() => window.getSelection()?.removeAllRanges())
  // Clicking a link, formula or image must not hide the toolbar or toggle chrome.
  await page.locator('.preview a').click()
  await page.locator('.preview .md-math').first().click()
  await page.locator('.math-viewer').waitFor()
  await page.keyboard.press('Escape')
  await page.locator('.math-viewer').waitFor({ state: 'detached' })
  assert.equal(await page.locator('.toolbar').isVisible(), true)
  await page.locator('.preview img').click()
  await page.locator('.img-lightbox').waitFor()
  await page.keyboard.press('Escape')
  await page.locator('.img-lightbox').waitFor({ state: 'detached' })
  assert.equal(await page.locator('.toolbar').isVisible(), true)
  await page.keyboard.press('Escape')
  await page.locator('.app.immersive').waitFor({ state: 'detached' })
  // Empty document reports 0% and no estimate.
  await openPreview('空.md', '')
  await click('更多')
  await click('沉浸阅读')
  await page.locator('.app.immersive').waitFor()
  const hudText = await page.locator('.reading-hud').innerText()
  assert.match(hudText, /0%/)
  assert.match(hudText, /—/)
  assert.match(hudText, /正文/)
})

// ---- v0.4.0 P1-02 math formula viewer --------------------------------------

test('v0.4.0 P1 formula viewer opens inline/display, zooms, pans, resets, copies exact LaTeX and keeps scroll', async () => {
  await page.setViewportSize({ width: 1280, height: 800 })
  const blockLatex = String.raw`\begin{aligned}
a &= \frac{1}{2} \\
b &= \sqrt{x^2 + y^2}
\end{aligned}`
  const wideLatex = Array.from({ length: 14 }, (_, i) => String.raw`\alpha_{${i}} x_{${i}} + \beta_{${i}} y_{${i}}`).join(' + ')
  const filler = Array.from({ length: 18 }, (_, i) => `段落 ${i}: ${'文字内容用于滚动位置验证。'.repeat(8)}`).join('\n\n')
  const content = `# 公式\n\n行内公式 $E = mc^2$。\n\n$$\n${blockLatex}\n$$\n\n${filler}\n\n$$\n${wideLatex}\n$$\n\n结尾段落`
  await openPreview('公式.md', content)
  await page.locator('.preview .md-math-inline').first().waitFor()
  await page.locator('.preview .md-math-block').first().waitFor()
  assert.equal(await page.locator('.preview .katex-error').count(), 0)

  // Inline formula: click opens viewer with the exact source.
  await page.locator('.preview .md-math-inline').first().click()
  await page.locator('.math-viewer').waitFor()
  await page.locator('.math-viewer-bar').getByRole('button', { name: '源码', exact: true }).click()
  assert.equal((await page.locator('.math-viewer-source pre').innerText()).trim(), 'E = mc^2')
  await page.keyboard.press('Escape')
  await page.locator('.math-viewer').waitFor({ state: 'detached' })

  // Block formula in the middle: scroll before opening and verify scroll returns unchanged.
  const block = page.locator('.preview .md-math-block').first()
  await block.scrollIntoViewIfNeeded()
  await block.evaluate(el => el.scrollIntoView({ block: 'center' }))
  const scrollBefore = await page.locator('.preview').evaluate(el => el.scrollTop)
  const expected = await block.evaluate(el => decodeURIComponent(el.dataset.mathSrc))
  assert.ok(expected.includes('\\begin{aligned}'), 'backslashes must be preserved')
  assert.ok(expected.includes('\n'), 'newlines must be preserved')
  assert.ok(expected.includes('\\frac{1}{2}'))
  await block.click()
  await page.locator('.math-viewer').waitFor()
  assert.match(await page.locator('.math-viewer-pct').innerText(), /\d+%/)
  const initialPct = parseInt(await page.locator('.math-viewer-pct').innerText(), 10)
  // Source toggle shows the exact preserved LaTeX and copy uses the same string.
  await page.locator('.math-viewer-bar').getByRole('button', { name: '源码', exact: true }).click()
  assert.equal(await page.locator('.math-viewer-source pre').innerText(), expected)
  await page.evaluate(() => {
    window.copiedText = null
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: { writeText: async (text) => { window.copiedText = text } },
    })
  })
  await page.locator('.math-viewer-bar').getByRole('button', { name: '复制源码' }).click()
  await page.locator('.math-viewer-copy-status').filter({ hasText: '已复制' }).waitFor()
  assert.equal(await page.evaluate(() => window.copiedText), expected)
  // Copy failure is surfaced clearly.
  await page.evaluate(() => {
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: { writeText: async () => { throw new Error('denied') } },
    })
  })
  await page.locator('.math-viewer-bar').getByRole('button', { name: '复制源码' }).click()
  await page.locator('.math-viewer-copy-status').filter({ hasText: '复制失败' }).waitFor()
  // Wheel zoom in, drag pan while zoomed, then reset to default.
  const stage = page.locator('.math-viewer-stage')
  const box = await stage.boundingBox()
  const cx = box.x + box.width / 2
  const cy = box.y + box.height / 2
  await page.mouse.move(cx, cy)
  await page.mouse.wheel(0, -400)
  await page.waitForFunction(p => parseInt(document.querySelector('.math-viewer-pct').textContent, 10) > p, initialPct)
  await page.mouse.down()
  await page.mouse.move(cx + 80, cy + 40, { steps: 4 })
  await page.mouse.up()
  const zoomedTransform = await page.locator('.math-viewer-content').evaluate(el => el.style.transform)
  assert.match(zoomedTransform, /translate\(-?[\d.]+px, -?[\d.]+px\)/)
  await page.locator('.math-viewer-bar').getByRole('button', { name: '重置' }).click()
  assert.equal(parseInt(await page.locator('.math-viewer-pct').innerText(), 10), initialPct)
  await page.mouse.dblclick(cx, cy)
  await page.waitForFunction(p => parseInt(document.querySelector('.math-viewer-pct').textContent, 10) > p, initialPct)
  await page.mouse.dblclick(cx, cy)
  assert.equal(parseInt(await page.locator('.math-viewer-pct').innerText(), 10), initialPct)
  await page.keyboard.press('Escape')
  await page.locator('.math-viewer').waitFor({ state: 'detached' })
  assert.equal(await page.locator('.preview').evaluate(el => el.scrollTop), scrollBefore)
})

test('v0.4.0 P1 formula errors show clear message, locate source, keep other formulas and adapt themes', async () => {
  await page.setViewportSize({ width: 1280, height: 800 })
  const bad = String.raw`\frac{1}{`
  const content = `# 错误公式\n\n正常 $a+b$ 行内。\n\n$$\n${bad}\n$$\n\n另一个正常公式 $c+d$。\n\n$$\n\\notacommand{x}\n$$`
  await openPreview('错误公式.md', content)
  await page.locator('.preview .katex').first().waitFor()
  assert.equal(await page.locator('.preview .md-math-error').count(), 2)
  assert.ok((await page.locator('.preview .katex').count()) >= 2, 'good formulas still render')
  const errorEl = page.locator('.preview .md-math-error').first()
  assert.match(await errorEl.innerText(), /公式渲染失败/)
  const badExpected = await errorEl.evaluate(el => decodeURIComponent(el.dataset.mathSrc))
  await errorEl.click()
  const viewer = page.locator('.math-viewer')
  await viewer.waitFor()
  assert.match(await viewer.innerText(), /公式渲染失败/)
  assert.match(await viewer.locator('.math-viewer-error-text').innerText(), /Parse error|Undefined control sequence|Unexpected|Expected/i)
  assert.equal(await viewer.locator('.math-viewer-source pre').innerText(), badExpected)
  // Light + dark theme readability: viewer background and formula color follow the app theme.
  const lightColors = await viewer.evaluate(el => {
    const style = getComputedStyle(el)
    return { bg: style.backgroundColor, fg: getComputedStyle(el.querySelector('.math-viewer-error-title')).color }
  })
  assert.ok(lightColors.bg !== 'rgba(0, 0, 0, 0)')
  await viewer.getByRole('button', { name: '定位源码' }).click()
  await viewer.waitFor({ state: 'detached' })
  await page.locator('.main.mode-edit').waitFor()
  await page.waitForFunction(() => window.getSelection().toString().includes('\\frac{1}{'))
  assert.match(await page.locator('.status').innerText(), /已定位到公式源码/)

  // Dark theme formula viewer.
  await click('暗色')
  await page.locator('.app.dark').waitFor()
  await click('预览')
  await page.locator('.preview .md-math').first().click()
  await page.locator('.math-viewer').waitFor()
  const darkColors = await page.locator('.math-viewer').evaluate(el => {
    const style = getComputedStyle(el)
    return { bg: style.backgroundColor, fg: getComputedStyle(el.querySelector('.math-viewer-formula')).color }
  })
  assert.notEqual(darkColors.bg, lightColors.bg)
  assert.notEqual(darkColors.fg, darkColors.bg)
  await page.keyboard.press('Escape')
  await page.locator('.math-viewer').waitFor({ state: 'detached' })
})

test('v0.4.0 P1 formula touch pinch/double-tap, drag pan, buttons reachable and no wide overflow at 320px', async () => {
  await page.setViewportSize({ width: 320, height: 640 })
  const wide = Array.from({ length: 14 }, (_, i) => String.raw`k_{${i}} x^{${i}}`).join(' + ')
  await openPreview('窄公式.md', `# 标题\n\n行内 $a+b$。\n\n$$\n${wide}\n$$\n\n${'正文'.repeat(40)}`)
  await page.locator('.preview .md-math-block').waitFor()
  assert.equal(await page.locator('.preview').evaluate(el => el.scrollWidth === el.clientWidth), true)
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), 320)
  await page.locator('.preview .md-math-block').click()
  await page.locator('.math-viewer').waitFor()
  const buttons = await page.locator('.math-viewer button:visible').evaluateAll(els => els.map(el => el.getBoundingClientRect()))
  assert.ok(buttons.length >= 4)
  assert.ok(buttons.every(b => b.left >= 0 && b.right <= 320), 'viewer buttons fit in 320px')
  assert.ok(buttons.every(b => b.width >= 44 && b.height >= 44), 'touch targets are >= 44px')
  const stage = page.locator('.math-viewer-stage')
  const box = await stage.boundingBox()
  const cx = box.x + box.width / 2
  const cy = box.y + box.height / 2
  await cancelPinch('.math-viewer-content')
  // Pinch out with two synthetic touch pointers zooms in.
  const before = parseInt(await page.locator('.math-viewer-pct').innerText(), 10)
  await page.evaluate(() => {
    const el = document.querySelector('.math-viewer-stage')
    const fire = (type, id, x, y) => el.dispatchEvent(new PointerEvent(type, {
      pointerId: id, pointerType: 'touch', clientX: x, clientY: y, bubbles: true, cancelable: true, isPrimary: id === 1,
    }))
    fire('pointerdown', 1, 130, 400)
    fire('pointerdown', 2, 190, 400)
    fire('pointermove', 1, 80, 400)
    fire('pointermove', 2, 240, 400)
    fire('pointerup', 1, 80, 400)
    fire('pointerup', 2, 240, 400)
  })
  await page.waitForFunction(b => parseInt(document.querySelector('.math-viewer-pct').textContent, 10) > b, before)
  // Drag while zoomed moves the formula (pan).
  await page.evaluate(() => {
    const el = document.querySelector('.math-viewer-stage')
    const fire = (type, id, x, y) => el.dispatchEvent(new PointerEvent(type, {
      pointerId: id, pointerType: 'touch', clientX: x, clientY: y, bubbles: true, cancelable: true, isPrimary: true,
    }))
    fire('pointerdown', 3, 160, 320)
    fire('pointermove', 3, 90, 300)
    fire('pointerup', 3, 90, 300)
  })
  const moved = await page.locator('.math-viewer-content').evaluate(el => el.style.transform)
  assert.notEqual(moved, 'translate(0px, 0px) scale(1)')
  // Double tap toggles back to the default fit scale.
  await page.evaluate(() => {
    const el = document.querySelector('.math-viewer-stage')
    const fire = (type, x, y) => el.dispatchEvent(new PointerEvent(type, {
      pointerId: 4, pointerType: 'touch', clientX: x, clientY: y, bubbles: true, cancelable: true, isPrimary: true,
    }))
    for (let i = 0; i < 2; i++) {
      fire('pointerdown', 200, 300)
      fire('pointerup', 200, 300)
    }
  })
  await page.waitForFunction(b => parseInt(document.querySelector('.math-viewer-pct').textContent, 10) <= b, before * 1.2)
  await page.keyboard.press('Escape')
  await page.locator('.math-viewer').waitFor({ state: 'detached' })
})

// ---- v0.4.0 P1-03 image gallery viewer -------------------------------------

test('v0.4.0 P1 image gallery navigates in order with duplicates, metadata, rotation, copy/save/reveal and missing image', async () => {
  await page.setViewportSize({ width: 1280, height: 800 })
  const smallSvg = Buffer.from(
    '<svg xmlns="http://www.w3.org/2000/svg" width="32" height="16"><rect width="32" height="16" fill="#e33"/></svg>',
  ).toString('base64')
  await page.evaluate(({ big, png, small }) => {
    window.imageResults = {
      'images/a.svg': { mime: 'image/svg+xml', b64: big, size: 12345 },
      'images/b.png': { mime: 'image/png', b64: png, size: 68 },
      'images/c.svg': { mime: 'image/svg+xml', b64: small, size: 100 },
      'images/missing.png': { error: 'image-missing: images/missing.png' },
    }
  }, { big: SVG_LARGE_B64, png: PNG_1PX, small: smallSvg })
  const filler = Array.from({ length: 12 }, (_, i) => `段落 ${i}\n\n${'文字'.repeat(30)}`).join('\n\n')
  const content = `# 图集\n\n${filler}\n\n![A1](images/a.svg)\n\n![B](images/b.png)\n\n![A2](images/a.svg)\n\n![Missing](images/missing.png)\n\n${filler}`
  await openPreview('图册.md', content)
  const firstImg = page.locator('.preview img').first()
  await firstImg.scrollIntoViewIfNeeded()
  await page.waitForFunction(() => {
    const img = document.querySelector('.preview img')
    return img && !img.dataset.lazy && img.complete && img.naturalWidth === 1600
  })
  const scrollBefore = await page.locator('.preview').evaluate(el => el.scrollTop)
  const requestsBefore = await page.evaluate(() => (window.imageRequests || []).length)
  await firstImg.evaluate(el => el.click())
  const viewer = page.locator('.img-lightbox')
  await viewer.waitFor()
  await page.waitForFunction(() => {
    const img = document.querySelector('.img-lightbox-img')
    return img && img.complete && img.naturalWidth === 1600
  })
  const bar = viewer.locator('.img-lightbox-bar')
  assert.match(await viewer.locator('.img-lightbox-info').innerText(), /1 \/ 4/)
  assert.match(await viewer.locator('.img-lightbox-info').innerText(), /1600 × 1200/)
  assert.match(await viewer.locator('.img-lightbox-info').innerText(), /12\.1 KB/)
  assert.equal(await bar.getByRole('button', { name: '上一张' }).isDisabled(), true)
  // Opening the viewer did not prefetch the rest of the article's images.
  await page.waitForTimeout(100)
  const requestsAfterOpen = await page.evaluate(() => (window.imageRequests || []).length)
  assert.equal(requestsAfterOpen, requestsBefore)
  // Swipe with buttons / arrows: 1 -> 2 -> 3 (duplicate) -> 4 (missing).
  await page.keyboard.press('ArrowRight')
  await page.waitForFunction(() => document.querySelector('.img-lightbox-info')?.textContent.includes('2 / 4'))
  await page.waitForFunction(() => {
    const img = document.querySelector('.img-lightbox-img')
    return img && img.complete && img.naturalWidth === 1
  })
  assert.match(await viewer.locator('.img-lightbox-info').innerText(), /1 × 1/)
  assert.match(await viewer.locator('.img-lightbox-info').innerText(), /68 B/)
  const requestsAtB = await page.evaluate(() => (window.imageRequests || []).length)
  await bar.getByRole('button', { name: '下一张' }).click()
  await page.waitForFunction(() => document.querySelector('.img-lightbox-info')?.textContent.includes('3 / 4'))
  await page.waitForFunction(() => {
    const img = document.querySelector('.img-lightbox-img')
    return img && img.complete && img.naturalWidth === 1600
  })
  const requestsAfterDuplicate = await page.evaluate(() => (window.imageRequests || []).length)
  assert.equal(requestsAfterDuplicate, requestsAtB, 'duplicate reference reuses the image cache')
  // Rotation is view-only for the current image.
  await bar.getByRole('button', { name: '顺时针旋转' }).click()
  assert.match(await page.locator('.img-lightbox-img').evaluate(el => el.style.transform), /rotate\(90deg\)/)
  await bar.getByRole('button', { name: '逆时针旋转' }).click()
  assert.match(await page.locator('.img-lightbox-img').evaluate(el => el.style.transform), /rotate\(0deg\)/)
  // Switching images resets zoom/rotation, and missing images show a recoverable state.
  await page.keyboard.press('ArrowRight')
  await page.waitForFunction(() => document.querySelector('.img-lightbox-info')?.textContent.includes('4 / 4'))
  await page.locator('.img-lightbox-state').filter({ hasText: '图片文件缺失' }).waitFor()
  assert.equal(await bar.getByRole('button', { name: '下一张' }).isDisabled(), true)
  // Retrying after restoring the missing file loads it in place.
  await page.evaluate(png => {
    window.imageResults['images/missing.png'] = { mime: 'image/png', b64: png, size: 68 }
  }, PNG_1PX)
  await page.locator('.img-lightbox-state').getByRole('button', { name: '重试' }).click()
  await page.waitForFunction(() => {
    const img = document.querySelector('.img-lightbox-img')
    return img && img.complete && img.naturalWidth === 1
  })
  await bar.getByRole('button', { name: '上一张' }).click()
  await page.waitForFunction(() => document.querySelector('.img-lightbox-info')?.textContent.includes('3 / 4'))
  await page.waitForFunction(() => {
    const img = document.querySelector('.img-lightbox-img')
    return img && img.complete && img.naturalWidth === 1600
  })
  assert.match(await page.locator('.img-lightbox-img').evaluate(el => el.style.transform), /rotate\(0deg\)/)
  assert.match(await page.locator('.img-lightbox-img').evaluate(el => el.style.transform), /scale\(1\)/)
  // Copy image: success and denial feedback via the status bar.
  await page.evaluate(() => {
    const fetch = window.fetch
    window.copyFetches = 0
    window.fetch = (...args) => {
      if (String(args[0]).startsWith('data:image/')) window.copyFetches++
      return fetch(...args)
    }
    window.copyItems = []
    window.ClipboardItem = class { constructor(items) { this.items = items } }
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: { write: async (items) => { window.copyItems = items } },
    })
  })
  await bar.getByRole('button', { name: '复制', exact: true }).click()
  await page.locator('.status').filter({ hasText: '已复制图片' }).waitFor()
  assert.equal(await page.evaluate(() => window.copyItems[0].items['image/png'].type), 'image/png')
  assert.equal(await page.evaluate(() => window.copyItems.length), 1)
  assert.equal(await page.evaluate(() => window.copyFetches), 0)
  // Simulate an idle encoder that never invokes its callback.
  await page.evaluate(() => {
    window.copyItems = []
    window.savedEncoder = HTMLCanvasElement.prototype.toBlob
    HTMLCanvasElement.prototype.toBlob = () => {}
  })
  await bar.getByRole('button', { name: '复制', exact: true }).click()
  await page.waitForFunction(() => window.copyItems.length === 1)
  assert.deepEqual(await page.evaluate(async () => {
    HTMLCanvasElement.prototype.toBlob = window.savedEncoder
    const bitmap = await createImageBitmap(window.copyItems[0].items['image/png'])
    return [bitmap.width, bitmap.height]
  }), [1600, 1200])
  await page.evaluate(() => {
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: { write: async () => { throw new Error('denied') } },
    })
  })
  await bar.getByRole('button', { name: '复制', exact: true }).click()
  await page.locator('.status').filter({ hasText: '复制失败' }).waitFor()
  // Save image as: success, cancel, permission failure and write failure.
  await bar.getByRole('button', { name: '另存为', exact: true }).click()
  await page.locator('.status').filter({ hasText: '已另存图片' }).waitFor()
  const saveCalls = await page.evaluate(() => window.imageSaveCalls)
  assert.equal(saveCalls.at(-1)[0], 'images/a.svg')
  assert.equal(saveCalls.at(-1)[1], 'content://test/图册.md')
  assert.equal(saveCalls.at(-1)[3], 'a.svg')
  await page.evaluate(() => { window.cancelImageSave = true })
  await bar.getByRole('button', { name: '另存为', exact: true }).click()
  await page.locator('.status').filter({ hasText: '已取消另存图片' }).waitFor()
  await page.evaluate(() => { window.cancelImageSave = false; window.failImageSave = 'image-permission: denied' })
  await bar.getByRole('button', { name: '另存为', exact: true }).click()
  await page.locator('.status').filter({ hasText: '没有写入权限' }).waitFor()
  await page.evaluate(() => { window.failImageSave = 'image-save-failed: disk full' })
  await bar.getByRole('button', { name: '另存为', exact: true }).click()
  await page.locator('.status').filter({ hasText: '无法写入目标文件' }).waitFor()
  await page.evaluate(() => { window.failImageSave = false })
  // Windows reveal containing folder: success and unsupported failure.
  await bar.getByRole('button', { name: '打开所在目录' }).click()
  await page.locator('.status').filter({ hasText: '已打开图片所在目录' }).waitFor()
  assert.equal((await page.evaluate(() => window.revealCalls)).at(-1)[0], 'images/a.svg')
  await page.evaluate(() => { window.failReveal = 'image-reveal-unsupported: nope' })
  await bar.getByRole('button', { name: '打开所在目录' }).click()
  await page.locator('.status').filter({ hasText: '仅 Windows 支持' }).waitFor()
  // Transparent background uses a theme-aware checker pattern.
  const lightBg = await page.locator('.img-lightbox-img').evaluate(el => getComputedStyle(el).backgroundImage)
  assert.match(lightBg, /repeating-conic-gradient/)
  await page.keyboard.press('Escape')
  await viewer.waitFor({ state: 'detached' })
  assert.equal(await page.locator('.preview').evaluate(el => el.scrollTop), scrollBefore)
  await click('暗色')
  await page.locator('.app.dark').waitFor()
  await firstImg.click()
  await viewer.waitFor()
  await page.waitForFunction(() => {
    const img = document.querySelector('.img-lightbox-img')
    return img && img.complete && img.naturalWidth === 1600
  })
  const darkBg = await page.locator('.img-lightbox-img').evaluate(el => getComputedStyle(el).backgroundImage)
  assert.notEqual(darkBg, lightBg)
  await page.keyboard.press('Escape')
  await viewer.waitFor({ state: 'detached' })
})

test('v0.4.0 P1 image gallery touch swipe switches only at fit zoom, pinch and zoomed drag do not', async () => {
  await page.evaluate(({ big, png }) => {
    window.imageResults = {
      'images/a.svg': { mime: 'image/svg+xml', b64: big, size: 12345 },
      'images/b.png': { mime: 'image/png', b64: png, size: 68 },
    }
  }, { big: SVG_LARGE_B64, png: PNG_1PX })
  const filler = Array.from({ length: 10 }, (_, i) => `段落 ${i}\n\n${'文字'.repeat(30)}`).join('\n\n')
  await openPreview('滑动.md', `# 图\n\n${filler}\n\n![A](images/a.svg)\n\n![B](images/b.png)\n\n![A2](images/a.svg)\n\n${filler}`)
  const firstImg = page.locator('.preview img').first()
  await firstImg.scrollIntoViewIfNeeded()
  await page.waitForFunction(() => {
    const img = document.querySelector('.preview img')
    return img && !img.dataset.lazy && img.complete && img.naturalWidth === 1600
  })
  await firstImg.click()
  const viewer = page.locator('.img-lightbox')
  await viewer.waitFor()
  await page.waitForFunction(() => {
    const img = document.querySelector('.img-lightbox-img')
    return img && img.complete && img.naturalWidth === 1600
  })
  const swipe = (fromX, toX, end = 'pointerup') => page.evaluate(({ fromX, toX, end }) => {
    const img = document.querySelector('.img-lightbox-img')
    const fire = (type, x) => img.dispatchEvent(new PointerEvent(type, {
      pointerId: 11, pointerType: 'touch', clientX: x, clientY: 300, bubbles: true, cancelable: true, isPrimary: true,
    }))
    fire('pointerdown', fromX)
    fire('pointermove', (fromX + toX) / 2)
    fire('pointermove', toX)
    fire(end, toX)
  }, { fromX, toX, end })
  await cancelPinch('.img-lightbox-img')
  await swipe(310, 90, 'pointercancel')
  assert.match(await page.locator('.img-lightbox-info').innerText(), /1 \/ 3/)
  await swipe(310, 90)
  await page.waitForFunction(() => document.querySelector('.img-lightbox-info')?.textContent.includes('2 / 3'))
  await page.waitForFunction(() => {
    const img = document.querySelector('.img-lightbox-img')
    return img && img.complete && img.naturalWidth === 1
  })
  await swipe(80, 300)
  await page.waitForFunction(() => document.querySelector('.img-lightbox-info')?.textContent.includes('1 / 3'))
  await page.waitForFunction(() => {
    const img = document.querySelector('.img-lightbox-img')
    return img && img.complete && img.naturalWidth === 1600
  })
  // At first image a further right swipe is clamped (no wrap).
  await swipe(80, 300)
  assert.match(await viewer.locator('.img-lightbox-info').innerText(), /1 \/ 3/)
  // Pinch zooms to 2x; a horizontal drag at 2x pans instead of switching.
  await page.evaluate(() => {
    const img = document.querySelector('.img-lightbox-img')
    const fire = (type, id, x, y) => img.dispatchEvent(new PointerEvent(type, {
      pointerId: id, pointerType: 'touch', clientX: x, clientY: y, bubbles: true, cancelable: true, isPrimary: id === 1,
    }))
    fire('pointerdown', 1, 130, 300)
    fire('pointerdown', 2, 230, 300)
    fire('pointermove', 1, 80, 300)
    fire('pointermove', 2, 280, 300)
    fire('pointerup', 1, 80, 300)
    fire('pointerup', 2, 280, 300)
  })
  await page.waitForFunction(() => /scale\(2(\.0+)?\)/.test(document.querySelector('.img-lightbox-img').style.transform))
  await swipe(260, 60)
  assert.match(await viewer.locator('.img-lightbox-info').innerText(), /1 \/ 3/)
  const transform = await page.locator('.img-lightbox-img').evaluate(el => el.style.transform)
  assert.match(transform, /translate\(-?[\d.]+px/)
  // Switching images resets zoom and rotation.
  await viewer.locator('.img-lightbox-bar').getByRole('button', { name: '下一张' }).click()
  await page.waitForFunction(() => document.querySelector('.img-lightbox-info')?.textContent.includes('2 / 3'))
  await page.waitForFunction(() => {
    const img = document.querySelector('.img-lightbox-img')
    return img && img.complete && img.naturalWidth === 1
  })
  assert.equal(await page.locator('.img-lightbox-img').evaluate(el => el.style.transform), 'translate(0px, 0px) rotate(0deg) scale(1)')
  await page.keyboard.press('Escape')
  await viewer.waitFor({ state: 'detached' })
})

// ---- v0.4.0 P1-04 find & replace -------------------------------------------

test('v0.4.0 P1 find/replace source mode: shortcuts, options, regex errors, zero-length, single/all replace and single undo', async () => {
  await page.setViewportSize({ width: 1280, height: 800 })
  await open('查找替换.md', 'Apple apple apple\napple 中文关键词\nHELLO hello\nfoo123 bar456')
  await page.keyboard.press('Control+f')
  const findInput = page.locator('.findbar input[aria-label="查找内容"]')
  await findInput.waitFor()
  await findInput.fill('apple')
  await page.waitForFunction(() => document.querySelector('.find-count')?.textContent === '1/4')
  assert.equal(await page.locator('.cm-find-hit').count(), 4)
  assert.equal(await page.locator('.cm-find-hit.cm-find-current').count(), 1)
  await findInput.press('Enter')
  await page.waitForFunction(() => document.querySelector('.find-count')?.textContent === '2/4')
  await findInput.press('Shift+Enter')
  await page.waitForFunction(() => document.querySelector('.find-count')?.textContent === '1/4')
  await page.getByRole('button', { name: '区分大小写' }).click()
  await page.waitForFunction(() => document.querySelector('.find-count')?.textContent === '1/3')
  await page.getByRole('button', { name: '区分大小写' }).click()
  await page.waitForFunction(() => document.querySelector('.find-count')?.textContent === '1/4')
  // Invalid regex shows a clear error instead of throwing.
  await page.getByRole('button', { name: '正则表达式' }).click()
  await findInput.fill('(')
  await page.locator('.find-error').filter({ hasText: '正则表达式无效' }).waitFor()
  assert.equal(await page.locator('.cm-find-hit').count(), 0)
  // Zero-length matches never hang and never count.
  await findInput.fill('z*')
  await page.waitForFunction(() => document.querySelector('.find-count')?.textContent === '无结果')
  assert.equal(await page.locator('.find-error').count(), 0)
  // Regex single replace supports capture groups and marks the document dirty.
  await findInput.fill('(foo)(\\d+)')
  await page.waitForFunction(() => document.querySelector('.find-count')?.textContent === '1/1')
  await page.getByRole('button', { name: '展开替换' }).click()
  await page.locator('.replace-row input').fill('$2-$1')
  await page.locator('.replace-row').getByRole('button', { name: '替换', exact: true }).click()
  await page.waitForFunction(() => document.querySelector('.cm-content')?.innerText.includes('123-foo bar456'))
  assert.equal(await page.locator('.dirty-dot').count(), 1)
  await page.locator('.status').filter({ hasText: '已替换 1 处' }).waitFor()
  // Ctrl+H opens the panel with the replace row expanded.
  await page.keyboard.press('Escape')
  await page.keyboard.press('Control+h')
  await page.locator('.replace-row').waitFor()
  // Replace-all is a single undo step and switching docs resets history/search.
  await page.keyboard.press('Escape')
  await page.evaluate(() => {
    window.file = { name: '全部替换.md', path: 'content://test/全部替换.md', content: 'cat cat cat', encoding: 'utf-8', newline: 'lf' }
  })
  await click('打开')
  await click('继续打开')
  await page.locator('.path').filter({ hasText: '全部替换.md' }).waitFor()
  await click('编辑')
  await editor().focus()
  await page.keyboard.press('Control+h')
  await findInput.fill('cat')
  await page.waitForFunction(() => document.querySelector('.find-count')?.textContent === '1/3')
  await page.locator('.replace-row input').fill('dog')
  await page.locator('.replace-row').getByRole('button', { name: '全部替换' }).click()
  await page.waitForFunction(() => document.querySelector('.cm-content')?.innerText === 'dog dog dog')
  assert.equal(await page.locator('.dirty-dot').count(), 1)
  await page.locator('.status').filter({ hasText: '已替换 3 处' }).waitFor()
  await click('预览')
  await page.locator('.preview').filter({ hasText: 'dog dog dog' }).waitFor()
  await click('编辑')
  await editor().click()
  await page.keyboard.press('Control+z')
  await page.waitForFunction(() => document.querySelector('.cm-content')?.innerText === 'cat cat cat')
})

test('v0.4.0 P1 find/replace preview scope, disabled replace, readonly guard, IME and mobile layout', async () => {
  await page.setViewportSize({ width: 360, height: 800 })
  await openPreview('阅读查找.md', '# 标题\n\n**加粗** 文字 apple 苹果\n\n正文 apple 第二处')
  await page.keyboard.press('Control+f')
  const findInput = page.locator('.findbar input[aria-label="查找内容"]')
  // Reading-mode search spans inline formatting boundaries within a block.
  await findInput.fill('加粗 文字')
  await page.waitForFunction(() => document.querySelector('.find-count')?.textContent === '1/1')
  await findInput.fill('apple')
  await page.waitForFunction(() => document.querySelector('.find-count')?.textContent === '1/2')
  assert.equal(await page.locator('.preview mark.find-hit').count(), 2)
  assert.equal(await page.locator('.preview mark.find-hit.find-current').count(), 1)
  assert.match(await page.locator('.find-scope').innerText(), /预览正文/)
  await page.getByRole('button', { name: '展开替换' }).click()
  await page.locator('.replace-row').waitFor()
  assert.match(await page.locator('.find-scope').innerText(), /替换作用于源码/)
  assert.equal(await page.locator('.replace-row').getByRole('button', { name: '替换', exact: true }).isDisabled(), true)
  assert.equal(await page.locator('.replace-row').getByRole('button', { name: '全部替换' }).isDisabled(), true)
  // Markdown syntax only exists in the source scope.
  await findInput.fill('**')
  await page.waitForFunction(() => document.querySelector('.find-count')?.textContent === '无结果')
  await click('编辑')
  await page.waitForFunction(() => document.querySelector('.find-count')?.textContent === '1/2')
  assert.match(await page.locator('.find-scope').innerText(), /Markdown 源码/)
  assert.equal(await page.locator('.replace-row').getByRole('button', { name: '全部替换' }).isDisabled(), false)
  // IME composition Enter must not advance matches.
  await findInput.fill('apple')
  await page.waitForFunction(() => document.querySelector('.find-count')?.textContent === '1/2')
  await findInput.dispatchEvent('keydown', { key: 'Enter', isComposing: true, bubbles: true, cancelable: true })
  assert.equal(await page.locator('.find-count').innerText(), '1/2')
  await findInput.fill('苹果')
  await page.waitForFunction(() => document.querySelector('.find-count')?.textContent === '1/1')
  // Long document mobile layout: current match scrolls above the floating bar, no page overflow.
  await page.keyboard.press('Escape')
  await openPreview('长查找.md', Array.from({ length: 40 }, (_, i) =>
    `段落 ${i} 关键词${i} ${'内容'.repeat(20)}`).join('\n\n'))
  await click('查找')
  await findInput.fill('关键词39')
  await page.waitForFunction(() => document.querySelector('.find-count')?.textContent === '1/1')
  await page.getByRole('button', { name: '展开替换' }).click()
  await page.locator('.replace-row').waitFor()
  const findbarBox = await page.locator('.findbar').boundingBox()
  assert.ok(findbarBox.y + findbarBox.height <= 800.5)
  const markBox = await page.locator('.preview mark.find-hit.find-current').boundingBox()
  assert.ok(markBox.y + markBox.height <= findbarBox.y + 1, 'current match stays above the bottom find bar')
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), 360)
  const barButtons = await page.locator('.findbar button:visible').evaluateAll(els => els.map(el => el.getBoundingClientRect()))
  assert.ok(barButtons.every(b => b.left >= 0 && b.right <= 360), 'find bar buttons stay inside 360px')
  // Read-only document: replace is disabled with a specific reason.
  await page.keyboard.press('Escape')
  await page.evaluate(() => {
    window.file = { name: '只读查找.md', path: 'content://test/只读查找.md', content: 'apple apple', encoding: 'utf-8', newline: 'lf', readonly: true }
  })
  await click('打开')
  await click('编辑')
  await page.keyboard.press('Control+h')
  await findInput.fill('apple')
  await page.waitForFunction(() => document.querySelector('.find-count')?.textContent === '1/2')
  assert.equal(await page.locator('.replace-row').getByRole('button', { name: '替换', exact: true }).isDisabled(), true)
  assert.match(await page.locator('.find-scope').innerText(), /只读文档不可直接替换/)
  // Ctrl+H while composing must not trigger the shortcut.
  await page.keyboard.press('Escape')
  await page.evaluate(() => window.dispatchEvent(new KeyboardEvent('keydown', {
    key: 'h', ctrlKey: true, isComposing: true, bubbles: true, cancelable: true,
  })))
  assert.equal(await page.locator('.findbar').count(), 0)
})

test('v0.4.0 P1 replace keeps save-conflict detection and document switches isolate search and undo', async () => {
  await page.setViewportSize({ width: 1280, height: 800 })
  const pathA = await openTracked('A替换.md', 'cat cat', { sha256: 'sha-a' })
  await page.keyboard.press('Control+h')
  const findInput = page.locator('.findbar input[aria-label="查找内容"]')
  await findInput.fill('cat')
  await page.waitForFunction(() => document.querySelector('.find-count')?.textContent === '1/2')
  await page.locator('.replace-row input').fill('dog')
  await page.locator('.replace-row').getByRole('button', { name: '全部替换' }).click()
  await page.waitForFunction(() => document.querySelector('.cm-content')?.innerText === 'dog dog')
  assert.equal(await page.locator('.dirty-dot').count(), 1)
  // P0-03 conflict detection still guards saves after a replace.
  await page.evaluate(p => {
    window.fileStates[p] = { exists: true, sha256: 'sha-external', size: 7 }
  }, pathA)
  await page.keyboard.press('Control+s')
  const conflict = page.locator('.conflict-modal')
  await conflict.waitFor()
  await conflict.getByRole('button', { name: '取消', exact: true }).click()
  assert.equal(await page.locator('.dirty-dot').count(), 1)
  // Switching documents (confirm dirty guard) closes search and clears undo history.
  await page.evaluate(() => {
    window.file = { name: 'B.md', path: 'content://test/B.md', content: 'cat', encoding: 'utf-8', newline: 'lf', sha256: 'sha-b' }
  })
  await click('打开')
  await click('继续打开')
  await page.locator('.path').filter({ hasText: 'B.md' }).waitFor()
  assert.equal(await page.locator('.findbar').count(), 0)
  assert.equal(await editor().innerText(), 'cat')
  await editor().click()
  await page.keyboard.press('Control+z')
  assert.equal(await editor().innerText(), 'cat')
  await page.keyboard.press('Control+f')
  await findInput.fill('dog')
  await page.waitForFunction(() => document.querySelector('.find-count')?.textContent === '无结果')
})

test('v0.4.0 P1 viewports: 1280x800, 1920x1080 and phone 320/360x800/412x915/landscape fit new overlays', async () => {
  await page.evaluate(b64 => {
    window.imageResults = { 'images/tiny.png': { mime: 'image/png', b64, size: 68 } }
  }, PNG_1PX)
  const content = `# 标题\n\n正文 $a^2+b^2$ 公式。\n\n$$\n\\sum_{i=1}^{n} x_i\n$$\n\n![图](images/tiny.png)\n\n${'段落文字用于检查横向溢出。'.repeat(60)}`
  await openPreview('视口.md', content)
  await page.locator('.preview .md-math-block').waitFor()
  for (const v of [
    { width: 320, height: 640 },
    { width: 360, height: 800 },
    { width: 412, height: 915 },
    { width: 800, height: 360 },
  ]) {
    await page.setViewportSize(v)
    await page.waitForFunction(w => innerWidth === w, v.width)
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), v.width)
    if (!(await page.locator('.findbar').count())) await page.keyboard.press('Control+f')
    if (!(await page.locator('.replace-row').count())) {
      await page.getByRole('button', { name: '展开替换' }).click()
    }
    const fi = page.locator('.findbar input[aria-label="查找内容"]')
    await fi.fill('段落')
    await page.waitForFunction(() => /\d+\/\d+/.test(document.querySelector('.find-count')?.textContent || ''))
    const findButtons = await page.locator('.findbar button:visible').evaluateAll(els => els.map(el => el.getBoundingClientRect()))
    assert.ok(findButtons.every(b => b.left >= -0.5 && b.right <= v.width + 0.5), `findbar overflow at ${v.width}`)
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), v.width)
    await page.keyboard.press('Escape')
    await click('更多')
    await click('沉浸阅读')
    await page.locator('.app.immersive').waitFor()
    const hudBox = await page.locator('.reading-hud').boundingBox()
    assert.ok(hudBox.x >= -0.5 && hudBox.x + hudBox.width <= v.width + 0.5, `hud overflow at ${v.width}`)
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), v.width)
    await page.keyboard.press('Escape')
    await page.locator('.app.immersive').waitFor({ state: 'detached' })
    await page.locator('.preview .md-math-block').click()
    await page.locator('.math-viewer').waitFor()
    const mathBar = await page.locator('.math-viewer-bar').boundingBox()
    assert.ok(mathBar.x >= -0.5 && mathBar.x + mathBar.width <= v.width + 0.5, `math bar overflow at ${v.width}`)
    await page.keyboard.press('Escape')
    await page.locator('.math-viewer').waitFor({ state: 'detached' })
  }
  for (const v of [{ width: 1280, height: 800 }, { width: 1920, height: 1080 }]) {
    await page.setViewportSize(v)
    await page.waitForFunction(w => innerWidth === w, v.width)
    const img = page.locator('.preview img')
    await img.evaluate(el => el.scrollIntoView({ block: 'center' }))
    await page.waitForFunction(() => {
      const i = document.querySelector('.preview img')
      return i && !i.dataset.lazy && i.complete && i.naturalWidth > 0
    })
    await img.evaluate(el => el.click())
    await page.locator('.img-lightbox').waitFor()
    const info = await page.locator('.img-lightbox-info').boundingBox()
    const bar = await page.locator('.img-lightbox-bar').boundingBox()
    assert.ok(info.x >= -0.5 && info.x + info.width <= v.width + 0.5)
    assert.ok(bar.x >= -0.5 && bar.x + bar.width <= v.width + 0.5)
    await page.keyboard.press('Escape')
    await page.locator('.img-lightbox').waitFor({ state: 'detached' })
    await page.keyboard.press('F11')
    await page.locator('.app.immersive').waitFor()
    const hudBox = await page.locator('.reading-hud').boundingBox()
    assert.ok(hudBox.x >= -0.5 && hudBox.x + hudBox.width <= v.width + 0.5)
    await page.keyboard.press('Escape')
    await page.locator('.app.immersive').waitFor({ state: 'detached' })
  }
})

test('v0.4.0 P1 replace schedules draft autosave and saving clears the draft', async () => {
  await page.setViewportSize({ width: 1280, height: 800 })
  const path = await openTracked('草稿替换.md', 'cat cat', { sha256: 'sha-draft' })
  const key = sha1(path)
  await page.keyboard.press('Control+h')
  const findInput = page.locator('.findbar input[aria-label="查找内容"]')
  await findInput.fill('cat')
  await page.waitForFunction(() => document.querySelector('.find-count')?.textContent === '1/2')
  await page.locator('.replace-row input').fill('dog')
  await page.locator('.replace-row').getByRole('button', { name: '全部替换' }).click()
  await page.waitForFunction(() => document.querySelector('.cm-content')?.innerText === 'dog dog')
  await page.waitForFunction(k => window.drafts?.[k] === 'dog dog', key)
  await page.keyboard.press('Escape')
  await click('保存')
  await page.locator('.dirty-dot').waitFor({ state: 'hidden' })
  assert.equal(await page.evaluate(k => window.drafts?.[k], key), undefined)
})

test('v0.4.0 P1 regex search stays off the main thread and times out pathological patterns', async () => {
  await page.setViewportSize({ width: 1280, height: 800 })
  await open('灾难正则.md', 'a'.repeat(40) + 'b')
  await page.keyboard.press('Control+f')
  const findInput = page.locator('.findbar input[aria-label="查找内容"]')
  await page.getByRole('button', { name: '正则表达式' }).click()
  await findInput.fill('(a+)+$')
  // The page stays interactive while the worker chews on the pattern.
  await page.getByRole('button', { name: '区分大小写' }).click()
  await page.locator('.find-error').filter({ hasText: '正则表达式过于复杂' }).waitFor({ timeout: 5000 })
  // The timed-out worker is replaced and normal regex search still works.
  await findInput.fill('a')
  await page.waitForFunction(() => document.querySelector('.find-count')?.textContent === '1/40')
})

test('P1 changing regex invalidates previous replace targets before worker replies', async () => {
  await open('查找时序.md', 'cat dog')
  await page.keyboard.press('Control+h')
  const input = page.getByLabel('查找内容')
  await input.fill('cat')
  await page.waitForFunction(() => document.querySelector('.find-count')?.textContent === '1/1')
  await page.evaluate(() => {
    window.Worker = class { postMessage() {} terminate() {} }
  })
  await page.getByRole('button', { name: '正则表达式' }).click()
  await input.fill('dog')
  assert.equal(await page.getByRole('button', { name: '全部替换' }).isDisabled(), true)
})

test('P1 worker startup failure disables regex without blocking literal search', async () => {
  await open('后台查找.md', 'cat dog')
  await page.evaluate(() => { window.Worker = undefined })
  await page.keyboard.press('Control+f')
  const regex = page.getByRole('button', { name: '正则表达式' })
  await regex.click()
  await page.getByLabel('查找内容').fill('cat')
  assert.match(await page.locator('.find-hint-row').innerText(), /后台搜索不可用/)
  await regex.click()
  assert.equal(await page.locator('.find-count').innerText(), '1/1')
})

test('P1 capped matches cannot silently replace only part of the document', async () => {
  await open('超限.md', 'a'.repeat(10001))
  await page.keyboard.press('Control+h')
  await page.getByLabel('查找内容').fill('a')
  await page.waitForFunction(() => document.querySelector('.find-count')?.textContent === '1/10000+')
  assert.equal(await page.getByRole('button', { name: '全部替换' }).isDisabled(), true)
  assert.match(await page.locator('.find-hint-row').innerText(), /缩小/)
})

test('P1 repeated Enter navigates matches without inserting a newline', async () => {
  await open('连续查找.md', 'cat cat cat')
  await page.keyboard.press('Control+f')
  await page.getByLabel('查找内容').fill('cat')
  await page.keyboard.press('Enter')
  await page.keyboard.press('Enter')
  assert.equal(await editor().innerText(), 'cat cat cat')
  assert.equal(await page.locator('.find-count').innerText(), '3/3')
})

test('P1 preview navigation highlights a match past the first 500', async () => {
  await page.setViewportSize({ width: 360, height: 800 })
  await openPreview('长段落.md', 'cat '.repeat(501))
  await page.keyboard.press('Control+f')
  await page.getByLabel('查找内容').fill('cat')
  await page.keyboard.press('Shift+Enter')
  assert.equal(await page.locator('.preview mark.find-current[data-find-index="500"]').count(), 1)
  assert.ok(await page.locator('.preview mark.find-hit').count() <= 500)
})

// ---- v0.4.0 P1-05 offline HTML export --------------------------------------

function writeTempHtml(html, name = 'export.html') {
  const dir = mkdtempSync(join(tmpdir(), 'mdview-export-'))
  const file = join(dir, name)
  writeFileSync(file, html, 'utf8')
  return { dir, file, cleanup: () => rmSync(dir, { recursive: true, force: true }) }
}

async function openOfflineHtml(file, viewport = { width: 1280, height: 800 }) {
  const context = await browser.newContext({ offline: true, viewport })
  const off = await context.newPage()
  const requests = []
  off.on('request', r => requests.push(r.url()))
  await off.goto(pathToFileURL(file).href)
  await off.locator('.preview').waitFor()
  return { context, page: off, requests }
}

test('v0.4.0 P1 HTML export is offline, embeds all images/fonts, uses unsaved edit and preserves state', async t => {
  await page.setViewportSize({ width: 1280, height: 800 })
  const initial = [
    '# 导出笔记',
    '',
    '原始段落',
    '',
    '![图一](<图片/图 1.png>)',
    '',
    '![图一重复](<图片/图 1.png>)',
    '',
    '| 列一 | 列二 |',
    '| --- | --- |',
    '| 值 | 中文 |',
    '',
    '```js',
    'const answer = 42',
    '```',
    '',
    '$$E = mc^2$$',
    '',
    '行内公式 $a^2 + b^2 = c^2$',
  ].join('\n')
  const path = await openTracked('导出笔记.md', initial, { sha256: 'sha-export-html' })
  await page.evaluate(({ src, png }) => {
    window.imageResults = { [src]: { mime: 'image/png', b64: png } }
  }, { src: '%E5%9B%BE%E7%89%87/%E5%9B%BE%201.png', png: PNG_1PX })
  await editor().focus()
  await page.keyboard.press('Control+End')
  await page.keyboard.insertText('\n\n未保存追加段落')
  await page.waitForFunction(() => !document.querySelector('.dirty-dot')?.hidden)
  await click('更多')
  await click('导出 HTML')
  await page.locator('.status').filter({ hasText: '已导出 HTML：导出笔记.html' }).waitFor()
  const calls = await page.evaluate(() => window.exportCalls || [])
  assert.equal(calls.length, 1)
  assert.equal(calls[0].method, 'SaveHtmlExport')
  const [defaultName, html, sourcePath] = calls[0].args
  assert.equal(defaultName, '导出笔记.html')
  assert.equal(sourcePath, path)
  assert.ok(html.includes('未保存追加段落'))
  assert.ok(html.includes('<title>导出笔记</title>'))
  assert.ok(html.includes("script-src 'none'") && html.includes("default-src 'none'"))
  assert.ok(!/<script\b/i.test(html))
  assert.ok(!html.includes('/assets/'))
  assert.ok(!/url\(\s*["']?https?:/i.test(html) && !/@import/i.test(html))
  assert.ok(!/src\s*=\s*["']https?:/i.test(html))
  assert.ok(html.includes('data:image/png;base64,' + PNG_1PX))
  assert.ok(html.includes('data:font/woff2;base64,'))
  assert.ok(html.includes('.hljs-keyword'))
  // Export never writes/records the markdown source and never clears the dirty dot.
  assert.equal(await page.evaluate(() => window.saved), undefined)
  assert.equal(await page.locator('.dirty-dot').count(), 1)
  assert.equal(await page.locator('.status').innerText(), '已导出 HTML：导出笔记.html')
  // The editor history is untouched: the unsaved edit can still be undone.
  await editor().focus()
  await page.keyboard.press('Control+z')
  await page.waitForFunction(() => !document.querySelector('.cm-content')?.innerText.includes('未保存追加段落'))

  const tmp = writeTempHtml(html)
  t.after(() => tmp.cleanup())
  const off = await openOfflineHtml(tmp.file)
  t.after(() => off.context.close())
  const info = await off.page.evaluate(async () => {
    await document.fonts.ready
    const imgs = [...document.querySelectorAll('.preview img')]
    await Promise.all(imgs.map(i => i.decode().catch(() => {})))
    return {
      imgCount: imgs.length,
      imgOk: imgs.every(i => i.complete && i.naturalWidth > 0),
      imgSources: imgs.map(i => i.getAttribute('src') || ''),
      katex: document.querySelectorAll('.katex').length,
      katexErrors: document.querySelectorAll('.katex-error').length,
      hljsKeyword: document.querySelectorAll('.hljs-keyword').length,
      tables: document.querySelectorAll('table').length,
      text: document.querySelector('.preview')?.textContent || '',
      loadedFonts: [...document.fonts].filter(f => f.family.startsWith('KaTeX_') && f.status === 'loaded').map(f => f.family),
      scripts: document.querySelectorAll('script').length,
      uiLeaks: document.querySelectorAll('.toolbar, .findbar, .find-hit, .copy-btn, .modal-mask, .img-retry').length,
      csp: document.querySelector('meta[http-equiv="Content-Security-Policy"]')?.getAttribute('content') || '',
    }
  })
  assert.equal(info.imgCount, 2)
  assert.ok(info.imgOk, 'all exported images must decode offline')
  assert.ok(info.imgSources.every(s => s.startsWith('data:image/')))
  assert.ok(info.katex >= 2)
  assert.equal(info.katexErrors, 0)
  assert.ok(info.hljsKeyword >= 1)
  assert.ok(info.tables >= 1)
  assert.ok(info.text.includes('未保存追加段落'))
  assert.ok(info.text.includes('中文'))
  assert.ok(info.loadedFonts.some(f => f.startsWith('KaTeX_Main')))
  assert.equal(info.scripts, 0)
  assert.equal(info.uiLeaks, 0, 'preview UI must not leak into export')
  assert.ok(info.csp.includes("script-src 'none'"))
  const external = off.requests.filter(u => !u.startsWith('file://') && !u.startsWith('data:'))
  assert.deepEqual(external, [], 'offline HTML must not issue any external request')
})

test('v0.4.0 P1 HTML export inlines Android media tokens once and leaks no temporary URLs', async t => {
  await page.setViewportSize({ width: 1280, height: 800 })
  await page.evaluate(pngB64 => {
    window.tokenFetches = 0
    const realFetch = window.fetch.bind(window)
    window.fetch = (url, opts) => {
      if (String(url) === 'https://appassets.androidplatform.net/media/tok-export') {
        window.tokenFetches += 1
        const bytes = Uint8Array.from(atob(pngB64), c => c.charCodeAt(0))
        return Promise.resolve(new Response(bytes, { status: 200, headers: { 'Content-Type': 'image/png' } }))
      }
      return realFetch(url, opts)
    }
    window.imageResults = {
      'fig/token.png': {
        mime: 'image/png',
        url: 'https://appassets.androidplatform.net/media/tok-export',
        size: 68,
      },
    }
  }, PNG_1PX)
  await openPreview('令牌图片.md', [
    '# 令牌图片',
    '![令牌](fig/token.png)',
    '',
    '![令牌再次引用](fig/token.png)',
  ].join('\n'))
  const requestsBeforeExport = await page.evaluate(() =>
    (window.imageRequests || []).filter(r => r[0] === 'fig/token.png').length,
  )
  await click('更多')
  await click('导出 HTML')
  await page.locator('.status').filter({ hasText: '已导出 HTML' }).waitFor()
  const call = await page.evaluate(() => window.exportCalls.at(-1))
  const html = call.args[1]
  assert.ok(html.includes('data:image/png;base64,' + PNG_1PX))
  assert.ok(!html.includes('tok-export'))
  assert.ok(!html.includes('/media/'))
  assert.ok(!html.includes('appassets.androidplatform.net'))
  assert.equal(await page.evaluate(() => window.tokenFetches), 1, 'duplicate references must fetch the token bytes once')
  const imgReqs = await page.evaluate(() => (window.imageRequests || []).filter(r => r[0] === 'fig/token.png').length)
  assert.equal(imgReqs, requestsBeforeExport + 1, 'export must call LoadImageForSrc once per unique src')
  const tmp = writeTempHtml(html)
  t.after(() => tmp.cleanup())
  const off = await openOfflineHtml(tmp.file)
  t.after(() => off.context.close())
  const decoded = await off.page.evaluate(async () => {
    const imgs = [...document.querySelectorAll('.preview img')]
    await Promise.all(imgs.map(i => i.decode().catch(() => {})))
    return imgs.length === 2 && imgs.every(i => i.complete && i.naturalWidth > 0)
  })
  assert.equal(decoded, true)
})

test('v0.4.0 P1 HTML export strips active HTML, lists missing/remote images and sanitises output', async t => {
  await page.setViewportSize({ width: 1280, height: 800 })
  const content = [
    '# 活动内容',
    '',
    '正文段落',
    '',
    '<script>window.__exportXss = 1</script>',
    '',
    '<img src="https://example.com/remote.png" onerror="window.__exportXss = 2">',
    '',
    '<iframe src="https://example.com/embed"></iframe>',
    '',
    '<div style="background:url(https://example.com/bg.png);color:red">内联样式</div>',
    '',
    '<style>body { background: url(https://example.com/style.png) }</style>',
    '',
    '<link rel="stylesheet" href="https://example.com/a.css">',
    '',
    '![缺图](missing.png)',
    '',
    '![无权限](denied.png)',
    '',
    '![正常](ok.png)',
    '',
  ].join('\n')
  await openTracked('活动内容.md', content, { sha256: 'sha-export-xss' })
  await page.evaluate(png => {
    window.imageResults = {
      'ok.png': { mime: 'image/png', b64: png },
      'missing.png': { error: 'image-missing: /missing.png' },
      'denied.png': { error: 'image-permission: denied' },
    }
  }, PNG_1PX)
  await click('更多')
  await click('导出 HTML')
  const modal = page.locator('.export-failures')
  await modal.waitFor()
  const listText = await modal.locator('.export-failure-list').innerText()
  assert.match(listText, /missing\.png/)
  assert.match(listText, /文件缺失/)
  assert.match(listText, /denied\.png/)
  assert.match(listText, /无权限或授权已失效/)
  assert.match(listText, /https:\/\/example\.com\/remote\.png/)
  assert.match(listText, /远程图片/)
  assert.equal((await page.evaluate(() => window.exportCalls || [])).length, 0)
  await modal.getByRole('button', { name: '取消导出' }).click()
  await modal.waitFor({ state: 'hidden' })
  assert.equal((await page.evaluate(() => window.exportCalls || [])).length, 0)
  assert.equal(await page.locator('.status').innerText(), '已取消导出')

  await click('更多')
  await click('导出 HTML')
  await page.locator('.export-failures').waitFor()
  await page.locator('.export-failures').getByRole('button', { name: '仍然导出' }).click()
  await page.locator('.status').filter({ hasText: '已导出 HTML' }).waitFor()
  const html = (await page.evaluate(() => window.exportCalls.at(-1))).args[1]
  assert.ok(html.includes('正文段落'))
  assert.ok(html.includes('export-image-missing'))
  assert.ok(html.includes('文件缺失'))
  assert.ok(html.includes('data:image/png;base64,' + PNG_1PX))
  assert.ok(!/<script\b/i.test(html))
  assert.ok(!/<iframe\b/i.test(html))
  assert.ok(!/<link\b/i.test(html))
  assert.ok(!/<style>body/i.test(html))
  assert.ok(!/onerror\s*=/i.test(html))
  assert.ok(!/<(?:img|iframe|link)[^>]+(?:src|href)\s*=\s*["']https:\/\/example\.com/i.test(html))
  assert.ok(!/url\([^)]*example\.com/i.test(html))
  assert.ok(!/<img[^>]+src="missing\.png"/i.test(html))
  assert.ok(!/background:\s*url\(/i.test(html))
  assert.ok(html.includes('color:red'))

  const tmp = writeTempHtml(html)
  t.after(() => tmp.cleanup())
  const off = await openOfflineHtml(tmp.file)
  t.after(() => off.context.close())
  const state = await off.page.evaluate(async () => {
    await document.fonts.ready
    const imgs = [...document.querySelectorAll('.preview img')]
    await Promise.all(imgs.map(i => i.decode().catch(() => {})))
    return {
      xss: window.__exportXss,
      scripts: document.querySelectorAll('script').length,
      iframes: document.querySelectorAll('iframe').length,
      imgs: imgs.length,
      imgOk: imgs.every(i => i.complete && i.naturalWidth > 0),
      missing: document.querySelectorAll('.export-image-missing').length,
    }
  })
  assert.equal(state.xss, undefined)
  assert.equal(state.scripts, 0)
  assert.equal(state.iframes, 0)
  assert.equal(state.imgs, 1)
  assert.equal(state.imgOk, true)
  assert.equal(state.missing, 3)
  const external = off.requests.filter(u => !u.startsWith('file://') && !u.startsWith('data:'))
  assert.deepEqual(external, [])
})

test('v0.4.0 P1 export preparation aborts when the document switches mid-flight', async () => {
  await page.setViewportSize({ width: 1280, height: 800 })
  await openTracked('准备中.md', '# 准备中\n\n![图](fig.png)', { sha256: 'sha-switch-a' })
  await page.evaluate(png => {
    window.imageResults = { 'fig.png': { mime: 'image/png', b64: png } }
    window.imageDelayMs = 150
  }, PNG_1PX)
  await page.evaluate(() => { window.file = {
    name: '另一篇.md', path: 'content://test/另一篇.md', content: '# 另一篇', encoding: 'utf-8', newline: 'lf', sha256: 'sha-switch-b',
  } })
  await page.evaluate(() => { window.previous = null })
  await click('更多')
  await click('导出 HTML')
  await page.waitForFunction(() => (window.imageRequests || []).length >= 1)
  await click('打开')
  await page.locator('.path').filter({ hasText: '另一篇.md' }).waitFor()
  await page.waitForFunction(() => /文档已切换|已取消导出/.test(document.querySelector('.status')?.textContent || ''), null, { timeout: 5000 })
  assert.equal((await page.evaluate(() => window.exportCalls || [])).length, 0)
  assert.equal(await page.locator('.cm-content').innerText(), '# 另一篇')
  assert.equal(await page.locator('.dirty-dot').count(), 0)
})

function pdfSampleContent() {
  const rows = Array.from({ length: 55 }, (_, i) =>
    `| 行${i + 1} | 数据${i + 1} | 说明文字${'内容'.repeat(4)} |`).join('\n')
  const wideHeader = '| ' + Array.from({ length: 10 }, (_, i) => `宽列${i + 1}`).join(' | ') + ' |'
  const wideDelim = '| ' + Array.from({ length: 10 }, () => '---').join(' | ') + ' |'
  const wideRow = '| ' + Array.from({ length: 10 }, (_, i) => `值${i + 1}`).join(' | ') + ' |'
  const codeLines = Array.from({ length: 45 }, (_, i) => `const line${i + 1} = ${i + 1}; // 代码行${i + 1}`).join('\n')
  const wideMatrix = Array.from({ length: 2 }, () => Array.from({ length: 18 }, (_, i) => `x_{${i + 1}}`).join(' & ')).join(' \\\\ ')
  return [
    '# PDF 导出测试',
    '',
    '这是中文正文与 **加粗**、`行内代码`。',
    '',
    '![大图](fig.png)',
    '',
    '$$',
    `\\begin{pmatrix} ${wideMatrix} \\end{pmatrix}`,
    '$$',
    '',
    '行内公式 $E = mc^2$。',
    '',
    '## 长表格',
    '',
    '| 序号 | 数据 | 说明 |',
    '| --- | --- | --- |',
    rows,
    '',
    '## 宽表格',
    '',
    wideHeader,
    wideDelim,
    wideRow,
    '',
    '## 代码块',
    '',
    '```js',
    codeLines,
    '```',
    '',
    '## 跨页段落',
    '',
    ...Array.from({ length: 14 }, (_, i) => `第${i + 1}段：${'分页测试文字需要足够长以占据多行。'.repeat(3)}`),
  ].join('\n')
}

test('v0.4.0 P1 PDF dialog previews A4 pages, options update, export HTML is self-contained and state is preserved', async t => {
  await page.setViewportSize({ width: 1280, height: 800 })
  const path = await openTracked('论文导出.md', pdfSampleContent(), { sha256: 'sha-pdf-export' })
  await page.evaluate(svg => {
    window.imageResults = { 'fig.png': { mime: 'image/svg+xml', b64: svg } }
  }, SVG_LARGE_B64)
  await editor().focus()
  await page.keyboard.press('Control+End')
  await page.keyboard.insertText('\n\nPDF 未保存追加')
  await page.waitForFunction(() => !!document.querySelector('.dirty-dot'))
  await click('更多')
  await click('导出 PDF')
  const dialog = page.locator('.pdf-dialog')
  await dialog.waitFor()
  await page.waitForFunction(() => /^共 \d+ 页 · A4$/.test(document.querySelector('.pdf-page-count')?.textContent || ''), null, { timeout: 20000 })
  const pageState = await page.evaluate(() => {
    const sheets = [...document.querySelectorAll('.pdf-preview-sheet')]
    const contents = [...document.querySelectorAll('.pdf-preview-sheet .pdf-content')]
    const fits = contents.every(el => el.scrollHeight <= el.clientHeight + 1)
    const imgInside = [...document.querySelectorAll('.pdf-preview-sheet .pdf-content img')].every(img => {
      const box = img.closest('.pdf-content').getBoundingClientRect()
      const r = img.getBoundingClientRect()
      return r.left >= box.left - 1 && r.right <= box.right + 1 && r.top >= box.top - 1 && r.bottom <= box.bottom + 1
    })
    const mathInside = [...document.querySelectorAll('.pdf-preview-sheet .md-math-block')].every(el => {
      const box = el.closest('.pdf-content').getBoundingClientRect()
      const r = el.getBoundingClientRect()
      return r.left >= box.left - 1 && r.right <= box.right + 1
    })
    const scroller = document.querySelector('.pdf-preview-stage')
    return {
      pageCount: Number((document.querySelector('.pdf-page-count')?.textContent || '').match(/共 (\d+) 页/)?.[1] || 0),
      sheets: sheets.length,
      fits,
      imgInside,
      mathInside,
      pageOverflow: scroller ? scroller.scrollWidth - scroller.clientWidth : 0,
      header: document.querySelector('.pdf-preview-sheet .pdf-header')?.textContent || '',
      pageNumber: document.querySelector('.pdf-preview-sheet .pdf-page-number')?.textContent || '',
      katex: document.querySelectorAll('.pdf-preview-sheet .katex').length,
      katexErrors: document.querySelectorAll('.pdf-preview-sheet .katex-error').length,
      hasFooterText: !!document.querySelector('.pdf-preview-sheet .pdf-footer-text'),
      tableHeaderCount: [...document.querySelectorAll('.pdf-preview-sheet .pdf-content th')].filter(th => th.textContent === '序号').length,
    }
  })
  assert.ok(pageState.pageCount >= 3, `expected multi-page PDF preview, got ${pageState.pageCount}`)
  assert.equal(pageState.sheets, pageState.pageCount)
  assert.equal(pageState.fits, true, 'each preview page must fit its content')
  assert.equal(pageState.imgInside, true, 'oversized image must stay inside the printable area')
  assert.equal(pageState.mathInside, true, 'wide formula must fit the page width')
  assert.ok(pageState.pageOverflow <= 1, `preview must not overflow horizontally (${pageState.pageOverflow})`)
  assert.equal(pageState.header, '论文导出')
  assert.equal(pageState.pageNumber, `第 1 页 / 共 ${pageState.pageCount} 页`)
  assert.ok(pageState.katex >= 2)
  assert.equal(pageState.katexErrors, 0)
  assert.ok(pageState.tableHeaderCount >= 2, 'long table header must repeat across pages')

  await dialog.getByLabel('页边距').selectOption('10')
  await page.waitForFunction(() => document.querySelector('.pdf-preview-sheet .pdf-page')?.getAttribute('style')?.includes('--pdf-mt: 10mm'))
  await dialog.getByLabel('页眉', { exact: true }).uncheck()
  await page.waitForFunction(() => document.querySelector('.pdf-preview-sheet .pdf-header')?.style.display === 'none')
  await dialog.getByLabel('页眉', { exact: true }).check()
  await dialog.getByLabel('页眉文字').fill('自定义页眉')
  await page.waitForFunction(() => document.querySelector('.pdf-preview-sheet .pdf-header')?.textContent === '自定义页眉')
  await dialog.getByLabel('页脚文字').fill('内部资料')
  await page.waitForFunction(() => document.querySelector('.pdf-preview-sheet .pdf-footer-text')?.textContent === '内部资料')
  await dialog.getByLabel('页码').uncheck()
  await page.waitForFunction(() => document.querySelector('.pdf-preview-sheet .pdf-page-number')?.textContent === '')
  await dialog.getByLabel('页码').check()
  await page.waitForFunction(() => /^第 1 页 \/ 共 \d+ 页$/.test(document.querySelector('.pdf-preview-sheet .pdf-page-number')?.textContent || ''))
  await page.waitForFunction(() => !document.querySelector('.pdf-dialog .pdf-btn.primary')?.disabled, null, { timeout: 20000 })

  const countBefore = pageState.pageCount
  await dialog.locator('.pdf-btn.primary').click()
  await page.locator('.status').filter({ hasText: '已导出 PDF：论文导出.pdf' }).waitFor({ timeout: 20000 })
  await dialog.waitFor({ state: 'hidden' })
  const call = await page.evaluate(() => window.exportCalls.at(-1))
  assert.equal(call.method, 'SavePdfExport')
  const [defaultName, html, sourcePath] = call.args
  assert.equal(defaultName, '论文导出.pdf')
  assert.equal(sourcePath, path)
  assert.ok(html.includes('@page { size: A4; margin: 0; }'))
  assert.ok(html.includes('--pdf-mt: 10mm'))
  assert.ok(html.includes('自定义页眉') && html.includes('内部资料'))
  assert.ok(html.includes(`第 ${countBefore} 页 / 共 ${countBefore} 页`))
  assert.ok(html.includes('PDF 未保存追加'))
  assert.ok(html.includes('data:image/svg+xml;base64,' + SVG_LARGE_B64))
  assert.ok(html.includes('序号'))
  assert.ok(html.includes('宽列10') && html.includes('行55'))
  assert.equal((html.match(/class="pdf-page"/g) || []).length, countBefore)
  assert.ok(!/<script\b/i.test(html))
  assert.ok(!html.includes('content://'))
  assert.ok(!/src\s*=\s*["']https?:/i.test(html) && !/url\(\s*["']?https?:/i.test(html))
  assert.ok(!html.includes('tok-export'))
  // Exporting left the document dirty, unsaved and undoable.
  assert.equal(await page.evaluate(() => window.saved), undefined)
  assert.equal(await page.locator('.dirty-dot').count(), 1)
  await editor().focus()
  await page.keyboard.press('Control+z')
  await page.waitForFunction(() => !document.querySelector('.cm-content')?.innerText.includes('PDF 未保存追加'))

  // The captured print HTML really produces a PDF through Chromium.
  const tmp = writeTempHtml(html, 'paper.pdf.html')
  t.after(() => tmp.cleanup())
  const pdfPage = await browser.newPage()
  t.after(() => pdfPage.close())
  await pdfPage.setContent(html, { waitUntil: 'load' })
  const pdf = await pdfPage.pdf({ preferCSSPageSize: true, printBackground: true })
  assert.ok(pdf.subarray(0, 5).toString() === '%PDF-')
  assert.ok(pdf.length > 5000)
})

test('v0.4.0 P1 PDF export handles cancel, failure, repeated clicks and missing images without touching state', async () => {
  await page.setViewportSize({ width: 1280, height: 800 })
  await openTracked('PDF取消.md', '# PDF取消\n\n正文', { sha256: 'sha-pdf-cancel' })
  await editor().focus()
  await page.keyboard.insertText('未保存')
  await page.waitForFunction(() => !!document.querySelector('.dirty-dot'))
  await click('更多')
  await click('导出 PDF')
  const dialog = page.locator('.pdf-dialog')
  await dialog.waitFor()
  await page.waitForFunction(() => /^共 \d+ 页 · A4$/.test(document.querySelector('.pdf-page-count')?.textContent || ''), null, { timeout: 15000 })

  await page.evaluate(() => { window.cancelPdfExport = true })
  await dialog.locator('.pdf-btn.primary').click()
  await dialog.locator('.pdf-export-notice').filter({ hasText: '已取消导出' }).waitFor()
  assert.equal(await page.locator('.status').innerText(), '已取消导出 PDF')
  assert.equal(await dialog.count(), 1)
  assert.equal(await page.locator('.dirty-dot').count(), 1)

  await page.evaluate(() => {
    window.cancelPdfExport = false
    window.failPdfExport = true
    window.exportFailMessage = 'export-render-failed: 渲染失败'
  })
  await dialog.locator('.pdf-btn.primary').click()
  await dialog.locator('.pdf-export-error').filter({ hasText: '生成 PDF 失败' }).waitFor()
  assert.equal(await dialog.count(), 1)
  assert.equal(await page.locator('.dirty-dot').count(), 1)
  assert.equal(await page.evaluate(() => window.saved), undefined)
  await dialog.locator('.pdf-btn').filter({ hasText: '取消' }).click()
  await dialog.waitFor({ state: 'hidden' })

  // Repeated click while a save is in flight is blocked in the UI.
  await page.evaluate(() => { window.failPdfExport = false; window.exportDelayMs = 200 })
  await click('更多')
  await click('导出 PDF')
  await dialog.waitFor()
  await page.waitForFunction(() => !document.querySelector('.pdf-dialog .pdf-btn.primary')?.disabled, null, { timeout: 15000 })
  const before = await page.evaluate(() => (window.exportCalls || []).length)
  const primary = dialog.locator('.pdf-btn.primary')
  await primary.click()
  assert.equal(await primary.isDisabled(), true)
  assert.match(await primary.innerText(), /导出中/)
  await primary.evaluate(el => el.click())
  await page.locator('.status').filter({ hasText: '已导出 PDF：PDF取消.pdf' }).waitFor({ timeout: 15000 })
  assert.equal((await page.evaluate(() => (window.exportCalls || []).length)), before + 1)
  await page.evaluate(() => { window.exportDelayMs = 0 })
  assert.equal(await page.locator('.dirty-dot').count(), 1)
  await editor().focus()
  await page.keyboard.press('Control+z')
  await page.waitForFunction(() => !document.querySelector('.cm-content')?.innerText.includes('未保存'))
  await click('保存')
  await page.locator('.dirty-dot').waitFor({ state: 'hidden' })

  // Missing image list gates the PDF preview and can be cancelled cleanly.
  await openTracked('PDF缺图.md', '# 缺图\n\n![缺](missing.png)', { sha256: 'sha-pdf-missing' })
  await page.evaluate(() => { window.imageResults = { 'missing.png': { error: 'image-missing: /missing.png' } } })
  const beforeMissing = await page.evaluate(() => (window.exportCalls || []).length)
  await click('更多')
  await click('导出 PDF')
  await page.locator('.export-failures').waitFor()
  assert.match(await page.locator('.export-failures').innerText(), /missing\.png[\s\S]*文件缺失/)
  await page.locator('.export-failures').getByRole('button', { name: '取消导出' }).click()
  assert.equal(await page.locator('.pdf-dialog').count(), 0)
  assert.equal((await page.evaluate(() => (window.exportCalls || []).length)), beforeMissing)
  await click('更多')
  await click('导出 PDF')
  await page.locator('.export-failures').getByRole('button', { name: '仍然导出' }).click()
  await dialog.waitFor()
  await page.waitForFunction(() => /^共 \d+ 页 · A4$/.test(document.querySelector('.pdf-page-count')?.textContent || ''), null, { timeout: 15000 })
  assert.equal(await page.locator('.pdf-preview-sheet .export-image-missing').count(), 1)
  await dialog.locator('.pdf-btn').filter({ hasText: '取消' }).click()
  await dialog.waitFor({ state: 'hidden' })
})

test('v0.4.0 P1 HTML export handles cancel, write errors, busy and keeps dirty/draft state intact', async () => {
  await page.setViewportSize({ width: 1280, height: 800 })
  const path = await openTracked('HTML错误.md', '# 错误历史\n\n原文', { sha256: 'sha-html-errors' })
  await editor().focus()
  await page.keyboard.insertText('未保存')
  const draftKey = sha1(path)
  await page.evaluate(key => { window.drafts = { [key]: '草稿保留' } }, draftKey)
  const checkPreserved = async () => {
    assert.equal(await page.locator('.dirty-dot').count(), 1)
    assert.equal(await page.evaluate(() => window.saved), undefined)
    const draft = await page.evaluate(k => window.drafts?.[k], draftKey)
    assert.equal(typeof draft, 'string')
    assert.ok(draft.length > 0)
    assert.equal(await page.evaluate(() => window.clearDraftCalls || 0), 0)
    assert.equal(await page.evaluate(p => window.fileStates?.[p]?.sha256, path), 'sha-html-errors')
  }
  await page.evaluate(() => { window.cancelHtmlExport = true })
  await click('更多')
  await click('导出 HTML')
  await page.locator('.status').filter({ hasText: '已取消导出 HTML' }).waitFor()
  const cancels = await page.evaluate(() => window.exportCalls?.at(-1))
  assert.equal(cancels.method, 'SaveHtmlExport')
  await checkPreserved()

  await page.evaluate(() => {
    window.cancelHtmlExport = false
    window.failHtmlExport = true
    window.exportFailMessage = 'export-write-failed: disk full'
  })
  await click('更多')
  await click('导出 HTML')
  await page.locator('.status').filter({ hasText: '写入目标文件失败' }).waitFor()
  await checkPreserved()

  await page.evaluate(() => { window.exportFailMessage = 'export-busy' })
  await click('更多')
  await click('导出 HTML')
  await page.locator('.status').filter({ hasText: '导出正在进行中' }).waitFor()
  await checkPreserved()
  await editor().focus()
  await page.keyboard.press('Control+z')
  await page.waitForFunction(() => !document.querySelector('.cm-content')?.innerText.includes('未保存'))
})

test('v0.4.0 P1 PDF dialog fits phone 320/360 and desktop without overflow', async () => {
  for (const viewport of [{ width: 320, height: 800 }, { width: 360, height: 800 }, { width: 1280, height: 800 }]) {
    await page.setViewportSize(viewport)
    await openPreview('布局.md', '# 布局\n\n' + '中文段落'.repeat(80))
    await click('更多')
    await click('导出 PDF')
    const dialog = page.locator('.pdf-dialog')
    await dialog.waitFor()
    await page.waitForFunction(() => /^共 \d+ 页 · A4$/.test(document.querySelector('.pdf-page-count')?.textContent || ''), null, { timeout: 15000 })
    const box = await dialog.boundingBox()
    assert.ok(box.x >= -1 && box.y >= -1 && box.x + box.width <= viewport.width + 1 && box.y + box.height <= viewport.height + 1,
      `dialog out of viewport at ${viewport.width}: ${JSON.stringify(box)}`)
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true,
      `page overflow at ${viewport.width}`)
    const primary = dialog.locator('.pdf-btn.primary')
    const pbox = await primary.boundingBox()
    assert.ok(pbox && pbox.x >= 0 && pbox.x + pbox.width <= viewport.width + 1 && pbox.y + pbox.height <= viewport.height + 1,
      `export button clipped at ${viewport.width}`)
    assert.ok(await primary.isEnabled())
    await dialog.locator('.pdf-btn').filter({ hasText: '取消' }).click()
    await dialog.waitFor({ state: 'hidden' })
  }
})

test('v0.4.0 P1 PDF paginator splits a single oversized paragraph without clipping', async () => {
  await page.setViewportSize({ width: 1280, height: 800 })
  await openPreview('超长段落.md', '# 超长段落\n\n' + '这是一段需要在多个页面之间继续的超长中文段落内容，用于验证分页不会被截断。'.repeat(160))
  await click('更多')
  await click('导出 PDF')
  await page.locator('.pdf-dialog').waitFor()
  await page.waitForFunction(() => /^共 \d+ 页 · A4$/.test(document.querySelector('.pdf-page-count')?.textContent || ''), null, { timeout: 15000 })
  const info = await page.evaluate(() => {
    const sheets = [...document.querySelectorAll('.pdf-preview-sheet')]
    const contents = sheets.map(s => s.querySelector('.pdf-content'))
    const text = contents.map(c => c.textContent || '').join('')
    return {
      pages: sheets.length,
      fits: contents.every(c => c.scrollHeight <= c.clientHeight + 1),
      chars: text.length,
      tail: text.includes('不会被截断'),
    }
  })
  assert.ok(info.pages >= 2)
  assert.equal(info.fits, true)
  assert.ok(info.chars >= 5000)
  await page.locator('.pdf-dialog .pdf-btn').filter({ hasText: '取消' }).click()
  await page.locator('.pdf-dialog').waitFor({ state: 'hidden' })
})

test('PDF splits an oversized list item and rejects an unprintable table row', async () => {
  await page.setViewportSize({ width: 1280, height: 800 })
  await openPreview('长列表.md', '1. ' + '条目'.repeat(6000) + ' LIST_END\n2. NEXT_ITEM')
  await click('更多')
  await click('导出 PDF')
  const dialog = page.locator('.pdf-dialog')
  await dialog.locator('.pdf-preview-sheet, .pdf-export-error').first().waitFor()
  assert.equal(await dialog.locator('.pdf-export-error').count(), 0)
  assert.ok(await dialog.locator('.pdf-preview-sheet').count() > 1)
  const text = (await dialog.locator('.pdf-content').allTextContents()).join('')
  assert.equal(text.split('条目').length - 1, 6000)
  assert.ok(text.includes('LIST_END') && text.includes('NEXT_ITEM'))
  await dialog.getByRole('button', { name: '取消', exact: true }).click()
  await openPreview('超高行.md', '| 标题 |\n| --- |\n| ' + '内容'.repeat(15000) + ' |')
  await click('更多')
  await click('导出 PDF')
  await dialog.locator('.pdf-export-error').filter({ hasText: '超出可打印区域' }).waitFor()
  assert.ok(await dialog.locator('.pdf-btn.primary').isDisabled())
})

test('P2 settings persist paper themes, backup preference and restore defaults without losing edits', async () => {
  await page.setViewportSize({width:320,height:640})
  await open('偏好.md', '未保存测试')
  await page.keyboard.insertText('修改')
  await click('更多')
  await click('阅读设置')
  const dlg = page.locator('.reading-settings')
  const theme = dlg.getByLabel('阅读主题')
  for (const [mode,color] of [['warm','rgb(245, 240, 230)'],['green','rgb(231, 240, 229)'],['dark','rgb(30, 32, 36)'],['black','rgb(0, 0, 0)'],['light','rgb(255, 255, 255)']]) {
    await theme.selectOption(mode)
    assert.equal(await page.locator('.app').evaluate(el => getComputedStyle(el).backgroundColor),color)
  }
  await theme.selectOption('green')
  await page.emulateMedia({colorScheme:'dark'})
  await dlg.getByLabel('保存前自动备份').uncheck()
  assert.equal(await page.evaluate(()=>localStorage.getItem('mdview.themeMode')),'green')
  assert.equal(await page.evaluate(()=>localStorage.getItem('mdview.autoBackup')),'0')
  assert.ok(await dlg.evaluate(el => el.scrollWidth <= el.clientWidth + 1))
  await dlg.getByRole('button',{name:'恢复默认'}).click()
  assert.equal(await theme.inputValue(),'system')
  assert.ok(await dlg.getByLabel('保存前自动备份').isChecked())
  await dlg.getByRole('button',{name:'完成'}).click()
  assert.match(await editor().innerText(),/修改/)
  assert.ok(await page.locator('.app.dark').count())
})

test('P2 ZIP uses unsaved source and current imageRoot, rejects missing and traversal paths', async () => {
  await page.setViewportSize({width:1280,height:800})
  await open('打包.md','无图片')
  const pack = async text => {
    await editor().focus()
    await page.keyboard.press('Control+a')
    await page.keyboard.insertText(text)
    await click('更多')
    await click('打包 ZIP')
  }
  await pack('![img](../outside.png)')
  await page.locator('.status').filter({hasText:'安全的相对路径'}).waitFor()
  assert.ok(await page.evaluate(() => !window.zipArgs))
  await page.evaluate(() => { window.imageResults = { 'missing.png': { error: 'image-missing' } } })
  await pack('![img](missing.png)')
  await page.locator('.status').filter({hasText:'missing.png'}).waitFor()
  await page.evaluate(() => { window.imageResults = { 'large.png': { error: 'image-too-large' } } })
  await pack('![img](large.png)')
  await page.locator('.status').filter({hasText:'large.png'}).waitFor()
  assert.match(await editor().innerText(), /large\.png/)
  assert.equal(await page.locator('.dirty-dot').count(),1)
  await page.locator('.status').filter({hasText:'图片未能打包'}).waitFor()
  assert.ok(await page.evaluate(() => !window.zipArgs))
  await page.evaluate(b64 => { window.imageResults = { 'a.png?v=1#x': { mime: 'image/png', b64 } } }, PNG_1PX)
  const text = '---\nimageRoot: 新%20目录\n---\n![A](a.png?v=1#x) ![B](a.png?v=1#x)'
  await pack(text)
  await page.waitForFunction(() => !!window.zipArgs)
  const args = await page.evaluate(() => window.zipArgs)
  const {unzipSync, strFromU8} = await import('fflate')
  const files = unzipSync(Buffer.from(args[1],'base64'))
  assert.equal(strFromU8(files['打包.md']),text)
  assert.equal(Buffer.from(files['新 目录/a.png']).toString('base64'),PNG_1PX)
  assert.equal(Object.keys(files).length,2)
  assert.equal(await page.locator('.dirty-dot').count(),1)
})

test('P2 long document keeps the last search hit visible and reaches the end', async () => {
  await page.setViewportSize({ width: 360, height: 800 })
  const text = Array.from({length: 1700}, (_, i) => '第' + i + '段 ' + '长文'.repeat(24)).join('\n\n')
  await openPreview('长文定位.md', text + '\n\n最后一段 LongEnd')
  await page.keyboard.press('Control+f')
  await page.getByLabel('查找内容').fill('LongEnd')
  await page.waitForFunction(() => {
    const mark = document.querySelector('.preview mark.find-current')
    const bounds = document.querySelector('.preview').getBoundingClientRect()
    return mark && mark.getBoundingClientRect().top >= bounds.top && mark.getBoundingClientRect().bottom <= bounds.bottom
  })
  await page.keyboard.press('Escape')
  await page.locator('.preview').evaluate(el => { el.scrollTop = el.scrollHeight })
  await page.waitForFunction(() => parseFloat(document.querySelector('.progress-bar').style.width) > 99)
})

test('RC revoked SAF access keeps clean and dirty text without provider details', async () => {
  const path = await openTracked('授权.md', '保留正文')
  await page.evaluate(path => {
    window.fileStateErrors = { [path]: 'Permission Denial: opening provider ProcessRecord' }
    window.__bridgeEmit('mdview:file-changed', 'null')
  }, path)
  const message = page.locator('.status').filter({ hasText: '请重新授权' })
  await message.waitFor({state:'attached', timeout:2000})
  assert.match(await editor().innerText(), /保留正文/)
  await editor().focus()
  await page.keyboard.insertText('未保存')
  await page.evaluate(() => window.__bridgeEmit('mdview:file-changed', 'null'))
  await page.waitForTimeout(150)
  assert.equal(await page.getByText('文件已在磁盘上被修改').count(), 0)
  assert.match(await editor().innerText(), /未保存/)
  assert.doesNotMatch(await page.locator('body').innerText(), /ProcessRecord/)
})

test('Android picker resume preserves an unchanged document and detects real changes', async () => {
  const path = await openTracked('授权.md', '原文')
  await page.evaluate(() => {
    window.previous = window.file
    window.__bridgeEmit('mdview:file-changed', 'null')
  })
  await page.waitForTimeout(150)
  assert.doesNotMatch(await page.locator('.status').innerText(), /已重新加载/)
  await page.evaluate(path => {
    window.fileStates[path].sha256 = 'sha-v2'
    window.previous = { ...window.file, content: '外部更新', sha256: 'sha-v2' }
    window.__bridgeEmit('mdview:file-changed', 'null')
  }, path)
  await editor().filter({ hasText: '外部更新' }).waitFor()
  await editor().focus()
  await page.keyboard.insertText('修改')
  await page.evaluate(() => window.__bridgeEmit('mdview:file-changed', 'null'))
  await page.waitForTimeout(150)
  assert.equal(await page.getByText('文件已在磁盘上被修改').count(), 0)
  await page.evaluate(path => {
    window.fileStates[path].sha256 = 'sha-v3'
    window.__bridgeEmit('mdview:file-changed', 'null')
  }, path)
  await page.getByText('文件已在磁盘上被修改').waitFor()
  assert.match(await editor().innerText(), /修改/)
})

for (const readError of [false, true]) {
  test('v0.4.1 external change after write, read failure=' + readError, async () => {
    const path = await openTracked('A.md', 'old')
    await page.keyboard.insertText('x')
    await page.evaluate(({ p, fail }) => {
      window.afterSave = () => {
        window.fileStates[p].sha256 = 'external'
        if (fail) window.fileStateErrors = { [p]: 'temporary error' }
      }
    }, { p: path, fail: readError })
    await click('保存')
    await page.locator('.dirty-dot').waitFor({ state: 'hidden' })
    await page.evaluate(() => { window.fileStateErrors = {}; window.afterSave = null })
    await editor().focus()
    await page.keyboard.insertText('y')
    await click('保存')
    await page.locator('.conflict-modal').waitFor({ timeout: 2000 })
    await click('取消')
    assert.equal(await page.evaluate(p => window.fileStates[p].sha256, path), 'external')
    assert.match(await editor().innerText(), /y/)
  })
}

test('v0.4.1 unreadable save-as destination blocks writes', async () => {
  await openTracked('a.md', 'initial')
  await page.keyboard.insertText('x')
  await page.evaluate(() => {
    window.savePath = 'content://test/exists.md'
    window.fileStateErrors = { [window.savePath]: 'permission denied' }
  })
  await page.keyboard.press('Control+Shift+s')
  await page.waitForFunction(() => window.saved || document.querySelector('.save-error'))
  assert.equal(await page.evaluate(() => window.saved), undefined)
  assert.equal(await page.locator('.dirty-dot').count(), 1)
})

async function delayFirstWrite() {
  await page.evaluate(() => {
    const bridge = window.__bridge
    const call = bridge.__bridgeCall.bind(bridge)
    bridge.__bridgeCall = (id, method, args) => {
      if (method !== 'SaveFile') return call(id, method, args)
      bridge.__bridgeCall = call
      window.releaseSave = () => call(id, method, args)
    }
  })
  await page.keyboard.press('Control+s')
  await page.waitForFunction(() => !!window.releaseSave)
}

test('v0.4.1 a delayed save retains newer edits and advances the baseline', async () => {
  await openTracked('A.md', 'v1')
  await page.keyboard.insertText('x')
  await delayFirstWrite()
  await page.keyboard.insertText('y')
  await page.evaluate(() => window.releaseSave())
  assert.equal(await page.locator('.dirty-dot').count(), 1)
  await click('保存')
  await page.waitForFunction(() => window.saved[1].includes('y') || document.querySelector('.conflict-modal'))
  assert.equal(await page.locator('.conflict-modal').count(), 0)
  assert.equal(await page.evaluate(() => window.saved[1]), 'xyv1')
})

test('v0.4.1 PDF retains caption, ordered rows and footer across pages', async () => {
  await page.setViewportSize({ width: 1280, height: 800 })
  const rows = Array.from({ length: 115 }, (_, i) => 'ROW' + i)
  const table = '<table><caption>CAPTEST</caption><thead><tr><th>Title</th></tr></thead><tbody>' +
    rows.map(row => '<tr><td>' + row + '</td></tr>').join('') +
    '</tbody><tfoot><tr><td>SUMTEST</td></tr></tfoot></table>'
  await openTracked('T.md', table)
  await click('更多')
  await click('导出 PDF')
  const sheets = page.locator('.pdf-preview-sheet')
  await page.waitForFunction(() => /^共 \d+ 页/.test(document.querySelector('.pdf-page-count')?.textContent || ''))
  assert.ok(await sheets.count() > 1)
  assert.deepEqual(await sheets.locator('tbody tr').allTextContents(), rows)
  assert.deepEqual(await sheets.locator('caption, tfoot').allTextContents(), ['CAPTEST', 'SUMTEST'])
  assert.equal(await sheets.first().locator('caption').count(), 1)
  assert.equal(await sheets.last().locator('tfoot').count(), 1)
})

test('v0.4.1 reconfirm a second external change and guard save-as to the original', async () => {
  const path = await openTracked('file.md', 'old')
  await page.keyboard.insertText('x')
  await page.evaluate(p => {
    window.savePath = p
    window.fileStates[p].sha256 = 'version-2'
  }, path)
  await page.keyboard.press('Control+Shift+s')
  const modal = page.locator('.conflict-modal')
  await modal.waitFor()
  await page.evaluate(p => { window.fileStates[p].sha256 = 'version-3' }, path)
  await click('确认覆盖')
  await modal.filter({ hasText: '再次发生变化' }).waitFor()
  assert.equal(await page.evaluate(() => window.saved), undefined)
  await click('确认覆盖')
  await page.locator('.dirty-dot').waitFor({ state: 'hidden' })
  assert.deepEqual(await page.evaluate(() => window.opLog), ['backup:' + path, 'save:' + path])
})

test('v0.4.1 UTF-8 remedy keeps original encoding on cancel and backs up existing destination', async () => {
  await openTracked('legacy.md', 'old', { encoding: 'iso-8859-1' })
  await page.keyboard.insertText('中')
  await page.evaluate(() => {
    window.failSave = true
    window.failSaveMessage = 'encoding-unmappable'
    window.savePath = ''
  })
  await click('保存')
  await click('另存为 UTF-8')
  assert.equal(await page.locator('.enc').innerText(), 'ISO-8859-1')
  assert.equal(await page.locator('.dirty-dot').count(), 1)
  await click('保存')
  await page.evaluate(() => {
    window.failSave = false
    window.savePath = 'content://test/out.md'
    window.fileStates[window.savePath] = { exists: true, sha256: 'dest', size: 4 }
    window.opLog = []
  })
  await click('另存为 UTF-8')
  await page.locator('.dirty-dot').waitFor({ state: 'hidden' })
  assert.deepEqual(await page.evaluate(() => window.opLog), ['backup:content://test/out.md', 'save:content://test/out.md'])
  assert.deepEqual(await page.evaluate(() => window.saved), ['content://test/out.md', '中old', 'utf-8', 'lf'])
})

test('v0.4.1 completing a save after a switch cannot clear the next document', async () => {
  await openTracked('A.md', 'v1')
  await page.keyboard.insertText('x')
  await delayFirstWrite()
  await page.evaluate(() => {
    window.file = { path: 'content://test/B.md', name: 'B.md', content: 'second', sha256: 'initial' }
  })
  await page.keyboard.press('Control+o')
  await click('继续打开')
  await page.locator('.path').filter({ hasText: 'B.md' }).waitFor()
  await editor().focus()
  await page.keyboard.press('Control+Home')
  await page.keyboard.insertText('y')
  await page.evaluate(() => window.releaseSave())
  await page.waitForFunction(() => window.saved)
  assert.equal(await page.locator('.dirty-dot').count(), 1)
  await click('保存')
  await page.locator('.dirty-dot').waitFor({ state: 'hidden' })
  assert.deepEqual(await page.evaluate(() => window.saved.slice(0, 2)), ['content://test/B.md', 'ysecond'])
})

test('v0.4.1 failed UTF-8 destination backup preserves encoding and edits', async () => {
  await openTracked('legacy.md', 'old', { encoding: 'iso-8859-1' })
  await page.keyboard.insertText('中')
  await page.evaluate(() => {
    window.failSave = true
    window.failSaveMessage = 'encoding-unmappable'
  })
  await click('保存')
  await page.evaluate(() => {
    window.failSave = false
    window.failBackup = true
    window.savePath = 'content://test/out.md'
    window.fileStates[window.savePath] = { exists: true, sha256: 'dest', size: 4 }
  })
  await click('另存为 UTF-8')
  await page.locator('.save-error').filter({ hasText: '自动备份失败' }).waitFor()
  assert.equal(await page.evaluate(() => window.saved), undefined)
  assert.equal(await page.locator('.enc').innerText(), 'ISO-8859-1')
  assert.equal(await page.locator('.dirty-dot').count(), 1)
  assert.match(await editor().innerText(), /中/)
})

test('round2 IME commit without a final change updates dirty state, draft and saved bytes', async () => {
  await openTracked('IME.md', 'alpha')
  await page.keyboard.press('Control+End')
  const cdp = await page.context().newCDPSession(page)
  await cdp.send('Input.imeSetComposition', { text: 'shuru', selectionStart: 5, selectionEnd: 5 })
  await page.waitForFunction(() => document.querySelector('.cm-content').innerText.includes('shuru'))
  await page.waitForTimeout(120)
  await cdp.send('Input.imeSetComposition', { text: '输入', selectionStart: 2, selectionEnd: 2 })
  await page.waitForFunction(() => document.querySelector('.cm-content').innerText.includes('输入'))
  await cdp.send('Input.insertText', { text: '输入' })
  await editor().blur()
  assert.equal(await page.locator('.dirty-dot').count(), 1)
  await page.waitForFunction(() => Object.values(window.drafts || {}).includes('alpha输入'))
  await click('保存')
  await page.locator('.dirty-dot').waitFor({ state: 'hidden' })
  assert.equal(await page.evaluate(() => window.saved[1]), 'alpha输入')
})

test('round2 editing with search open keeps the cursor and matches up to date', async () => {
  await openTracked('search.md', 'foo foo')
  await page.keyboard.press('Control+f')
  await page.getByLabel('查找内容').fill('foo')
  await editor().focus()
  await page.keyboard.press('Control+End')
  await page.keyboard.insertText('x')
  await page.keyboard.insertText('y')
  assert.equal(await editor().innerText(), 'foo fooxy')
})

for (const action of ['background', 'save']) {
  test('round2 delayed draft handles ' + action + ' while writing', async () => {
    const key = sha1(await openTracked('draft.md', 'a'))
    await page.evaluate(() => { window.delayDraft = true })
    await page.keyboard.press('Control+End')
    await page.keyboard.insertText('b')
    await page.waitForFunction(() => !!window.finishDraft)
    await page.keyboard.insertText('c')
    if (action === 'save') {
      await click('保存')
      await page.locator('.dirty-dot').waitFor({ state: 'hidden' })
      await page.waitForFunction(() => window.clearDraftCalls === 1)
    } else {
      await page.evaluate(() => {
        Object.defineProperty(document, 'visibilityState', { value: 'hidden' })
        document.dispatchEvent(new Event('visibilitychange'))
      })
    }
    await page.evaluate(() => window.finishDraft())
    if (action === 'save') {
      await page.waitForFunction(() => window.clearDraftCalls === 2)
      assert.equal(await page.evaluate(k => window.drafts[k], key), undefined)
    } else {
      await page.waitForFunction(k => window.drafts?.[k] === 'abc', key)
    }
  })
}

for (const label of ['导出 HTML', '导出 PDF', '打包 ZIP']) {
  test('P2 export retry after loading fails for ' + label, async () => {
    await openTracked('retry.md', 'original')
    await editor().focus()
    await page.keyboard.insertText('unsaved')
    await page.route('**/export-tools.ts*', route => route.abort(), { times: 1 })
    const start = async () => { await click('更多'); await click(label) }
    await start()
    await page.locator('.status').filter({ hasText: '加载失败' }).waitFor()
    assert.equal(await page.locator('.pdf-dialog').count(), 0)
    await start()
    if (label === '导出 PDF') {
      await page.locator('.pdf-dialog').waitFor()
      await page.locator('.pdf-dialog .pdf-btn').filter({ hasText: '取消' }).click()
    } else {
      await page.locator('.status').filter({ hasText: '已导出' }).waitFor()
    }
    assert.match(await editor().innerText(), /unsaved/)
    assert.equal(await page.locator('.dirty-dot').count(), 1)
  })
}

test('P2-01 recursive workspace search, skipped files, precise jump and late cancellation',async()=>{
  await workspace()
  await workspaceFiles(1)
  await page.evaluate(()=>{
    window.tree='D:/目录'
    window.nodes={'':[{name:'资料',id:'dir',directory:true}],dir:[
      {name:'文档0.md',id:'content://test/0',directory:false},{name:'失效.md',id:'missing',directory:false}]}
    window.files['content://test/0'].content='标题\n\n正文 WVD 中文\n'
  })
  await click('选择文件夹')
  await click('全文搜索')
  assert.equal(await page.evaluate(()=>window.scanned),undefined)
  await page.getByLabel('工作区关键词').fill('wvd 中文')
  await click('开始搜索')
  await page.getByText(/跳过.*失效.md/).waitFor()
  const hit=page.locator('.workspace-hit').first()
  assert.match(await hit.innerText(),/资料\/文档0.md.*3/)
  await hit.click()
  await page.locator('.path').filter({hasText:'文档0.md'}).waitFor()
  await page.evaluate(()=>window.pauseScan=true)
  await click('开始搜索')
  await page.waitForFunction(()=>!!window.finishScan)
  await click('停止搜索')
  await page.evaluate(()=>window.finishScan())
  await page.waitForTimeout(310)
  assert.equal(await page.locator('.workspace-hit').count(),0)
})

test('P2-01 1000 documents 50 MiB first result and completion',async()=>{
  await workspace()
  await page.evaluate(()=>{
    window.tree='D:/资料'
    window.nodes={'':Array.from({length:1000},(_,i)=>({name:i+'.md',id:String(i),directory:false}))}
    window.scanText='match\n'+'a'.repeat(52423)
  })
  await click('选择文件夹')
  await click('全文搜索')
  await page.getByLabel('工作区关键词').fill('match')
  const t=Date.now()
  await click('开始搜索')
  await page.locator('.workspace-hit').first().waitFor()
  console.log('P2 first ms',Date.now()-t)
  assert.ok(Date.now()-t<1000)
  await page.getByText(/已读取 1000/).waitFor({timeout:20000})
  assert.equal(await page.evaluate(()=>window.scanned.length),1000)
})

test('P2-02 bookmarks and favorites survive reload, move with text and never save',async()=>{
  await workspace()
  await workspaceFiles(2)
  await openNative(0)
  await click('收藏与书签')
  await click('收藏当前文件')
  await click('添加段落书签')
  await openNative(1)
  assert.equal(await page.evaluate(()=>window.saved),undefined)
  await page.reload()
  if(!await page.locator('.workspace-pane').isVisible()) await page.locator('.pane-toggle').first().click()
  await click('收藏与书签')
  await workspaceFiles(2)
  await page.evaluate(()=>window.files['content://test/0'].content='前言\n\n# 标题0\n\n正文')
  await page.locator('.saved-place').last().click()
  await page.locator('.path').filter({hasText:'文档0.md'}).waitFor()
  await page.locator('.status').filter({hasText:'第 3 行'}).waitFor()
  await page.getByRole('button',{name:'删除书签'}).click()
  await click('取消收藏')
  assert.equal(await page.locator('.saved-place').count(),0)
  assert.equal(await page.evaluate(()=>window.saved),undefined)
})

test('P2-04 incremental split marks update after edits and reopening find',async()=>{
  await page.setViewportSize({width:1280,height:800})
  await openTracked('长.md',Array.from({length:1200},(_,i)=>'段落'+i).join('\n\n'))
  await click('分屏')
  const marks=page.locator('.preview mark.find-hit')
  await page.keyboard.press('Control+f')
  await page.getByLabel('查找内容').fill('段落1199')
  await marks.first().waitFor({state:'attached'})
  await editor().focus()
  await page.keyboard.press('Control+End')
  await page.keyboard.insertText('\n\n段落1199')
  await page.waitForFunction(()=>document.querySelectorAll('.preview mark.find-hit').length===2)
  await page.keyboard.press('Escape')
  await marks.first().waitFor({state:'detached'})
  await page.keyboard.press('Control+f')
  await page.getByLabel('查找内容').fill('段落1199')
  await page.waitForFunction(()=>document.querySelectorAll('.preview mark.find-hit').length===2)
})

test('P2-02 mobile drawer invalid bookmark is reported without editing',async()=>{
  await workspace(360)
  await workspaceFiles(1)
  await openNative(0)
  await click('文档 · 1')
  await click('收藏与书签')
  await click('添加段落书签')
  await click('收起工作区')
  await click('编辑')
  await editor().focus()
  await page.keyboard.press('Control+a')
  await page.keyboard.insertText('新段落')
  await click('文档 · 1')
  await page.locator('.saved-place').click()
  await page.locator('.status').filter({hasText:'位置已失效'}).waitFor({state:'attached'})
  assert.match(await editor().innerText(),/新段落/)
  assert.equal(await page.evaluate(()=>window.saved),undefined)
})

test('RC leaving workspace cancels a picker opened while dirty',async()=>{
  await workspace()
  await workspaceFiles(2)
  await openNative(0)
  await click('编辑')
  await editor().focus()
  await page.keyboard.insertText('保留编辑')
  await page.evaluate(()=>{window.delayOpen=true;window.file=window.files['content://test/1']})
  await click('打开')
  await page.waitForFunction(()=>!!window.finishOpen)
  await click('返回单文档模式')
  await page.evaluate(()=>window.finishOpen())
  await page.waitForTimeout(100)
  assert.match(await editor().textContent(),/保留编辑/)
  assert.equal(await page.locator('.dirty-dot').count(),1)
})

test('RC recovery keeps two independent drafts when reopening the original',async()=>{
  const key=sha1('content://test/0')
  await page.addInitScript(k=>{localStorage.setItem('mdview.multi','1');window.drafts={[k]:'恢复副本'}},key)
  await page.reload()
  await click('恢复')
  await workspaceFiles(1)
  await openNative(0)
  await click('编辑')
  await editor().focus()
  await page.keyboard.insertText('原文件的新内容')
  await page.evaluate(()=>window.dispatchEvent(new Event('pagehide')))
  await page.waitForFunction(k=>window.drafts[k]?.includes('原文件的新内容'),key)
  assert.ok(await page.evaluate(()=>Object.values(window.drafts).includes('恢复副本')))
})

test('RC recovery detects changes made before restart and pins pending tabs first',async()=>{
  const paths=Array.from({length:12},(_,i)=>'content://test/'+i)
  const key=sha1(paths[0])
  await page.addInitScript(({paths,key})=>{
    localStorage.setItem('mdview.multi','1')
    localStorage.setItem('mdview.workspace.session', JSON.stringify({current:paths[0],documents:paths.map(path=>({path,mode:'edit'}))}))
    window.files=Object.fromEntries(paths.map(path=>[path,{name:path+'.md',path,content:'外部新版',sha256:'updated'}]))
    window.fileStates={[paths[0]]:{exists:true,sha256:'updated'}}
    window.drafts={[key]:'崩溃前的编辑'}
  },{paths,key})
  await page.reload()
  await click('恢复')
  await page.evaluate(()=>window.__bridgeEmit('mdview:file-changed','null'))
  await page.waitForTimeout(100)
  assert.equal(await page.getByText('文件已在磁盘上被修改').count(),0)
  await click('保存')
  await page.waitForTimeout(150)
  assert.equal(await page.evaluate(()=>window.saved),undefined)
  assert.equal(await page.locator('.conflict-modal').count(),1)
  assert.deepEqual(await page.evaluate(()=>window.firstPins),paths)
})

test('RC Windows Save As alias cannot bypass a changed original',async()=>{
  await page.setViewportSize({width:1280,height:800})
  const path=await openTracked('Sample.md','原文',{path:'D:/Notes/Sample.md'})
  await editor().focus()
  await page.keyboard.insertText('编辑')
  await page.evaluate(p=>{
    window.savePath='d:/notes/sample.MD'
    window.fileStates[p]=window.fileStates[window.savePath]={exists:true,sha256:'external'}
  },path)
  await click('另存为')
  await page.locator('.conflict-modal').waitFor()
  assert.equal(await page.evaluate(()=>window.saved),undefined)
  await click('确认覆盖')
  await page.waitForFunction(()=>!!window.saved)
  assert.equal(await page.evaluate(()=>window.saved[0]),path)
})

test('RC workspace dark/light layout stays usable across viewport changes',async()=>{
  await workspace(320)
  await click('全文搜索')
  for(const width of [320,360,720,1024,1536]){
    await page.setViewportSize({width,height:640})
    if(!await page.locator('.workspace-pane').isVisible()) await page.locator('.pane-toggle').first().click()
    for (const colorScheme of ['dark','light']) {
      await page.emulateMedia({colorScheme})
      await page.waitForTimeout(60)
      assert.ok(await page.evaluate(()=>{
        const panel=document.querySelector('.workspace-pane')
        const box=panel.getBoundingClientRect()
        return document.body.scrollWidth<=innerWidth && box.left>=0 && box.right<=innerWidth &&
          Array.from(panel.querySelectorAll('button')).filter(b=>b.offsetWidth).every(b=>b.getBoundingClientRect().right<=box.right+1)
      }),width+' '+colorScheme)
    }
  }
})
