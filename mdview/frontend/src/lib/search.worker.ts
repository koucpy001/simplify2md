// Dedicated worker for regex search (v0.4.0 P1-04). Complex or catastrophic
// patterns run off the main thread; the caller can terminate a stuck worker
// after its timeout instead of freezing the editor.
import {
  MAX_SEARCH_MATCHES,
  compileSearchRegex,
  findMatchesWithRegex,
  type SearchOptions,
} from './search'

interface SearchWorkerRequest {
  id: number
  texts: string[]
  query: string
  options: SearchOptions
  limit: number
}

const scope = self as unknown as {
  onmessage: ((ev: MessageEvent<SearchWorkerRequest>) => void) | null
  postMessage(message: unknown): void
}

scope.onmessage = (ev: MessageEvent<SearchWorkerRequest>) => {
  const { id, texts, query, options, limit } = ev.data
  const compiled = compileSearchRegex(query, options)
  if (!compiled.ok) {
    scope.postMessage({ id, error: compiled.error, results: [] })
    return
  }
  const results: { matches: ReturnType<typeof findMatchesWithRegex>['matches']; capped: boolean }[] = []
  let remaining = Math.min(limit, MAX_SEARCH_MATCHES)
  let capped = false
  for (const text of texts) {
    if (remaining <= 0) {
      capped = true
      results.push({ matches: [], capped: false })
      continue
    }
    const out = findMatchesWithRegex(text, compiled.regex, remaining)
    if (out.capped) capped = true
    results.push({ matches: out.matches, capped: out.capped })
    remaining -= out.matches.length
  }
  scope.postMessage({ id, error: '', results, capped })
}
