package io.github.koucpy001.simplify2md.storage

import io.github.koucpy001.simplify2md.bridge.Bridge
import io.github.koucpy001.simplify2md.bridge.BridgeException
import io.github.koucpy001.simplify2md.bridge.BridgeMethods
import org.json.JSONArray
import org.json.JSONObject

/**
 * Bridge bindings for P0-02/P0-03 file protection: `GetFileState`,
 * `CreateBackup`, `ListBackups` and `LoadBackup`.
 *
 * File state is a full SHA-256 + byte length from [DocumentReader.fingerprint]
 * (never mtime). Backups store the raw on-disk bytes in [BackupHistoryStore].
 * All four names are in the frozen [BridgeMethods.WHITELIST].
 */
class FileSafetyBindings(
    private val reader: DocumentReader,
    private val backups: BackupHistoryStore,
) {

    /** `GetFileState(path)`: `{exists, sha256, size}`. */
    fun getFileState(path: String): JSONObject {
        if (path.isBlank()) throw BridgeException("empty path")
        val fp = try {
            reader.fingerprint(path)
        } catch (e: Exception) {
            throw BridgeException(
                "file-unreadable",
                "file-unreadable: ${e.message ?: e.javaClass.simpleName}",
            )
        }
        return JSONObject()
            .put(KEY_EXISTS, fp != null)
            .put(KEY_SHA256, fp?.sha256 ?: "")
            .put(KEY_SIZE, fp?.len ?: 0L)
    }

    /** `CreateBackup(path)`: snapshot current raw bytes; missing document is a no-op. */
    fun createBackup(path: String) {
        if (path.isBlank()) throw BridgeException("empty path")
        val bytes = try {
            reader.read(path)
        } catch (e: Exception) {
            throw BridgeException(
                "backup-failed",
                "backup-failed: ${e.message ?: e.javaClass.simpleName}",
            )
        } ?: return
        try {
            backups.create(path, bytes)
        } catch (e: BackupException) {
            throw BridgeException(e.token, e.message ?: e.token)
        } catch (e: Exception) {
            throw BridgeException(
                "backup-failed",
                "backup-failed: ${e.message ?: e.javaClass.simpleName}",
            )
        }
    }

    /** `ListBackups(path)`: `[{id, createdAt, size}]`, newest first. */
    fun listBackups(path: String): JSONArray {
        val list = try {
            backups.list(path)
        } catch (e: BackupException) {
            throw BridgeException(e.token, e.message ?: e.token)
        }
        val array = JSONArray()
        for (info in list) {
            array.put(
                JSONObject()
                    .put(KEY_ID, info.id)
                    .put(KEY_CREATED_AT, info.createdAt)
                    .put(KEY_SIZE, info.size),
            )
        }
        return array
    }

    /** `LoadBackup(path, id)`: decoded snapshot + original encoding/newline. */
    fun loadBackup(path: String, id: String): JSONObject {
        val content = try {
            backups.load(path, id)
        } catch (e: BackupException) {
            throw BridgeException(e.token, e.message ?: e.token)
        }
        return JSONObject()
            .put(KEY_ID, content.id)
            .put(KEY_CREATED_AT, content.createdAt)
            .put(KEY_CONTENT, content.content)
            .put(KEY_ENCODING, content.encoding)
            .put(KEY_NEWLINE, content.newline)
    }

    fun registerOn(bridge: Bridge) {
        bridge.registerHandler(BridgeMethods.GET_FILE_STATE) { args: JSONArray ->
            getFileState(args.optString(0, ""))
        }
        bridge.registerHandler(BridgeMethods.CREATE_BACKUP) { args: JSONArray ->
            createBackup(args.optString(0, ""))
            null
        }
        bridge.registerHandler(BridgeMethods.LIST_BACKUPS) { args: JSONArray ->
            listBackups(args.optString(0, ""))
        }
        bridge.registerHandler(BridgeMethods.LOAD_BACKUP) { args: JSONArray ->
            loadBackup(args.optString(0, ""), args.optString(1, ""))
        }
    }

    companion object {
        const val KEY_EXISTS = "exists"
        const val KEY_SHA256 = "sha256"
        const val KEY_SIZE = "size"
        const val KEY_ID = "id"
        const val KEY_CREATED_AT = "createdAt"
        const val KEY_CONTENT = "content"
        const val KEY_ENCODING = "encoding"
        const val KEY_NEWLINE = "newline"
    }
}
