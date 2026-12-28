// v0.4.0 P1-04 pure search/replace engine.
import assert from 'node:assert/strict'
import {
  MAX_SEARCH_MATCHES,
  compileSearchRegex,
  expandReplacement,
  findMatchesInText,
  replaceAllText,
  replaceAllowed,
  replaceBlockedReason,
  replaceSingleText,
  replacementEdits,
  searchScope,
} from './src/lib/search'

// Literal matching: Chinese + case sensitivity.
const text = 'Apple apple 苹果 APPLE\n第二行 apple'
const insensitive = findMatchesInText(text, 'apple', { caseSensitive: false, regex: false })
assert.equal(insensitive.error, '')
assert.equal(insensitive.matches.length, 4)
assert.equal(insensitive.matches[0].from, 0)
assert.equal(insensitive.matches[1].from, 6)
const sensitive = findMatchesInText(text, 'apple', { caseSensitive: true, regex: false })
assert.equal(sensitive.matches.length, 2)
assert.deepEqual(sensitive.matches.map((m) => m.from), [6, text.lastIndexOf('apple')])
const chinese = findMatchesInText('中文关键词和另一个中文关键词', '关键词', { caseSensitive: true, regex: false })
assert.equal(chinese.matches.length, 2)

// Literal queries are escaped: special regex characters match literally.
const literalDots = findMatchesInText('a.b axb a.b', 'a.b', { caseSensitive: true, regex: false })
assert.equal(literalDots.matches.length, 2)

// Regex mode with captures and multiline anchors.
const regex = findMatchesInText('foo1\nbar2\nfoo3', '^foo(\\d)$', { caseSensitive: true, regex: true })
assert.equal(regex.matches.length, 2)
assert.deepEqual(regex.matches[0].groups, ['1'])
assert.equal(regex.matches[1].text, 'foo3')
const regexI = findMatchesInText('Foo foo', 'foo', { caseSensitive: false, regex: true })
assert.equal(regexI.matches.length, 2)

// Invalid regex returns an error and no matches.
const invalid = findMatchesInText('abc', '(', { caseSensitive: true, regex: true })
assert.equal(invalid.matches.length, 0)
assert.match(invalid.error, /正则表达式无效/)
assert.equal(compileSearchRegex('(', { caseSensitive: true, regex: true }).ok, false)

// Zero-length matches are skipped, never looped, never replaced.
for (const pattern of ['a*', '^', '$', 'x?']) {
  const out = findMatchesInText('aaab', pattern, { caseSensitive: true, regex: true })
  assert.equal(out.error, '', pattern)
  assert.ok(out.matches.every((m) => m.to > m.from), pattern)
  const replaced = replaceAllText('aaab', out.matches, '-', true)
  assert.equal(typeof replaced, 'string')
}
const zeroOnly = findMatchesInText('bbbb', 'a*', { caseSensitive: true, regex: true })
assert.equal(zeroOnly.matches.length, 0)
assert.equal(replaceAllText('bbbb', zeroOnly.matches, 'X', true), 'bbbb')
const anchoredEnd = findMatchesInText('abc', '$', { caseSensitive: true, regex: true })
assert.equal(anchoredEnd.matches.length, 0)

// Match cap stops huge result sets and flags capped.
const many = 'a'.repeat(MAX_SEARCH_MATCHES + 50)
const capped = findMatchesInText(many, 'a', { caseSensitive: true, regex: false }, 100)
assert.equal(capped.matches.length, 100)
assert.equal(capped.capped, true)
assert.equal(findMatchesInText('abc', '', { caseSensitive: false, regex: false }).matches.length, 0)

// Replacement expansion and replacement text preservation.
assert.equal(expandReplacement('plain $1', { text: 'x', groups: ['y'] }, false), 'plain $1')
assert.equal(expandReplacement('[$1]-$&-$2-$$', { text: 'ab', groups: ['A', 'B'] }, true), '[A]-ab-B-$')
assert.equal(expandReplacement('$9', { text: 'ab', groups: ['A'] }, true), '$9')
const m = findMatchesInText('foo123bar', '(\\d+)', { caseSensitive: true, regex: true }).matches
assert.equal(replaceSingleText('foo123bar', m[0], '<$1>', true), 'foo<123>bar')
const allMatches = findMatchesInText('a1 b22 c333', '([a-z])(\\d+)', { caseSensitive: true, regex: true }).matches
assert.deepEqual(replacementEdits(allMatches, '$2$1', true), [
  { from: 0, to: 2, insert: '1a' },
  { from: 3, to: 6, insert: '22b' },
  { from: 7, to: 11, insert: '333c' },
])
assert.equal(replaceAllText('a1 b22 c333', allMatches, '$2$1', true), '1a 22b 333c')
// Special replacement characters stay literal when regex mode is off.
assert.equal(
  replaceAllText('a.b a.b', findMatchesInText('a.b a.b', 'a.b', { caseSensitive: true, regex: false }).matches, '$&', false),
  '$& $&',
)

// Scope/replace permission policy.
assert.equal(searchScope('preview'), 'rendered')
assert.equal(searchScope('edit'), 'source')
assert.equal(searchScope('split'), 'source')
assert.equal(replaceAllowed('preview', false), false)
assert.equal(replaceAllowed('edit', true), false)
assert.equal(replaceAllowed('split', true), false)
assert.equal(replaceAllowed('edit', false), true)
assert.equal(replaceAllowed('split', false), true)
assert.match(replaceBlockedReason('preview', false), /源码/)
assert.match(replaceBlockedReason('edit', true), /只读/)
assert.equal(replaceBlockedReason('split', false), '')
console.log('search/replace engine OK')
