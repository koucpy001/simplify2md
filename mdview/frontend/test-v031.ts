// Pure-policy gates for v0.3.1 reading features.
// Run: npx tsx test-v031.ts
import assert from 'node:assert/strict'
import {
  DEFAULT_READING_SETTINGS,
  parseReadingSettings,
  sanitizeReadingSettings,
  serializeReadingSettings,
  readingSettingsCssVars,
} from './src/lib/reading-settings'
import {
  MAX_READING_POSITIONS,
  getReadingPosition,
  moveReadingPosition,
  parseReadingPositions,
  pickAnchorIndex,
  positionKey,
  putReadingPosition,
  serializeReadingPositions,
} from './src/lib/reading-position'
import {
  LIGHTBOX_MAX_ZOOM,
  clampLightboxState,
  clampLightboxZoom,
  originalLightboxZoom,
  panLightboxBy,
  toggleLightboxZoom,
  wheelZoomFactor,
  zoomLightboxAt,
} from './src/lib/lightbox'
import { initialThemeMode, resolveTheme } from './src/lib/mobile-ui'
import { LruCache } from './src/lib/lru'

// ---- reading settings -------------------------------------------------------
assert.deepEqual(parseReadingSettings(null), DEFAULT_READING_SETTINGS)
assert.deepEqual(parseReadingSettings('not-json'), DEFAULT_READING_SETTINGS)
assert.deepEqual(parseReadingSettings('{"font":"bogus","fontSize":999,"lineHeight":-1,"width":"x"}'), {
  font: 'system',
  fontSize: 24,
  lineHeight: 1.4,
  width: 760,
})
const parsed = parseReadingSettings(JSON.stringify({ font: 'serif', fontSize: 18, lineHeight: 1.9, width: 900 }))
assert.deepEqual(parsed, { font: 'serif', fontSize: 18, lineHeight: 1.9, width: 900 })
assert.equal(parseReadingSettings(serializeReadingSettings(parsed)).fontSize, 18)
assert.equal(sanitizeReadingSettings({ fontSize: 16.7 }).fontSize, 17)
const vars = readingSettingsCssVars(parsed)
assert.equal(vars['--reading-font-size'], '18px')
assert.equal(vars['--reading-line-height'], '1.9')
assert.equal(vars['--reading-width'], '900px')
assert.match(vars['--reading-font'], /Songti|SimSun/)
console.log('reading settings OK')

// ---- reading positions ------------------------------------------------------
let store = parseReadingPositions(null)
store = putReadingPosition(store, positionKey('a.md'), { line: 42, index: 5, fraction: 0.25 })
store = putReadingPosition(store, positionKey('b.md'), { line: 9, index: 1, fraction: 0.5 })
store = putReadingPosition(store, positionKey(''), { line: 1, index: 0, fraction: -0.1 })
assert.deepEqual(getReadingPosition(store, 'a.md'), { line: 42, index: 5, fraction: 0.25 })
assert.deepEqual(getReadingPosition(store, 'untitled'), { line: 1, index: 0, fraction: -0.1 })
assert.equal(parseReadingPositions(serializeReadingPositions(store))['b.md'].line, 9)
assert.deepEqual(parseReadingPositions('garbage'), {})
assert.equal(parseReadingPositions('[1,2]')['0'], undefined)
let capped = {}
for (let i = 0; i < MAX_READING_POSITIONS + 5; i++) {
  capped = putReadingPosition(capped, 'doc' + i, { line: i + 1, index: i, fraction: 0 })
}
assert.equal(Object.keys(capped).length, MAX_READING_POSITIONS)
assert.equal(getReadingPosition(capped, 'doc0'), null)
assert.ok(getReadingPosition(capped, 'doc' + (MAX_READING_POSITIONS + 4)))
const moved = moveReadingPosition(store, 'a.md', 'renamed.md')
assert.equal(getReadingPosition(moved, 'a.md'), null)
assert.equal(getReadingPosition(moved, 'renamed.md').line, 42)
// pickAnchorIndex prefers the last block at/before the saved line, falls back by index.
assert.equal(pickAnchorIndex([1, 10, 20, 30], { line: 15, index: 0, fraction: 0 }), 1)
assert.equal(pickAnchorIndex([1, 10, 20, 30], { line: 99, index: 0, fraction: 0 }), 3)
assert.equal(pickAnchorIndex([10, 20], { line: 3, index: 0, fraction: 0 }), 0)
assert.equal(pickAnchorIndex([], { line: 3, index: 0, fraction: 0 }), -1)
console.log('reading positions OK')

// ---- theme mode -------------------------------------------------------------
assert.equal(initialThemeMode({ stored: null, legacyStored: null, systemPrefersDark: true }), 'system')
assert.equal(initialThemeMode({ stored: 'system', legacyStored: 'dark', systemPrefersDark: true }), 'system')
assert.equal(initialThemeMode({ stored: null, legacyStored: 'dark', systemPrefersDark: false }), 'dark')
assert.equal(initialThemeMode({ stored: 'light', legacyStored: 'dark', systemPrefersDark: true }), 'light')
assert.equal(initialThemeMode({ stored: 'garbage', legacyStored: null, systemPrefersDark: null }), 'system')
assert.equal(resolveTheme('system', true), 'dark')
assert.equal(resolveTheme('system', false), 'light')
assert.equal(resolveTheme('light', true), 'light')
assert.equal(resolveTheme('dark', false), 'dark')
console.log('theme mode OK')

// ---- lightbox ---------------------------------------------------------------
const base = { width: 400, height: 300 }
const view = { width: 1000, height: 800 }
assert.equal(clampLightboxZoom(0.2), 1)
assert.equal(clampLightboxZoom(99), LIGHTBOX_MAX_ZOOM)
assert.equal(clampLightboxZoom(Number.NaN), 1)
assert.deepEqual(clampLightboxState({ zoom: 1, x: 50, y: -50 }, base, view), { zoom: 1, x: 0, y: 0 })
// At 2x the image is 800x600, still inside the 1000x800 viewport -> stays centered.
assert.deepEqual(clampLightboxState({ zoom: 2, x: 200, y: 200 }, base, view), { zoom: 2, x: 0, y: 0 })
// At 4x the image is 1600x1200 -> pan bounds 300 / 200: edges reachable.
assert.deepEqual(clampLightboxState({ zoom: 4, x: 9999, y: -9999 }, base, view), { zoom: 4, x: 300, y: -200 })
// Zoom keeps the image point under the pointer fixed.
const zoomed = zoomLightboxAt({ zoom: 1, x: 0, y: 0 }, 2, { x: 500, y: 400 }, base, view)
assert.equal(zoomed.zoom, 2)
// Pointer at centre leaves the image centred.
assert.deepEqual(zoomed, { zoom: 2, x: 0, y: 0 })
// Pointer off-centre at high zoom anchors to the image coordinate.
const anchorZoom = zoomLightboxAt({ zoom: 4, x: 0, y: 0 }, 6, { x: 800, y: 500 }, base, view)
const beforeX = (800 - view.width / 2 - 0) / 4
const afterX = (800 - view.width / 2 - anchorZoom.x) / 6
assert.ok(Math.abs(beforeX - afterX) < 1e-9)
// Double-tap toggles fit <-> 2x; pan clamps to the edge.
assert.deepEqual(toggleLightboxZoom({ zoom: 1, x: 0, y: 0 }, { x: 500, y: 400 }, base, view), { zoom: 2, x: 0, y: 0 })
assert.deepEqual(toggleLightboxZoom({ zoom: 3, x: 40, y: 20 }, { x: 500, y: 400 }, base, view), { zoom: 1, x: 0, y: 0 })
assert.deepEqual(panLightboxBy({ zoom: 4, x: 0, y: 0 }, 9999, -9999, base, view), { zoom: 4, x: 300, y: -200 })
assert.equal(originalLightboxZoom({ width: 1600, height: 1200 }, base), 4)
assert.equal(originalLightboxZoom({ width: 200, height: 150 }, base), 1)
assert.ok(wheelZoomFactor(-100) > 1)
assert.ok(wheelZoomFactor(100) < 1)
assert.equal(wheelZoomFactor(Number.NaN), 1)
console.log('lightbox OK')

// ---- LRU delete (image retry clears one failed entry) ----------------------
const cache = new LruCache()
cache.set('a', '')
cache.set('b', 'data:x')
cache.delete('a')
assert.equal(cache.has('a'), false)
assert.equal(cache.get('b'), 'data:x')
cache.delete('missing')
console.log('lru delete OK')

console.log('\nV0.3.1 PURE POLICIES OK')
