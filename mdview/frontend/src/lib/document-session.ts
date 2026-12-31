import { computed, shallowReactive, shallowRef } from 'vue'
import type { ViewMode } from './mobile-ui'
import type { EditorState } from '@codemirror/state'
import type { OpenResultLike } from './bridge.types'
import type { ReadingAnchor } from './reading-position'

// 40 hex characters fit both native draft stores, including older installations.
function unnamedKey() {
  return Array.from(crypto.getRandomValues(new Uint8Array(20)), b => b.toString(16).padStart(2, '0')).join('')
}

export function createDocumentSession(file?: OpenResultLike, recoveryKey?: string) {
  return shallowReactive({
    filePath: file?.path || '',
    source: file?.content || '',
    fileEnc: file?.encoding || 'utf-8',
    fileNewline: file?.newline || 'lf',
    readonly: file?.readonly === true,
    currentName: file?.name || '',
    baseline: file?.sha256 || '',
    // The disk seen at startup may differ from the version a draft was based on.
    recoveredFrom: null as string | null,
    unnamed: recoveryKey || (file?.path ? '' : unnamedKey()),
    imageRoot: null as string | null,
    mode: undefined as ViewMode | undefined,
    folds: new Set<number>(),
    editorTop: 0,
    dirty: false,
    saving: false,
    anchor: null as ReadingAnchor | null,
    editor: null as EditorState | null,
  })
}

export type DocumentSession = ReturnType<typeof createDocumentSession>
export function documentKey(doc: DocumentSession) {
  return doc.filePath || doc.unnamed
}

export function useDocumentSessions() {
  const active = shallowRef(createDocumentSession())
  function field<K extends keyof DocumentSession>(key: K) {
    return computed({
      get: () => active.value[key],
      set: (value: DocumentSession[K]) => { active.value[key] = value },
    })
  }
  function activate(next: DocumentSession, previousEditor?: EditorState) {
    if (previousEditor) active.value.editor = previousEditor
    active.value = next
    return next.editor
  }
  return { active, field, activate }
}
