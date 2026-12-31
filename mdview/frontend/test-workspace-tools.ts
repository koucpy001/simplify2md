import assert from 'node:assert/strict'
import {bookmark, locate, compareLines} from './src/lib/workspace-tools'

const mark=bookmark('folder/file.md','file.md','标题\n\n正文\n后文',2)!
assert.equal(mark.line,3)
assert.equal(locate(mark,'前言\n标题\n\n正文\n后文'),4)
assert.equal(locate(mark,'正文\n不同\n正文\n后文'),3)
assert.equal(locate(mark,'正文\n后文\n正文\n后文'),0)
assert.equal(locate(mark,'无原段落'),0)
assert.equal(compareLines('a\r\nb','a\nb').count,0)
assert.deepEqual(compareLines('a\nb\nc','a\nx\ny\nb\nc\nz').changes.map(c=>c.text),['x','y','z'])
assert.equal(compareLines('a\n'.repeat(5000),'b\n'.repeat(5000)).changes.length,300)
const long='x'.repeat(100000)
assert.ok(compareLines(long+'甲',long+'乙').changes[1].text.includes('乙'))
console.log('workspace bookmarks and backup comparison OK')
