import assert from 'node:assert/strict'
import { undo, redo } from '@codemirror/commands'
import { createMarkdownState } from './src/lib/cm-editor'
import { createDocumentSession, documentKey, useDocumentSessions } from './src/lib/document-session'

const docs = ['D:/一/论文.md', 'D:/二/论文.md', '', ''].map((path, i) => {
  const doc = createDocumentSession({ path, content: '正文', encoding: 'utf-8', newline: i % 2 ? 'lf' : 'crlf', sha256: String(i) })
  doc.editor = createMarkdownState(doc.source, false, () => {})
  doc.imageRoot = 'root-' + i
  doc.anchor = { line: i + 1, index: i, fraction: 0 }
  return doc
})
assert.equal(new Set(docs.map(documentKey)).size, 4)
const sessions = useDocumentSessions()
const source = sessions.field('source')
let state: import('@codemirror/state').EditorState | undefined
for (let i = 0; i < 100; i++) {
  const n = i % docs.length
  const doc = docs[n]
  state = sessions.activate(doc, state)!
  assert.equal(source.value, i < docs.length ? '正文' : '正文' + n)
  const target = { state, dispatch(tr: import('@codemirror/state').Transaction) { target.state = tr.state } }
  if (i < docs.length) target.dispatch(target.state.update({ changes: { from: 2, insert: String(n) }, selection: { anchor: 3 } }))
  assert.equal(target.state.selection.main.head, 3)
  assert.ok(undo(target))
  assert.equal(target.state.doc.toString(), '正文')
  assert.ok(redo(target))
  state = target.state.update({ selection: { anchor: 3 } }).state
  source.value = state.doc.toString()
  assert.equal(source.value, '正文' + n)
  assert.equal(doc.anchor?.line, n + 1)
  assert.equal(doc.imageRoot, 'root-' + n)
  assert.equal(doc.baseline, String(n))
  assert.equal(doc.fileNewline, n % 2 ? 'lf' : 'crlf')
}
