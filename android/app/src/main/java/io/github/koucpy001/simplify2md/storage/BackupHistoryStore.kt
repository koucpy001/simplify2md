package io.github.koucpy001.simplify2md.storage

import io.github.koucpy001.simplify2md.encoding.EncodingCodec

/** Backup history failure carrying a stable machine-readable [token]. */
class BackupException(
    val token: String,
    message: String = token,
) : Exception(message)

data class BackupInfo(val id: String, val createdAt: Long, val size: Long)

data class BackupContent(
    val id: String,
    val createdAt: Long,
    val content: String,
    val encoding: String,
    val newline: String,
)

/**
 * Pre-overwrite backup history (v0.4.0 P0-02), the Android counterpart of
 * `mdview/app.go` CreateBackup/ListBackups/LoadBackup.
 *
 * Files live in a dedicated `filesDir/backups/` namespace (never `cacheDir`,
 * and separate from [BackupPaths]'s `backup/` save-rollback slot) as
 * `<sha256(document) >-<numeric timestamp>.bak`. Only numeric ids are accepted,
 * so an id cannot traverse out of that directory. The newest [MAX_BACKUPS]
 * snapshots are kept per document.
 */
class BackupHistoryStore(
    private val files: BackupFileSystem,
    private val nowMillis: () -> Long = { System.currentTimeMillis() },
    private val statDetector: EncodingCodec.CharsetStatDetector? = null,
) {

    fun create(path: String, bytes: ByteArray) {
        if (path.isEmpty()) throw BackupException("empty path")
        val prefix = docPrefix(path)
        val existing = entriesFor(prefix)
        var idNum = nowMillis()
        for (entry in existing) {
            if (entry.createdAt >= idNum) idNum = entry.createdAt + 1
        }
        val id = idNum.toString()
        try {
            files.writeAtomic(fileName(prefix, id), bytes)
        } catch (e: Exception) {
            throw BackupException("backup-failed", "backup-failed: ${e.message ?: e.javaClass.simpleName}")
        }
        for (old in entriesFor(prefix).drop(MAX_BACKUPS)) {
            runCatching { files.delete(fileName(prefix, old.id)) }
        }
    }

    fun list(path: String): List<BackupInfo> {
        if (path.isEmpty()) throw BackupException("empty path")
        return entriesFor(docPrefix(path))
    }

    fun load(path: String, id: String): BackupContent {
        if (path.isEmpty()) throw BackupException("empty path")
        if (!isValidId(id)) throw BackupException("invalid-backup-id", "invalid backup id \"$id\"")
        val prefix = docPrefix(path)
        val bytes = files.read(fileName(prefix, id))
            ?: throw BackupException("backup-not-found", "backup not found: $id")
        val decoded = EncodingCodec.decode(bytes, statDetector)
        return BackupContent(
            id = id,
            createdAt = id.toLong(),
            content = decoded.content,
            encoding = decoded.encoding,
            newline = EncodingCodec.detectNewline(bytes),
        )
    }

    private fun entriesFor(prefix: String): List<BackupInfo> {
        val head = "$prefix-"
        val out = mutableListOf<BackupInfo>()
        for (name in files.list()) {
            if (!name.startsWith(head) || !name.endsWith(SUFFIX)) continue
            val id = name.substring(head.length, name.length - SUFFIX.length)
            if (!isValidId(id)) continue
            val size = files.size(name)
            if (size < 0) continue
            out.add(BackupInfo(id, id.toLong(), size))
        }
        return out.sortedWith(
            compareByDescending<BackupInfo> { it.createdAt }.thenByDescending { it.id },
        )
    }

    private fun docPrefix(path: String): String =
        Sha256.hex(path.toByteArray(Charsets.UTF_8))

    private fun fileName(prefix: String, id: String): String = "$prefix-$id$SUFFIX"

    companion object {
        /** Relative to `filesDir`; separate from the rollback `backup/` dir. */
        const val DIR_NAME = "backups"

        const val MAX_BACKUPS = 5

        private const val SUFFIX = ".bak"

        val ID_PATTERN: Regex = Regex("^[0-9]{1,18}$")

        fun isValidId(id: String): Boolean = ID_PATTERN.matches(id)
    }
}
