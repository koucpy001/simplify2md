import {defineConfig} from 'vite'
import vue from '@vitejs/plugin-vue'
import {fileURLToPath} from 'node:url'

// KaTeX's CSS ships every font in woff2 + woff + ttf. WebView2 is Chromium
// and renders woff2, so the other two formats are dead weight in the single
// binary — strip them from the CSS and drop the emitted assets.
function trimKatexFonts() {
  const strip = (css: string): string =>
    css
      .replace(/,\s*url\([^)]*\.woff\)\s*format\(["']?woff["']?\)/g, '')
      .replace(/,\s*url\([^)]*\.ttf\)\s*format\(["']?truetype["']?\)/g, '')
  return {
    name: 'trim-katex-fonts',
    generateBundle(_opts: unknown, bundle: Record<string, {type: string; fileName: string; source?: unknown}>) {
      for (const file of Object.values(bundle)) {
        if (file.type === 'asset' && file.fileName.endsWith('.css')) {
          file.source = strip(String(file.source))
        }
      }
      for (const name of Object.keys(bundle)) {
        if (/KaTeX_[\w-]+\.(woff|ttf)$/.test(name)) {
          delete bundle[name]
        }
      }
    },
  }
}

// https://vitejs.dev/config/
export default defineConfig(({mode, command}) => ({
  plugins: [vue(), trimKatexFonts(), {
    // Emit the module worker in the same Rollup graph so both entry points
    // import one copy of markdown-it, KaTeX and highlight.js.
    name: 'local-chunk-urls',
    resolveId(id) {
      if (id === 'virtual:markdown-worker-url' || id === 'virtual:export-tools-url') return '\0' + id
    },
    load(id) {
      const path = id === '\0virtual:markdown-worker-url' ? '/src/lib/markdown.worker.ts'
        : id === '\0virtual:export-tools-url' ? '/src/lib/export-tools.ts' : null
      if (!path) return
      if (command === 'serve') return `export default "${path}"`
      const ref = this.emitFile({ type: 'chunk', id: fileURLToPath(new URL('.' + path, import.meta.url)) })
      return `export default import.meta.ROLLUP_FILE_URL_${ref}`
    },
  }],
  build: {
    // Small fonts such as Size3 must remain same-origin files under the app CSP.
    assetsInlineLimit: path => /KaTeX_[\w-]+\.woff2$/i.test(path) ? false : undefined,
  },
  resolve: {
    // The platform seam: --mode android bundles the native WebView bridge
    // (which defines __bridgeCall, asserted by android-ci.yml), every other
    // mode bundles the Wails desktop binding.
    alias: {
      '@bridge': fileURLToPath(
        new URL(
          mode === 'android' ? './src/lib/bridge.android.ts' : './src/lib/bridge.wails.ts',
          import.meta.url,
        ),
      ),
    },
  },
}))
