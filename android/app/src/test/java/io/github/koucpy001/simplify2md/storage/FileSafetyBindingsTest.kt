package io.github.koucpy001.simplify2md.storage

import io.github.koucpy001.simplify2md.bridge.BridgeException
import io.github.koucpy001.simplify2md.encoding.CommonHanStatisticDetector
import org.json.JSONArray
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class FileSafetyBindingsTest {

    private val path = "content://docs/note.md"
    private val otherPath = "content://docs/other.md"

    private fun bindings(
        reader: FakeDocumentReader,
        files: FakeBackupFileSystem = FakeBackupFileSystem(),
        now: Long = 1_700_000_000_000L,
    ) = FileSafetyBindings(
        reader,
        BackupHistoryStore(files, nowMillis = { now }, statDetector = CommonHanStatisticDetector),
    )

    private fun tokenOf(block: () -> Unit): String? = try {
        block()
        null
    } catch (e: BridgeException) {
        e.token
    }

    @Test
    fun getFileStateReportsExistingMissingAndHash() {
        val reader = FakeDocumentReader("abcd".toByteArray())
        val b = bindings(reader)

        val state = b.getFileState(path)
        assertTrue(state.getBoolean(FileSafetyBindings.KEY_EXISTS))
        assertEquals("abcd".toByteArray().size.toLong(), state.getLong(FileSafetyBindings.KEY_SIZE))
        assertEquals(Sha256.hex("abcd".toByteArray()), state.getString(FileSafetyBindings.KEY_SHA256))

        reader.current = null
        val missing = b.getFileState(path)
        assertFalse(missing.getBoolean(FileSafetyBindings.KEY_EXISTS))
        assertEquals("", missing.getString(FileSafetyBindings.KEY_SHA256))
        assertEquals(0L, missing.getLong(FileSafetyBindings.KEY_SIZE))
    }

    @Test
    fun getFileStateWrapsReadFailureWithStableToken() {
        val reader = FakeDocumentReader("x".toByteArray()).apply { failFingerprint = true }
        assertEquals("file-unreadable", tokenOf { bindings(reader).getFileState(path) })
    }

    @Test
    fun createBackupStoresRawBytesAndMissingIsNoop() {
        val files = FakeBackupFileSystem()
        val reader = FakeDocumentReader("raw bytes".toByteArray())
        val b = bindings(reader, files)

        b.createBackup(path)
        val list = b.listBackups(path)
        assertEquals(1, list.length())
        val row = list.getJSONObject(0)
        assertEquals("1700000000000", row.getString(FileSafetyBindings.KEY_ID))
        assertEquals(1_700_000_000_000L, row.getLong(FileSafetyBindings.KEY_CREATED_AT))
        assertEquals("raw bytes".length.toLong(), row.getLong(FileSafetyBindings.KEY_SIZE))

        val loaded = b.loadBackup(path, row.getString(FileSafetyBindings.KEY_ID))
        assertEquals("raw bytes", loaded.getString(FileSafetyBindings.KEY_CONTENT))
        assertEquals("utf-8", loaded.getString(FileSafetyBindings.KEY_ENCODING))
        assertEquals("lf", loaded.getString(FileSafetyBindings.KEY_NEWLINE))

        reader.current = null
        b.createBackup(path)
        assertEquals(1, b.listBackups(path).length())
    }

    @Test
    fun createBackupFailureReportsStableTokenWithoutWritingDocument() {
        val files = FakeBackupFileSystem().apply { failWriteOn = ".bak" }
        val reader = FakeDocumentReader("x".toByteArray())
        assertEquals("backup-failed", tokenOf { bindings(reader, files).createBackup(path) })
    }

    @Test
    fun listIsNewestFirstAndDocumentIsolated() {
        val files = FakeBackupFileSystem()
        var clock = 100L
        val store = BackupHistoryStore(files, nowMillis = { clock })
        val reader = FakeDocumentReader("a".toByteArray())
        val b = FileSafetyBindings(reader, store)
        b.createBackup(path)
        clock = 200L
        reader.current = "b".toByteArray()
        b.createBackup(path)
        clock = 300L
        b.createBackup(otherPath)

        val ids = b.listBackups(path).let { arr: JSONArray ->
            (0 until arr.length()).map { arr.getJSONObject(it).getString(FileSafetyBindings.KEY_ID) }
        }
        assertEquals(listOf("200", "100"), ids)
        assertEquals(1, b.listBackups(otherPath).length())
    }

    @Test
    fun loadBackupValidatesIdAndReportsMissingBackup() {
        val b = bindings(FakeDocumentReader("x".toByteArray()))
        assertEquals("invalid-backup-id", tokenOf { b.loadBackup(path, "../escape") })
        assertEquals("backup-not-found", tokenOf { b.loadBackup(path, "123") })
        assertEquals("empty path", tokenOf { b.getFileState("") })
    }

    @Test
    fun loadBackupCarriesEncodingAndNewlineFromRawBytes() {
        val files = FakeBackupFileSystem()
        val raw = io.github.koucpy001.simplify2md.encoding.EncodingCodec.encodeContent(
            "这是第一行内容\r\n这是第二行内容\r\n",
            "gb18030",
        )
        val reader = FakeDocumentReader(raw)
        val b = bindings(reader, files)
        b.createBackup(path)
        val id = b.listBackups(path).getJSONObject(0).getString(FileSafetyBindings.KEY_ID)
        val json: JSONObject = b.loadBackup(path, id)
        assertEquals("这是第一行内容\r\n这是第二行内容\r\n", json.getString(FileSafetyBindings.KEY_CONTENT))
        assertEquals("gb18030", json.getString(FileSafetyBindings.KEY_ENCODING))
        assertEquals("crlf", json.getString(FileSafetyBindings.KEY_NEWLINE))
    }
}
