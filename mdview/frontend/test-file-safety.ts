// Pure-policy gates for P0-02 / P0-03 file protection.
// Run: npx tsx test-file-safety.ts
import assert from 'node:assert/strict'
import {
  AUTO_BACKUP_STORAGE_KEY,
  BACKUP_RETENTION,
  detectFileConflict,
  planSaveTarget,
  saveCompletion,
  draftPreview,
  formatFileSize,
  parseAutoBackup,
  serializeAutoBackup,
  describeReadError,
  describeSaveError,
} from './src/lib/file-safety'

assert.equal(AUTO_BACKUP_STORAGE_KEY, 'mdview.autoBackup')
assert.equal(BACKUP_RETENTION, 5)
assert.equal(parseAutoBackup(null), true, 'auto backup defaults to enabled')
assert.equal(parseAutoBackup('1'), true)
assert.equal(parseAutoBackup('true'), true)
assert.equal(parseAutoBackup('garbage'), true)
assert.equal(parseAutoBackup('0'), false)
assert.equal(parseAutoBackup('false'), false)
assert.equal(serializeAutoBackup(true), '1')
assert.equal(serializeAutoBackup(false), '0')
console.log('backup preference OK')

// Legacy mocks / unsupported backends return null/undefined and skip detection.
assert.equal(detectFileConflict('abc', null), null)
assert.equal(detectFileConflict('abc', undefined), null)
// Missing or empty baseline cannot compare content, but deletion is always detectable.
assert.equal(detectFileConflict('', { exists: true, sha256: 'new', size: 3 })?.kind, 'unreadable')
assert.deepEqual(detectFileConflict('', { exists: false, sha256: '', size: 0 }), {
  kind: 'deleted',
  message: '文件已在外部被删除',
})
assert.equal(detectFileConflict('same', { exists: true, sha256: 'same', size: 4 }), null)
assert.deepEqual(detectFileConflict('old', { exists: true, sha256: 'new', size: 4 }), {
  kind: 'modified',
  message: '文件已在外部被修改',
})
assert.deepEqual(detectFileConflict('old', { exists: false, sha256: '', size: 0 }), {
  kind: 'deleted',
  message: '文件已在外部被删除',
})
const changed = { exists: true, sha256: 'new', size: 4 }
const deleted = { exists: false, sha256: '', size: 0 }
assert.equal(planSaveTarget(changed, 'old').conflict?.kind, 'modified')
assert.equal(planSaveTarget(changed, 'old', 'new').conflict, null)
assert.equal(planSaveTarget(changed, 'old', '').conflict?.kind, 'modified')
assert.equal(planSaveTarget(deleted, 'old', '').conflict, null)
assert.deepEqual(planSaveTarget(changed, null), { expected: 'new', conflict: null })
assert.throws(() => planSaveTarget({ ...changed, sha256: '' }, null), /无法确认/)
assert.throws(() => planSaveTarget(null, 'old'), /无法确认/)
assert.throws(() => planSaveTarget({} as never, null), /无法确认/)
assert.equal(saveCompletion(false, '', 'a', 'a'), 'ignore')
assert.equal(saveCompletion(true, 'sha', 'a', 'ab'), 'dirty')
assert.equal(saveCompletion(true, 'sha', 'a', 'a'), 'clean')
assert.throws(() => saveCompletion(true, '', 'a', 'a'), /无法确认/)
console.log('conflict detection OK')

assert.match(describeReadError('SecurityException: Permission Denial'), /权限/)
assert.match(describeReadError('open C:\\a.md: Access is denied.'), /权限/)
assert.match(describeReadError('open C:\\a.md: The system cannot find the file specified.'), /不存在|已删除/)
assert.match(describeReadError('read failed: I/O error'), /读取文件状态失败/)
assert.match(describeReadError('read failed: I/O error'), /I\/O error/)
console.log('read error descriptions OK')

assert.match(describeSaveError('path not permitted'), /没有写入权限/)
assert.match(describeSaveError('write-failed: SecurityException: Permission Denial'), /没有写入权限/)
assert.match(describeSaveError('write-failed: disk full'), /写入失败/)
assert.match(describeSaveError('target-unreadable: cannot read target'), /无法读取原文件/)
assert.match(describeSaveError('backup-failed: cannot create backup'), /无法创建.*备份|安全备份/)
assert.match(describeSaveError('rollback-failed: restore failed'), /恢复原文失败/)
assert.match(describeSaveError('auto-backup-failed: permission denied'), /自动备份失败/)
assert.match(describeSaveError('auto-backup-failed: permission denied'), /权限/)
assert.match(describeSaveError('磁盘空间不足'), /磁盘空间不足/)
assert.match(describeSaveError('open C:\\a.md: Access is denied.'), /没有写入权限/)
assert.match(describeSaveError('something odd'), /something odd/)
console.log('save error descriptions OK')

assert.equal(formatFileSize(0), '0 B')
assert.equal(formatFileSize(512), '512 B')
assert.equal(formatFileSize(1024), '1.0 KB')
assert.equal(formatFileSize(1536), '1.5 KB')
assert.equal(formatFileSize(1024 * 1024), '1.0 MB')
assert.equal(formatFileSize(-1), '0 B')
console.log('file size formatting OK')

assert.equal(draftPreview('  a\n\n  b\tc  ', 100), 'a b c')
assert.equal(draftPreview('abcdefghij', 5), 'abcde…')
assert.equal(draftPreview('', 100), '')
assert.equal(draftPreview('   \n ', 100), '')
console.log('draft preview OK')

console.log('\nFILE SAFETY PURE POLICIES OK')
