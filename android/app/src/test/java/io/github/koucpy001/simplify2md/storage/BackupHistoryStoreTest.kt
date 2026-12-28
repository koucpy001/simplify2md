package io.github.koucpy001.simplify2md.storage

import io.github.koucpy001.simplify2md.encoding.CommonHanStatisticDetector
import io.github.koucpy001.simplify2md.encoding.EncodingCodec
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.File
import java.nio.file.Files

class BackupHistoryStoreTest {

    private val path = "content://docs/note.md"

    private fun store(files: FakeBackupFileSystem, now: Long = 1_700_000_000_000L) =
        BackupHistoryStore(files, nowMillis = { now }, statDetector = CommonHanStatisticDetector)

    @Test
    fun roundTripPreservesBytesEncodingAndNewline() {
        val files = FakeBackupFileSystem()
        val store = store(files)
        val raw = EncodingCodec.encodeContent("第一行\r\n第二行\r\n", "gb18030")

        store.create(path, raw)

        val list = store.list(path)
        assertEquals(1, list.size)
        assertEquals("1700000000000", list[0].id)
        assertEquals(1_700_000_000_000L, list[0].createdAt)
        assertEquals(raw.size.toLong(), list[0].size)

        val got = store.load(path, list[0].id)
        assertEquals(list[0].id, got.id)
        assertEquals(list[0].createdAt, got.createdAt)
        assertEquals("第一行\r\n第二行\r\n", got.content)
        assertEquals("gb18030", got.encoding)
        assertEquals("crlf", got.newline)
    }

    @Test
    fun retentionKeepsOnlyTheFiveNewestAndIsolatesDocuments() {
        val files = FakeBackupFileSystem()
        var clock = 1_000L
        val store = BackupHistoryStore(files, nowMillis = { clock })
        val other = "content://docs/other.md"

        store.create(other, "other".toByteArray())
        for (i in 1..7) {
            clock = 1_000L + i
            store.create(path, "v$i".toByteArray())
        }

        val list = store.list(path)
        assertEquals(5, list.size)
        assertEquals(listOf("1007", "1006", "1005", "1004", "1003"), list.map { it.id })
        assertEquals("v7", store.load(path, "1007").content)
        assertTrue(runCatching { store.load(path, "1001") }.isFailure)
        assertEquals(1, store.list(other).size)
    }

    @Test
    fun sameMillisecondCreatesUseStrictlyIncreasingIds() {
        val files = FakeBackupFileSystem()
        val store = store(files, now = 500L)
        store.create(path, "a".toByteArray())
        store.create(path, "b".toByteArray())
        assertEquals(listOf("501", "500"), store.list(path).map { it.id })
    }

    @Test
    fun invalidBackupIdsAndPathsAreRejectedBeforeIo() {
        val files = FakeBackupFileSystem()
        val store = store(files)
        store.create(path, "safe".toByteArray())
        val writesBefore = files.writesLog.size

        for (id in listOf("../secret", "1/2", "abc", "", "123456789012345678901234")) {
            assertTrue("id=$id must fail", runCatching { store.load(path, id) }.isFailure)
        }
        assertEquals(writesBefore, files.writesLog.size)
        assertTrue(runCatching { store.create("", "x".toByteArray()) }.isFailure)
        assertTrue(runCatching { store.list("") }.isFailure)
    }

    @Test
    fun missingDirectoryListsEmpty() {
        assertEquals(emptyList<BackupInfo>(), store(FakeBackupFileSystem()).list(path))
    }

    @Test
    fun androidFileSystemUsesDedicatedBackupsDirectory() {
        val root = Files.createTempDirectory("simplify2md-backups").toFile()
        try {
            val fs = AndroidBackupFileSystem(root, BackupHistoryStore.DIR_NAME)
            val store = BackupHistoryStore(fs, nowMillis = { 42L })
            store.create(path, "abc".toByteArray())

            assertTrue(File(root, "backups").isDirectory)
            assertFalse("must not collide with rollback backup/ dir", File(root, "backup").exists())
            assertEquals(3L, store.list(path).single().size)
            assertEquals("abc", store.load(path, "42").content)
        } finally {
            root.deleteRecursively()
        }
    }
}
