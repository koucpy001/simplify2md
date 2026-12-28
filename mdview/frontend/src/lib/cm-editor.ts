// CodeMirror 6 editor for mdview — lean on purpose.
// Only base extensions: markdown (GFM) syntax highlighting, line numbers,
// soft wrap, history. No autocompletion / block widgets / built-in search
// panel: soloMD's Windows IME work (issue #108) shows custom ViewPlugins are
// what break CJK composition in WebView2; their Windows builds ship this same
// base-highlighting path for vim users.
import { EditorState, Compartment, StateEffect, StateField } from '@codemirror/state'
import {
  EditorView,
  Decoration,
  DecorationSet,
  keymap,
  lineNumbers,
  highlightActiveLine,
  highlightActiveLineGutter,
  drawSelection,
  dropCursor,
  rectangularSelection,
  crosshairCursor,
  placeholder,
} from '@codemirror/view'
import { defaultKeymap, history, historyKeymap, indentWithTab } from '@codemirror/commands'
import { markdown } from '@codemirror/lang-markdown'
import {
  syntaxHighlighting,
  defaultHighlightStyle,
  bracketMatching,
  indentOnInput,
} from '@codemirror/language'
import { oneDarkHighlightStyle } from '@codemirror/theme-one-dark'

// Chrome reads the app's CSS variables, so light/dark follows .app.dark
// without a second theme definition.
const mdviewTheme = EditorView.theme({
  '&': {
    height: '100%',
    color: 'var(--fg)',
    backgroundColor: 'var(--paper)',
    fontSize: '14px',
  },
  '.cm-scroller': {
    fontFamily: '"Cascadia Code", Consolas, monospace',
    lineHeight: '24px',
    overflow: 'auto',
  },
  '.cm-content': { padding: '23px 0', caretColor: 'var(--fg)' },
  '.cm-line': { padding: '0 16px 0 6px' },
  '&.cm-focused': { outline: 'none' },
  '.cm-gutters': {
    backgroundColor: 'var(--paper)',
    color: 'var(--faint)',
    border: 'none',
    fontSize: '12px',
  },
  '.cm-lineNumbers .cm-gutterElement': { minWidth: '39px', paddingRight: '9px' },
  '.cm-activeLine': { backgroundColor: 'var(--current-line)' },
  '.cm-activeLineGutter': { backgroundColor: 'var(--accent)' },
  '.cm-cursor, .cm-dropCursor': { borderLeftColor: 'var(--fg)' },
  '.cm-selectionBackground': { backgroundColor: 'var(--selection) !important' },
  '.cm-placeholder': { color: 'var(--faint)' },
})

const hlCompartment = new Compartment()

function highlightForTheme(dark: boolean) {
  return syntaxHighlighting(dark ? oneDarkHighlightStyle : defaultHighlightStyle)
}

// Find/replace highlights (v0.4.0 P1-04): editor-side match marks driven by
// App.vue's search engine. Bounded so a huge result set stays responsive.
export interface EditorSearchMark {
  from: number
  to: number
}

const MAX_EDITOR_MARKS = 1000
const setSearchMarksEffect = StateEffect.define<{ marks: EditorSearchMark[]; current: number }>()

const searchMarkField = StateField.define<DecorationSet>({
  create: () => Decoration.none,
  update(deco, tr) {
    for (const effect of tr.effects) {
      if (!effect.is(setSearchMarksEffect)) continue
      const total = tr.state.doc.length
      const marks = effect.value.marks
      const ranges = []
      for (let i = 0; i < marks.length && i < MAX_EDITOR_MARKS; i++) {
        const m = marks[i]
        if (m.to <= m.from || m.from < 0 || m.to > total) continue
        const cls = i === effect.value.current ? 'cm-find-hit cm-find-current' : 'cm-find-hit'
        ranges.push(Decoration.mark({ class: cls }).range(m.from, m.to))
      }
      return Decoration.set(ranges, true)
    }
    return deco.map(tr.changes)
  },
  provide: (field) => EditorView.decorations.from(field),
})

export function setEditorSearchMarks(view: EditorView | null, marks: EditorSearchMark[], current: number) {
  if (!view) return
  view.dispatch({ effects: setSearchMarksEffect.of({ marks, current }) })
}

export function clearEditorSearchMarks(view: EditorView | null) {
  setEditorSearchMarks(view, [], -1)
}

export function createMarkdownState(
  doc: string,
  dark: boolean,
  onDocChanged: (text: string) => void,
): EditorState {
  return EditorState.create({
    doc,
    extensions: [
      lineNumbers(),
      highlightActiveLineGutter(),
      highlightActiveLine(),
      history(),
      drawSelection(),
      dropCursor(),
      rectangularSelection(),
      crosshairCursor(),
      indentOnInput(),
      bracketMatching(),
      EditorView.lineWrapping,
      placeholder('打开或输入 Markdown...'),
      mdviewTheme,
      searchMarkField,
      hlCompartment.of(highlightForTheme(dark)),
      markdown(),
      keymap.of([...defaultKeymap, ...historyKeymap, indentWithTab]),
      EditorView.updateListener.of((u) => {
        // Skip while an IME composition is running — the committed text
        // arrives in the final non-composing docChanged at compositionend
        // (same pattern soloMD uses).
        if (u.docChanged && !u.view.composing) onDocChanged(u.state.doc.toString())
      }),
    ],
  })
}

export function setEditorHighlight(view: EditorView, dark: boolean) {
  view.dispatch({ effects: hlCompartment.reconfigure(highlightForTheme(dark)) })
}
