// Main-thread bridge to the regex search worker. Literal searches stay
// synchronous (fast and ReDoS-free); regex searches are offloaded and bounded
// by a timeout so an expensive pattern cannot block the UI.
import {
  MAX_SEARCH_MATCHES,
  type SearchOptions,
  type TextMatch,
} from './search'

export interface SearchTextsResult {
  results: { matches: TextMatch[]; capped: boolean }[]
  error: string
  capped: boolean
}

const unavailable = '后台搜索不可用，请关闭正则表达式后重试'
const SEARCH_TIMEOUT_MS = 1500

let worker: Worker | null = null
let seq = 0
let pending: {
  id: number
  resolve: (result: SearchTextsResult) => void
  timer: ReturnType<typeof setTimeout>
} | null = null

function cancelPendingWorker(reason: string) {
  if (pending) {
    clearTimeout(pending.timer)
    const done = pending
    pending = null
    done.resolve({ results: [], error: reason, capped: false })
  }
  if (worker) {
    worker.terminate()
    worker = null
  }
}

export function searchTextsAsync(
  texts: string[],
  query: string,
  options: SearchOptions,
  limit = MAX_SEARCH_MATCHES,
  timeoutMs = SEARCH_TIMEOUT_MS,
): Promise<SearchTextsResult> {
  if (!query) return Promise.resolve({ results: [], error: '', capped: false })
  // A new query supersedes any in-flight regex: kill it so a stuck pattern
  // cannot delay the new search.
  if (pending) cancelPendingWorker('搜索已取消')
  try {
    if (!worker) {
      worker = new Worker(new URL('./search.worker.ts', import.meta.url), { type: 'module' })
    }
  } catch {
    return Promise.resolve({ results: [], error: unavailable, capped: false })
  }
  const id = ++seq
  const w = worker
  return new Promise<SearchTextsResult>((resolve) => {
    const timer = setTimeout(() => {
      if (pending && pending.id === id) {
        cancelPendingWorker('正则表达式过于复杂，搜索已取消')
      }
    }, timeoutMs)
    pending = { id, resolve, timer }
    w.onmessage = (ev: MessageEvent) => {
      const data = ev.data as { id: number; results: SearchTextsResult['results']; error: string; capped?: boolean }
      if (!pending || data.id !== pending.id) return
      clearTimeout(pending.timer)
      const p = pending
      pending = null
      p.resolve({
        results: Array.isArray(data.results) ? data.results : [],
        error: typeof data.error === 'string' ? data.error : '',
        capped: data.capped === true,
      })
    }
    w.onerror = () => {
      if (pending && pending.id === id) {
        cancelPendingWorker(unavailable)
      }
    }
    try {
      w.postMessage({ id, texts, query, options, limit })
    } catch {
      cancelPendingWorker(unavailable)
    }
  })
}
