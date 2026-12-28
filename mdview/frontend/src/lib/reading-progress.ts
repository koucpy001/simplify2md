// v0.4.0 P1-01: immersive reading preferences and reading progress metrics.
// Pure functions so percent / remaining-time edge cases (empty, short, end,
// invalid scroll metrics) are testable without a browser.

export interface ImmersivePrefs {
  keepAwake: boolean
  showProgressBar: boolean
}

export const IMMERSIVE_PREFS_STORAGE_KEY = 'mdview.immersivePrefs'

export const DEFAULT_IMMERSIVE_PREFS: ImmersivePrefs = {
  keepAwake: false,
  showProgressBar: true,
}

export function parseImmersivePrefs(raw: string | null | undefined): ImmersivePrefs {
  if (!raw) return { ...DEFAULT_IMMERSIVE_PREFS }
  try {
    const parsed = JSON.parse(raw) as Record<string, unknown>
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      return { ...DEFAULT_IMMERSIVE_PREFS }
    }
    return {
      keepAwake: typeof parsed.keepAwake === 'boolean' ? parsed.keepAwake : DEFAULT_IMMERSIVE_PREFS.keepAwake,
      showProgressBar:
        typeof parsed.showProgressBar === 'boolean'
          ? parsed.showProgressBar
          : DEFAULT_IMMERSIVE_PREFS.showProgressBar,
    }
  } catch {
    return { ...DEFAULT_IMMERSIVE_PREFS }
  }
}

export function serializeImmersivePrefs(prefs: ImmersivePrefs): string {
  return JSON.stringify({
    keepAwake: prefs.keepAwake === true,
    showProgressBar: prefs.showProgressBar !== false,
  })
}

export const DEFAULT_READING_WORDS_PER_MINUTE = 300

export interface ReadingMetricsInput {
  scrollTop: number
  scrollHeight: number
  clientHeight: number
  totalWords: number
  wordsPerMinute?: number
}

export interface ReadingMetrics {
  percent: number
  remainingMinutes: number
  remainingLabel: string
  atEnd: boolean
  empty: boolean
}

/**
 * Reading metrics from the preview scroll box. Empty documents report 0%;
 * non-empty documents that fit on one screen report 100% ("到末尾显示 100%"),
 * and remaining time is derived from the unscrolled share of `totalWords`.
 */
export function computeReadingMetrics(input: ReadingMetricsInput): ReadingMetrics {
  const words = Number.isFinite(input.totalWords) ? Math.max(0, input.totalWords) : 0
  const wpm =
    Number.isFinite(input.wordsPerMinute) && (input.wordsPerMinute as number) > 0
      ? (input.wordsPerMinute as number)
      : DEFAULT_READING_WORDS_PER_MINUTE
  if (words === 0) {
    return { percent: 0, remainingMinutes: 0, remainingLabel: '—', atEnd: false, empty: true }
  }
  const scrollHeight = Number.isFinite(input.scrollHeight) ? Math.max(0, input.scrollHeight) : 0
  const clientHeight = Number.isFinite(input.clientHeight) ? Math.max(0, input.clientHeight) : 0
  const scrollTop = Number.isFinite(input.scrollTop) ? input.scrollTop : 0
  const max = scrollHeight - clientHeight
  let percent: number
  if (max <= 0) {
    percent = 100
  } else {
    percent = Math.min(100, Math.max(0, (scrollTop / max) * 100))
  }
  if (percent > 99.999) percent = 100
  const atEnd = percent >= 100
  const remainingMinutes = atEnd
    ? 0
    : Math.max(1, Math.ceil(((100 - percent) / 100) * (words / wpm)))
  const remainingLabel = atEnd ? '已读完' : `约 ${remainingMinutes} 分钟`
  return { percent, remainingMinutes, remainingLabel, atEnd, empty: false }
}

export function formatReadingPercent(percent: number): number {
  if (!Number.isFinite(percent)) return 0
  return Math.min(100, Math.max(0, Math.round(percent)))
}

export interface ChapterEntry {
  line: number
  text: string
}

/** Text of the last heading at/before `line`; '' before the first heading. */
export function currentChapterName(outline: ChapterEntry[], line: number): string {
  let name = ''
  let best = -1
  for (const item of outline) {
    if (item.line <= 0 || item.line > line) continue
    if (item.line >= best) {
      best = item.line
      name = item.text
    }
  }
  return name
}
