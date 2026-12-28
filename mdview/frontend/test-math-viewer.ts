// v0.4.0 P1-02 pure math viewer helpers.
import assert from 'node:assert/strict'
import {
  MATH_MAX_ZOOM,
  clampMathState,
  clampMathZoom,
  decodeMathSource,
  encodeMathSource,
  fitMathScale,
  locateMathSource,
  mathContentTransform,
  mathScalePercent,
  panMathBy,
  toggleMathZoom,
  zoomMathAt,
} from './src/lib/math-viewer'

const raw = '\\begin{aligned}\na &= \\frac{1}{2} \\\\\nb &= \\sqrt{x^2 + y^2} % 100%\n\\end{aligned}'
assert.equal(decodeMathSource(encodeMathSource(raw)), raw)
assert.equal(decodeMathSource('bad%ZZ'), 'bad%ZZ')
assert.equal(decodeMathSource(undefined), '')

assert.equal(clampMathZoom(0.1), 0.5)
assert.equal(clampMathZoom(99), MATH_MAX_ZOOM)
assert.equal(clampMathZoom(Number.NaN), 1)
assert.deepEqual(clampMathState({ zoom: 1, x: 50, y: 50 }, { width: 400, height: 200 }, { width: 800, height: 600 }), {
  zoom: 1,
  x: 0,
  y: 0,
})
// Zoomed content larger than the viewport can pan to its edges.
assert.deepEqual(clampMathState({ zoom: 4, x: 9999, y: -9999 }, { width: 400, height: 200 }, { width: 800, height: 600 }), {
  zoom: 4,
  x: 400,
  y: -100,
})
const base = { width: 400, height: 200 }
const view = { width: 800, height: 600 }
const zoomed = zoomMathAt({ zoom: 1, x: 0, y: 0 }, 2, { x: 500, y: 300 }, base, view)
assert.deepEqual(zoomed, { zoom: 2, x: 0, y: 0 })
const zoomedOffCenter = zoomMathAt(
  { zoom: 1, x: 0, y: 0 },
  2,
  { x: 450, y: 200 },
  base,
  { width: 600, height: 400 },
)
assert.deepEqual(zoomedOffCenter, { zoom: 2, x: -100, y: 0 })
const edited = panMathBy({ zoom: 4, x: 0, y: 0 }, 50, 25, base, { width: 600, height: 400 })
assert.deepEqual(edited, { zoom: 4, x: 50, y: 25 })
assert.deepEqual(toggleMathZoom({ zoom: 1, x: 0, y: 0 }, { x: 400, y: 300 }, base, view), { zoom: 2, x: 0, y: 0 })
assert.deepEqual(toggleMathZoom({ zoom: 3, x: 30, y: 10 }, { x: 400, y: 300 }, base, view), {
  zoom: 1,
  x: 0,
  y: 0,
})

// Fit scale shrinks gigantic matrices but never upscales small inline formulas.
assert.equal(fitMathScale({ width: 200, height: 80 }, { width: 768, height: 640 }), 1)
const fit = fitMathScale({ width: 4000, height: 400 }, { width: 800, height: 600 })
assert.equal(fit, 0.2)
assert.equal(mathContentTransform(fit, { zoom: 2, x: 10, y: -5 }), 'translate(10px, -5px) scale(0.4)')
assert.equal(mathScalePercent(fit, { zoom: 2, x: 0, y: 0 }), 40)
assert.equal(fitMathScale({ width: 0, height: 0 }, { width: 800, height: 600 }), 1)

const source = '# Title\n\nInline $a+b$ here.\n\n$$\n\\begin{matrix}1&2\\\\3&4\\end{matrix}\n$$\n'
const located = locateMathSource(source, '\\begin{matrix}1&2\\\\3&4\\end{matrix}', 5)
assert.equal(located.exact, true)
assert.equal(located.line, 6)
assert.equal(source.slice(located.from, located.to), '\\begin{matrix}1&2\\\\3&4\\end{matrix}')
const fallback = locateMathSource('one\ntwo\nthree', 'missing', 2)
assert.equal(locateMathSource('$bad$\n\n$bad$', 'bad', 3).line, 3)
assert.equal(locateMathSource('x before $x$', 'x', 1).from, 10)
assert.equal(locateMathSource('$x$ then $x$', 'x', 1, 1).from, 10)
assert.equal(fallback.exact, false)
assert.equal(fallback.line, 2)
assert.equal(fallback.from, 4)
assert.equal(fallback.to, 7)
const clamped = locateMathSource('one\ntwo', 'missing', 99)
assert.equal(clamped.line, 2)
console.log('math viewer policies OK')
