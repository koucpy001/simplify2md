import type { WorkspaceEntry } from './bridge.types'
import type { DocumentSession } from './document-session'
import type { ViewMode } from './mobile-ui'
import { baseName, dirOf, selectDisplayName } from './paths'

export function tabName(doc: DocumentSession, tabs?: DocumentSession[]) {
  const name = selectDisplayName(doc.currentName, doc.filePath)
  if (!tabs?.some(d => d !== doc && tabName(d) === name)) return name
  let path = doc.filePath
  if (path.startsWith('content://')) {
    try { path = decodeURIComponent(path.split('/document/').pop() || '') } catch { /* keep opaque ID */ }
  }
  const parent = baseName(dirOf(path))
  return name + ' · ' + (parent || (tabs.indexOf(doc) + 1))
}

function safId(path: string) {
  const match = /^content:\/\/([^/]+)\/(?:tree\/[^/]+\/)?document\/([^/?#]+)$/.exec(path)
  if (!match) return path
  try { return match[1] + '/' + decodeURIComponent(match[2]) } catch { return path }
}

export function sameFile(a: string, b: string) {
  if (!a || !b) return false
  if (a.startsWith('content://') || b.startsWith('content://')) return safId(a) === safId(b)
  const windows = (s: string) => s.replaceAll('\\', '/').toLowerCase()
  return windows(a) === windows(b)
}

export interface TreeItem extends WorkspaceEntry {
  relative: string
  search: string
  depth: number
}

const byName = new Intl.Collator('zh-CN', { numeric: true, sensitivity: 'base' })
export function folderItems(entries: WorkspaceEntry[], parent?: TreeItem): TreeItem[] {
  return entries.map(entry => {
    const relative = parent ? parent.relative + '/' + entry.name : entry.name
    return { ...entry, relative, search: relative.toLowerCase(), depth: parent ? parent.depth + 1 : 0 }
  }).sort((a,b) => Number(b.directory) - Number(a.directory) || byName.compare(a.name,b.name))
}

export function matchingFiles(items: TreeItem[], query: string) {
  const term = query.trim().replaceAll('\\', '/').toLowerCase()
  return items.filter(item => !item.directory && item.search.includes(term))
}

export interface SavedTab { path: string; mode: ViewMode; folds: number[] }
export const sessionKey = 'mdview.workspace.session'

export function readSession(): { current: string; documents: SavedTab[] } | null {
  try {
    const raw = JSON.parse(localStorage.getItem(sessionKey) || 'null')
    if (!Array.isArray(raw?.documents)) return null
    const documents: SavedTab[] = []
    for (const item of raw.documents) {
      if (!item || typeof item.path !== 'string' || !item.path || documents.some(d => sameFile(d.path, item.path))) continue
      const mode = item.mode === 'edit' || item.mode === 'split' ? item.mode : 'preview'
      const folds = [1,2,3,4,5,6].filter(n => Array.isArray(item.folds) && item.folds.includes(n))
      documents.push({ path: item.path, mode, folds })
    }
    return { current: raw.current, documents }
  } catch {
    return null
  }
}
