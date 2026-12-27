// Background markdown parser for split/preview edits (v0.3.1). Keeps the
// heavy markdown-it token allocation off the main thread; stale results are
// discarded by the epoch/sequence check in App.vue before applying.
import { renderMarkdownForWorker } from './markdown'

interface RenderRequest {
  epoch: number
  seq: number
  source: string
}

self.onmessage = (event: MessageEvent<RenderRequest>) => {
  const { epoch, seq, source } = event.data
  try {
    const rendered = renderMarkdownForWorker(source)
    ;(self as unknown as Worker).postMessage({ epoch, seq, rendered })
  } catch (e: unknown) {
    ;(self as unknown as Worker).postMessage({
      epoch,
      seq,
      error: e instanceof Error ? e.message : String(e),
    })
  }
}
