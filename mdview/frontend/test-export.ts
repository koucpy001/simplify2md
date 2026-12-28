// Pure export policy tests for v0.4.0 P1-05/P1-06.
// Run: npx tsx test-export.ts
import {
  buildStandaloneHtml,
  classifyExportImageFailure,
  defaultPdfSettings,
  describeExportError,
  exportDefaultName,
  exportTitleFromName,
  normalizePdfSettings,
  wrapPdfDocument,
} from './src/lib/export-doc'
import { splitHtmlLines } from './src/lib/pdf-paginate'

let failures = 0
function check(name: string, ok: boolean, detail = '') {
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? ' — ' + detail : ''}`)
  if (!ok) failures++
}
function eq<T>(name: string, actual: T, expected: T) {
  const ok = JSON.stringify(actual) === JSON.stringify(expected)
  check(name, ok, ok ? '' : `got ${JSON.stringify(actual)} want ${JSON.stringify(expected)}`)
}

eq('html default name', exportDefaultName('论文.md', 'html'), '论文.html')
eq('pdf default name strips compound ext', exportDefaultName('a.b.markdown', 'pdf'), 'a.b.pdf')
eq('empty default name falls back', exportDefaultName('', 'html'), 'document.html')
eq('path separators stripped from default name', exportDefaultName('dir/sub\\note.txt', 'pdf'), 'note.pdf')
eq('title strips extension', exportTitleFromName('论文.final.md'), '论文.final')
eq('empty title falls back', exportTitleFromName(''), '未命名文档')

eq('missing image classification', classifyExportImageFailure('image-missing: /x/a.png'), {
  kind: 'missing',
  reason: '文件缺失',
})
eq('permission image classification', classifyExportImageFailure('image-permission: denied').kind, 'permission')
eq('tree cancel classification', classifyExportImageFailure('image-tree-cancelled').kind, 'permission')
eq('too-large image classification', classifyExportImageFailure('image-too-large: image larger').kind, 'too-large')
eq('unsupported image classification', classifyExportImageFailure('image-unsupported-format: .txt').kind, 'unsupported')
eq('decode image classification', classifyExportImageFailure('image-decode-failed').kind, 'decode')
eq('remote image classification', classifyExportImageFailure('remote-image').kind, 'remote')

check('busy error is explained', describeExportError('export-busy', 'html').includes('正在进行'))
check('permission error is explained', describeExportError('export-permission: revoked', 'pdf').includes('权限'))
check('write error is explained', describeExportError('export-write-failed: disk full', 'html').includes('写入'))
check('render error is explained', describeExportError('export-render-failed: timeout', 'pdf').includes('生成 PDF'))
check('source guard is explained', describeExportError('export-target-is-source', 'html').includes('原文件'))
check('missing Edge is explained', describeExportError('pdf-renderer-unavailable', 'pdf').includes('Edge'))
check('cancel is explained', describeExportError('cancelled', 'html').includes('已取消'))
check('html error falls back to raw detail', describeExportError('unexpected detail', 'html').includes('unexpected detail'))

const defaults = defaultPdfSettings('论文标题')
eq('default pdf settings', defaults, {
  marginMm: 15,
  headerEnabled: true,
  headerText: '论文标题',
  footerEnabled: true,
  footerText: '',
  pageNumbers: true,
})
eq('normalize clamps margin to supported option', normalizePdfSettings({ marginMm: 99 }).marginMm, 20)
eq('normalize clamps tiny margin', normalizePdfSettings({ marginMm: 1 }).marginMm, 10)
eq('normalize keeps strings/booleans safe', normalizePdfSettings({ headerText: 123 as unknown as string }).headerText, '')

const html = buildStandaloneHtml({
  title: '标题 <x>',
  bodyHtml: '<h1>正文</h1><span class="hljs-keyword">const</span>',
  baseCss: '.preview{color:#111}',
  extraCss: '.export-app{background:#fff}',
  dark: true,
})
check('html is a complete document', html.startsWith('<!DOCTYPE html>') && html.includes('</html>'))
check('html sets charset and viewport', html.includes('<meta charset="utf-8"') && html.includes('name="viewport"'))
check('html embeds body and css', html.includes('<h1>正文</h1>') && html.includes('.preview{color:#111}') && html.includes('.export-app{background:#fff}'))
check('html escapes title', html.includes('<title>标题 &lt;x&gt;</title>') && !html.includes('<title>标题 <x>'))
check('html is script-free', !/<script\b/i.test(html))
check(
  'html CSP forbids scripts and external fetches',
  html.includes("default-src 'none'") &&
    html.includes("script-src 'none'") &&
    html.includes("img-src data:") &&
    html.includes("font-src data:") &&
    html.includes("connect-src 'none'"),
)
check('html dark class reflected', html.includes('class="app export-app dark"'))

const pdf = wrapPdfDocument({
  title: '论文 <标题>',
  pagesHtml: '<section class="pdf-page">page</section>',
  baseCss: '.preview{color:#111}',
})
check('pdf document is complete and script-free', pdf.startsWith('<!DOCTYPE html>') && pdf.includes('</html>') && !/<script\b/i.test(pdf))
check('pdf uses A4 zero-margin page box', /@page\s*\{[^}]*size:\s*A4;[^}]*margin:\s*0;/i.test(pdf))
check('pdf embeds pages and css', pdf.includes('<section class="pdf-page">page</section>') && pdf.includes('.preview{color:#111}'))
check('pdf escapes title', pdf.includes('<title>论文 &lt;标题&gt;</title>'))
check('pdf forces light export app', pdf.includes('class="app export-app"') && !pdf.includes('export-app dark'))
check('pdf includes CSP', pdf.includes("script-src 'none'") && pdf.includes("img-src data:"))

eq('splitHtmlLines preserves hljs spans across lines', splitHtmlLines('<span class="k">a\nb</span>c'), [
  '<span class="k">a</span>',
  '<span class="k">b</span>c',
])
eq('splitHtmlLines handles empty lines', splitHtmlLines('<span class="s">a</span>\n\n<span class="s">b</span>'), [
  '<span class="s">a</span>',
  '',
  '<span class="s">b</span>',
])
eq('splitHtmlLines plain escaped text', splitHtmlLines('a &lt; b\nc'), ['a &lt; b', 'c'])

if (failures) {
  console.error(`\n${failures} export checks failed.`)
  process.exit(1)
}
console.log('\nEXPORT PURE OK: all checks hold.')
