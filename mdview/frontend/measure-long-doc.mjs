// Long-document latency harness (v0.3.1).
// Run after `npm run build` from mdview/frontend:
//   node measure-long-doc.mjs [--runs=20] [--warmup=3]
// Measures production dist in headless Edge (Chromium on other platforms) at
// 1280x800 against the simulated desktop @bridge, using repeated headings,
// bold text and inline code. Reports open latency (trigger -> preview contains
// the end marker + two animation frames) and edit-to-preview latency (keystroke
// -> preview contains the inserted token, including the preview debounce).
import { chromium } from 'playwright-core'
import { preview } from 'vite'

const args = Object.fromEntries(process.argv.slice(2).map((a) => {
  const [k, v] = a.replace(/^--/, '').split('=')
  return [k, v ?? 'true']
}))
const RUNS = Number(args.runs || 20)
const WARMUP = Number(args.warmup || 3)
const SAMPLES = [
  { name: '100 KiB', bytes: 100 * 1024 },
  { name: '1 MiB', bytes: 1024 * 1024 },
]

function makeDoc(targetBytes, id) {
  const encoder = new TextEncoder()
  const marker = `PERF_END_${id}`
  let doc = ''
  let i = 0
  while (encoder.encode(doc).length < targetBytes - 120) {
    const n = ++i
    doc += `## 章节 ${n}\n\n**加粗文本内容 ${n}** 与 \`inlineCode${n}\` 示例，以及普通段落文字用于填满文档体积。\n\n`
  }
  doc += `\n\n${marker}\n`
  return { content: doc, bytes: encoder.encode(doc).length, marker }
}

function median(values) {
  const sorted = [...values].sort((a, b) => a - b)
  const mid = Math.floor(sorted.length / 2)
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2
}
function percentile(values, p) {
  const sorted = [...values].sort((a, b) => a - b)
  return sorted[Math.min(sorted.length - 1, Math.floor((sorted.length - 1) * p))]
}
const fmt = (n) => `${n.toFixed(1)} ms`

let server
let browser
try {
  server = await preview({ preview: { host: '127.0.0.1', port: 0 } })
  browser = await chromium.launch({ channel: process.platform === 'win32' ? 'msedge' : undefined })
  const results = []
  for (const sample of SAMPLES) {
    if (args.search && sample.name !== '1 MiB') continue
    const doc = makeDoc(sample.bytes, sample.name.replace(/\s+/g, '_'))
    for (const mode of ['split', 'preview', 'edit']) {
      if (args.search && mode !== 'split') continue
      const page = await browser.newPage({ viewport: { width: 1280, height: 800 } })
      page.setDefaultTimeout(30000)
      await page.addInitScript((viewMode) => {
        try { localStorage.setItem('mdview.viewMode', viewMode) } catch {}
        window.__perfDoc = null
        window.__hostCall = async (method, ...callArgs) => {
          const d = window.__perfDoc
          if (method === 'OpenFile' || method === 'ReadFileAt') return d
          if (method === 'GetStartupFile') return ''
          if (method === 'GetRecents') return []
          if (method === 'ListDrafts') return []
          if (method === 'CheckForUpdate') return {}
          return null
        }
        window.runtime = { EventsOnMultiple() {}, EventsOn() {}, BrowserOpenURL() {} }
        window.go = { main: { App: new Proxy({}, {
          get: (_, m) => (...callArgs) => window.__hostCall(m, ...callArgs),
        }) } }
      }, mode)
      await page.goto(server.resolvedUrls.local[0])
      await page.locator('.app').waitFor()
      await page.waitForFunction((m) => {
        const el = document.querySelector('.app')
        return document.querySelector('.mode-' + m) || (m === 'split' && document.querySelector('.mode-split'))
      }, mode)

      let openSeq = 0
      const openOnce = async () => {
        const seq = ++openSeq
        const uniqueMarker = `${doc.marker}_${seq}`
        const name = `perf-${seq}.md`
        const file = {
          path: `C:/perf/${name}`,
          name,
          content: `${doc.content}\n\n${uniqueMarker}\n`,
          encoding: 'utf-8',
          newline: 'lf',
        }
        return page.evaluate(async ({ file, marker, mode }) => {
          window.__perfDoc = file
          const t0 = performance.now()
          document.querySelector('.file-actions button').click()
          const updated = () => {
            if (mode === 'edit') {
              return document.querySelector('.path')?.textContent?.includes(file.name)
            }
            const pv = document.querySelector('.preview')
            return pv && pv.textContent.includes(marker)
          }
          await new Promise((resolve, reject) => {
            const deadline = t0 + 30000
            const check = () => {
              if (updated()) {
                requestAnimationFrame(() => requestAnimationFrame(() => resolve()))
              } else if (performance.now() > deadline) {
                reject(new Error('open timeout; status=' + document.querySelector('.status')?.textContent))
              } else {
                requestAnimationFrame(check)
              }
            }
            requestAnimationFrame(check)
          })
          return performance.now() - t0
        }, { file, marker: uniqueMarker, mode })
      }

      // Warmup opens.
      for (let i = 0; i < WARMUP; i++) await openOnce()
      const openTimes = []
      for (let i = 0; i < RUNS; i++) openTimes.push(await openOnce())

      const editTimes = []
      if (mode === 'split') {
        if (args.search) {
          await page.keyboard.press('Control+f')
          await page.getByLabel('查找内容').fill('章节 88')
          await page.locator('.preview mark.find-hit').first().waitFor({state:'attached'})
        }
        await page.locator('.cm-content').click()
        await page.keyboard.press('Control+End')
        for (let i = 0; i < WARMUP; i++) {
          const token = `PERF_WARM_${i}`
          await page.keyboard.insertText(`\n${token}`)
          await page.waitForFunction((t) => document.querySelector('.preview')?.textContent?.includes(t), token)
        }
        for (let i = 0; i < RUNS; i++) {
          const token = `PERF_TOKEN_${i}_${Date.now()}`
          const t0 = await page.evaluate(() => performance.now())
          await page.keyboard.insertText(`\n${token}`)
          await page.waitForFunction((t) => document.querySelector('.preview')?.textContent?.includes(t), token)
          const t1 = await page.evaluate(() => performance.now())
          editTimes.push(t1 - t0)
          if (args.verbose) console.log('  edit', (t1 - t0).toFixed(1), 'ms')
        }
      } else if (mode === 'edit') {
        // Edit-mode latency: input event -> two animation frames (preview work
        // is deferred, so editor/UI responsiveness is what matters here).
        await page.locator('.cm-content').click()
        await page.keyboard.press('Control+End')
        for (let i = 0; i < WARMUP; i++) {
          await page.keyboard.insertText(`\nPERF_EDIT_WARM_${i}`)
        }
        for (let i = 0; i < RUNS; i++) {
          await page.evaluate(() => {
            window.__editTiming = new Promise((resolve) => {
              const t0 = performance.now()
              const onInput = () => {
                document.removeEventListener('input', onInput, true)
                requestAnimationFrame(() => requestAnimationFrame(() => resolve(performance.now() - t0)))
              }
              document.addEventListener('input', onInput, true)
            })
          })
          await page.keyboard.insertText(`\nPERF_EDIT_${i}_${Date.now()}`)
          editTimes.push(await page.evaluate(() => window.__editTiming))
        }
      }
      const row = {
        sample: sample.name,
        bytes: doc.bytes,
        mode,
        open: {
          n: openTimes.length,
          median: median(openTimes),
          p95: percentile(openTimes, 0.95),
          min: Math.min(...openTimes),
        },
        edit: editTimes.length
          ? {
              n: editTimes.length,
              median: median(editTimes),
              p95: percentile(editTimes, 0.95),
              min: Math.min(...editTimes),
            }
          : null,
      }
      results.push(row)
      console.log(JSON.stringify(row))
      await page.close()
    }
  }
  console.log('\nSUMMARY')
  console.log('| sample | mode | open median | open p95 | edit median | edit p95 | runs |')
  console.log('| --- | --- | ---: | ---: | ---: | ---: | ---: |')
  for (const r of results) {
    console.log(`| ${r.sample} | ${r.mode} | ${fmt(r.open.median)} | ${fmt(r.open.p95)} | ${r.edit ? fmt(r.edit.median) : '-'} | ${r.edit ? fmt(r.edit.p95) : '-'} | ${r.open.n} |`)
  }
} finally {
  await browser?.close()
  server?.httpServer.close()
}
