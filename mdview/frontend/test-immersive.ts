// v0.4.0 P1-01 pure policies: immersive reading preferences and metrics.
import assert from 'node:assert/strict'
import {
  DEFAULT_IMMERSIVE_PREFS,
  IMMERSIVE_PREFS_STORAGE_KEY,
  computeReadingMetrics,
  currentChapterName,
  formatReadingPercent,
  parseImmersivePrefs,
  serializeImmersivePrefs,
} from './src/lib/reading-progress'

assert.equal(IMMERSIVE_PREFS_STORAGE_KEY, 'mdview.immersivePrefs')
assert.deepEqual(parseImmersivePrefs(null), DEFAULT_IMMERSIVE_PREFS)
assert.deepEqual(parseImmersivePrefs('not-json'), DEFAULT_IMMERSIVE_PREFS)
assert.deepEqual(parseImmersivePrefs('[]'), DEFAULT_IMMERSIVE_PREFS)
assert.deepEqual(parseImmersivePrefs('{"keepAwake":true,"showProgressBar":false}'), {
  keepAwake: true,
  showProgressBar: false,
})
assert.deepEqual(parseImmersivePrefs('{"keepAwake":"yes","showProgressBar":0}'), DEFAULT_IMMERSIVE_PREFS)
const prefs = { keepAwake: true, showProgressBar: false }
assert.deepEqual(parseImmersivePrefs(serializeImmersivePrefs(prefs)), prefs)

// Top of a long document: 0%, remaining time > 0.
const top = computeReadingMetrics({ scrollTop: 0, scrollHeight: 5000, clientHeight: 1000, totalWords: 900 })
assert.equal(top.percent, 0)
assert.equal(top.remainingMinutes, 3)
assert.equal(top.remainingLabel, '约 3 分钟')
assert.equal(top.atEnd, false)
assert.equal(top.empty, false)
// Halfway through: 50%, rounded remaining time with minimum 1 minute.
const half = computeReadingMetrics({ scrollTop: 2000, scrollHeight: 5000, clientHeight: 1000, totalWords: 900 })
assert.equal(half.percent, 50)
assert.equal(half.remainingMinutes, 2)
// Exactly at the end: 100% and 已读完, clamped past the end.
const end = computeReadingMetrics({ scrollTop: 9999, scrollHeight: 5000, clientHeight: 1000, totalWords: 900 })
assert.equal(end.percent, 100)
assert.equal(end.atEnd, true)
assert.equal(end.remainingMinutes, 0)
assert.equal(end.remainingLabel, '已读完')
// Short non-empty document that fits without scrolling is fully read.
const short = computeReadingMetrics({ scrollTop: 0, scrollHeight: 600, clientHeight: 800, totalWords: 20 })
assert.equal(short.percent, 100)
assert.equal(short.atEnd, true)
// Empty document: 0%, no remaining estimate.
const empty = computeReadingMetrics({ scrollTop: 0, scrollHeight: 800, clientHeight: 800, totalWords: 0 })
assert.equal(empty.percent, 0)
assert.equal(empty.empty, true)
assert.equal(empty.remainingLabel, '—')
// Invalid numbers never produce NaN.
const invalid = computeReadingMetrics({
  scrollTop: Number.NaN,
  scrollHeight: Number.NaN,
  clientHeight: Number.NaN,
  totalWords: 10,
})
assert.equal(invalid.percent, 100)
assert.equal(formatReadingPercent(Number.NaN), 0)
assert.equal(formatReadingPercent(-4), 0)
assert.equal(formatReadingPercent(101), 100)
assert.equal(formatReadingPercent(42.6), 43)

const outline = [
  { line: 1, text: '第一章' },
  { line: 20, text: '1.1 小节' },
  { line: 40, text: '第二章' },
]
assert.equal(currentChapterName(outline, 0), '')
assert.equal(currentChapterName(outline, 1), '第一章')
assert.equal(currentChapterName(outline, 25), '1.1 小节')
assert.equal(currentChapterName(outline, 99), '第二章')
console.log('immersive reading policies OK')
