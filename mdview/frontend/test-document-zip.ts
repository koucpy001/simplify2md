import assert from 'node:assert/strict'
import { unzipSync, strFromU8 } from 'fflate'
import { zipImagePath, packDocument } from './src/lib/document-zip'

for (const unsafe of ['../secret.png', '..%2Fsecret.png', 'a/../../b.png', 'C:\\dir\\a.png', '/root.png',
  '%2e%2e/secret.jpg', 'data:bad', 'a/NUL.txt', 'a/.. /x', 'a./x.png', '//share/image.png']) {
  assert.throws(() => zipImagePath(unsafe, ''))
}
assert.throws(() => zipImagePath('a.png', '../assets'))
assert.throws(() => zipImagePath('a%2fb.png', ''))
assert.equal(zipImagePath('图%201.png', './素材'), '素材/图 1.png')
assert.equal(zipImagePath('图%201+a.png?v=1#id', 'my%20pics'), 'my pics/图 1+a.png')
assert.equal(zipImagePath('a%23b.jpg#hash', ''), 'a#b.jpg')
for (const root of ['%2e%2e', 'a%2Fb', '%5croot', '/', '/dir', 'C:/a']) {
  assert.throws(() => zipImagePath('a.jpg', root))
}
const source = '![a](a/图%201.png)\n![b](b/图%201.png)\n![a](a/图%201.png)'
const archive = packDocument('测试.md', source, new Map([
  ['a/图 1.png', new Uint8Array([1])], ['b/图 1.png', new Uint8Array([2])],
]))
const files = unzipSync(new Uint8Array(await archive.arrayBuffer()))
assert.equal(strFromU8(files['测试.md']), source)
assert.equal(files['a/图 1.png'][0], 1)
assert.equal(files['b/图 1.png'][0], 2)
assert.equal(Object.keys(files).length, 3)
assert.throws(() => packDocument('a.md', '', new Map([['../escape', new Uint8Array()]])))
assert.throws(() => packDocument('a.md', '', new Map([['A.md', new Uint8Array()]])))
for (const paths of [['a', 'a/b'], ['a/b', 'a']]) {
  assert.throws(() => packDocument('note.md', '', new Map(paths.map(path => [path, new Uint8Array()]))))
}
console.log('ZIP path and roundtrip checks passed')
