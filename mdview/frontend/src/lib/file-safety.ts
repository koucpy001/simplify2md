// Pure policies for v0.4.0 P0-02/P0-03: pre-overwrite backup preference,
// content-hash save conflict detection, error descriptions, and draft previews.
import type { FileStateLike } from './bridge.types'

export const AUTO_BACKUP_STORAGE_KEY = 'mdview.autoBackup'
export const BACKUP_RETENTION = 5

export function parseAutoBackup(stored: string | null | undefined): boolean {
  return stored !== '0' && stored !== 'false'
}

export function serializeAutoBackup(enabled: boolean): string {
  return enabled ? '1' : '0'
}

export type FileConflictKind = 'modified' | 'deleted' | 'unreadable'

export interface FileConflict {
  kind: FileConflictKind
  message: string
}

/**
 * Compare the opened/saved baseline hash with the current on-disk state.
 * `null`/`undefined` state means a legacy or test host that does not implement
 * GetFileState, so detection is skipped instead of blocking every save.
 */
export function detectFileConflict(
  baselineSha: string,
  state: FileStateLike | null | undefined,
): FileConflict | null {
  if (!state) return null
  if (!state.exists) return { kind: 'deleted', message: '文件已在外部被删除' }
  if (!baselineSha) return { kind: 'unreadable', message: '缺少原文件摘要，无法确认文件是否已修改' }
  if (state.sha256 !== baselineSha) return { kind: 'modified', message: '文件已在外部被修改' }
  return null
}

// A null baseline denotes a different Save As destination. An empty digest
// means the original document's baseline is unknown, or a confirmed deletion.
export function planSaveTarget(state: FileStateLike | null, baseline: string | null, confirmed?: string) {
  if (typeof state?.exists !== 'boolean' || (state.exists && !state.sha256)) throw new Error('无法确认目标文件状态')
  const expected = state.exists ? state.sha256 : ''
  let conflict: FileConflict | null = null
  if (baseline !== null && confirmed !== expected) {
    conflict = confirmed === undefined
      ? detectFileConflict(baseline, state)
      : { kind: 'modified', message: '确认期间文件再次发生变化' }
  }
  return { expected, conflict }
}

export function saveCompletion(current: boolean, digest: string, saved: string, latest: string) {
  if (!current) return 'ignore'
  if (!digest) throw new Error('无法确认保存结果，请重新核对文件')
  return saved === latest ? 'clean' : 'dirty'
}

function textOf(value: unknown): string {
  if (typeof value === 'string') return value
  if (value instanceof Error) return value.message
  return value == null ? '' : String(value)
}

const PERMISSION_RE =
  /permission|denied|access is denied|eacces|eperm|securityexception|permission denial|not permitted|path not permitted|read-only|只读|权限/i
const MISSING_RE = /no such file|not found|filenotfoundexception|does not exist|enoent|cannot find|不存在|已删除/i
const DISK_FULL_RE = /no space|disk full|enospc|磁盘空间不足|存储空间/i

export function describeReadError(message: unknown): string {
  const raw = textOf(message).trim()
  const detail = raw ? `（${raw}）` : ''
  if (PERMISSION_RE.test(raw)) return `无法读取文件状态：权限不足或授权已失效${detail}`
  if (MISSING_RE.test(raw)) return `无法读取文件状态：文件不存在或已被删除${detail}`
  return `读取文件状态失败${raw ? `：${raw}` : ''}`
}

export function describeSaveError(message: unknown): string {
  const raw = textOf(message).trim()
  if (/save-target-changed/i.test(raw)) return '写入前目标文件已变化，请重新核对后再保存'
  if (/auto-backup-failed/i.test(raw)) {
    const detail = raw.replace(/^.*?auto-backup-failed:?\s*/i, '').trim()
    if (PERMISSION_RE.test(detail)) {
      return `自动备份失败，已取消保存：权限不足或授权已失效（${detail}）`
    }
    if (DISK_FULL_RE.test(detail)) {
      return `自动备份失败，已取消保存：磁盘空间不足（${detail}）`
    }
    return `自动备份失败，已取消保存${detail ? `：${detail}` : ''}`
  }
  if (/encoding-unmappable/i.test(raw)) return '无法按原编码保存，请另存为 UTF-8'
  if (PERMISSION_RE.test(raw)) {
    return `保存失败：没有写入权限或文件为只读，原文未改动（${raw}）`
  }
  if (/target-unreadable/i.test(raw)) {
    return `保存失败：无法读取原文件，未写入更改（${raw}）`
  }
  if (/backup-failed/i.test(raw)) {
    return `保存失败：无法创建安全备份，未写入更改（${raw}）`
  }
  if (/journal-failed/i.test(raw)) {
    return `保存失败：无法写入恢复日志，未写入更改（${raw}）`
  }
  if (/write-failed/i.test(raw)) {
    return `保存失败：写入失败（${raw}）`
  }
  if (/readback-failed|length-anomaly/i.test(raw)) {
    return `保存失败：写入校验失败，已尝试恢复原文（${raw}）`
  }
  if (/rollback-failed/i.test(raw)) {
    return `保存失败：恢复原文失败，请从备份恢复（${raw}）`
  }
  if (DISK_FULL_RE.test(raw)) return `保存失败：磁盘空间不足，原文未改动（${raw}）`
  if (MISSING_RE.test(raw)) return `保存失败：文件不存在或已被删除，可使用另存为（${raw}）`
  return raw ? `保存失败：${raw}` : '保存失败'
}

export function formatFileSize(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B'
  if (bytes < 1024) return `${Math.floor(bytes)} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`
}

export function draftPreview(content: string, max = 120): string {
  const text = (content || '').replace(/\s+/g, ' ').trim()
  if (!text || max <= 0) return ''
  return text.length > max ? text.slice(0, max) + '…' : text
}
