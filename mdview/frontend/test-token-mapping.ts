// Encoding recovery and image failure token mapping. Save-as runs in test-editor-ui.mjs.
// Run: npx tsx test-token-mapping.ts

import assert from 'node:assert/strict'
import {
  ENCODING_UNMAPPABLE,
  isEncodingUnmappable,
  remedyForToken,
} from './src/lib/encoding-token'
import {
  IMAGE_TOKENS,
  classifyImageFailure,
  imageStatusHint,
  imageTokenOf,
} from './src/lib/image-token'

// ---- pure mapping: token -> remedy -----------------------------------------

assert.strictEqual(remedyForToken(`encoding-unmappable: cannot represent content as ISO-8859-1`), 'save-as-utf8')
assert.strictEqual(remedyForToken(ENCODING_UNMAPPABLE), 'save-as-utf8')
assert.strictEqual(remedyForToken('cancelled'), 'none')
assert.strictEqual(remedyForToken('some other bridge error'), 'none')
assert.strictEqual(remedyForToken(''), 'none')
assert.strictEqual(remedyForToken(undefined), 'none')
assert.strictEqual(remedyForToken(null), 'none')
assert.strictEqual(remedyForToken(42), 'none')
assert.strictEqual(remedyForToken(new Error('encoding-unmappable: x')), 'none', 'an Error object is not a message string')

assert.strictEqual(isEncodingUnmappable('encoding-unmappable: x'), true)
assert.strictEqual(isEncodingUnmappable('cancelled'), false)
assert.strictEqual(isEncodingUnmappable(undefined), false)

console.log('mapping OK: encoding-unmappable -> save-as-utf8, everything else -> none')

// ---- image tokens (plan todo 13f) ------------------------------------------
// The Kotlin resolver rejects relative-image failures with one of these five
// stable tokens; the frontend maps them to informational status hints. The set
// is asserted here so a token rename breaks the gate instead of silently
// showing a raw error string.

const IMAGE_TOKEN_VALUES = Object.values(IMAGE_TOKENS)
assert.deepStrictEqual(
  [...IMAGE_TOKEN_VALUES].sort(),
  [
    'image-denied',
    'image-load-failed',
    'image-missing',
    'image-not-in-tree',
    'image-permission',
    'image-too-large',
    'image-tree-cancelled',
    'image-unsupported-format',
    'image-unsupported-provider',
  ],
  'the image token set must be the v0.3.1 plan tokens',
)

assert.strictEqual(imageTokenOf('image-not-in-tree: /x.png'), IMAGE_TOKENS.NOT_IN_TREE)
assert.strictEqual(imageTokenOf('image-unsupported-provider'), IMAGE_TOKENS.UNSUPPORTED_PROVIDER)
assert.strictEqual(imageTokenOf('image-too-large: 7MB'), IMAGE_TOKENS.TOO_LARGE)
assert.strictEqual(imageTokenOf('image-denied'), IMAGE_TOKENS.DENIED)
assert.strictEqual(imageTokenOf('image-tree-cancelled'), IMAGE_TOKENS.TREE_CANCELLED)
assert.strictEqual(imageTokenOf('image-missing: x.png'), IMAGE_TOKENS.MISSING)
assert.strictEqual(imageTokenOf('image-permission'), IMAGE_TOKENS.PERMISSION)
assert.strictEqual(imageTokenOf('image-unsupported-format: .txt'), IMAGE_TOKENS.UNSUPPORTED_FORMAT)
assert.strictEqual(imageTokenOf('image-load-failed'), IMAGE_TOKENS.LOAD_FAILED)
assert.strictEqual(imageTokenOf('cancelled'), null)
assert.strictEqual(imageTokenOf(''), null)
assert.strictEqual(imageTokenOf(undefined), null)
assert.strictEqual(imageTokenOf(null), null)
assert.strictEqual(imageTokenOf(42), null)
assert.strictEqual(imageTokenOf(new Error('image-too-large')), null, 'an Error object is not a message string')

for (const token of IMAGE_TOKEN_VALUES) {
  assert.ok(imageStatusHint(token).length > 0, `token ${token} must map to a non-empty hint`)
}
assert.strictEqual(imageStatusHint('cancelled'), '')
assert.strictEqual(imageStatusHint(''), '')
assert.strictEqual(imageStatusHint(undefined), '')
assert.strictEqual(imageStatusHint('image-superseded'), '', 'internal superseded token is not user-facing')

console.log('image tokens OK: all plan tokens map to non-empty hints; non-token messages map to empty')

// ---- v0.3.1 failure categories + retry labels --------------------------------
assert.deepStrictEqual(classifyImageFailure('image-missing: x.png'), { kind: 'missing', label: '文件缺失' })
assert.deepStrictEqual(classifyImageFailure('image-permission'), { kind: 'permission', label: '权限不足' })
assert.deepStrictEqual(classifyImageFailure('image-denied'), { kind: 'permission', label: '权限不足' })
assert.deepStrictEqual(classifyImageFailure('image-not-in-tree'), { kind: 'permission', label: '权限不足' })
assert.deepStrictEqual(classifyImageFailure('image-tree-cancelled'), { kind: 'permission', label: '权限不足' })
assert.deepStrictEqual(classifyImageFailure('image-unsupported-format: .txt'), { kind: 'unsupported', label: '格式不支持' })
assert.deepStrictEqual(classifyImageFailure('open C:\\a.png: The system cannot find the file specified.'), {
  kind: 'missing',
  label: '文件缺失',
})
assert.deepStrictEqual(classifyImageFailure('open C:\\a.png: Access is denied.'), { kind: 'permission', label: '权限不足' })
assert.deepStrictEqual(classifyImageFailure('unsupported image type'), { kind: 'unsupported', label: '格式不支持' })
assert.deepStrictEqual(classifyImageFailure('something odd'), { kind: 'other', label: '加载失败' })
assert.deepStrictEqual(classifyImageFailure(new Error('image-missing')), { kind: 'missing', label: '文件缺失' })
console.log('image failure classification OK: missing / permission / unsupported / other')