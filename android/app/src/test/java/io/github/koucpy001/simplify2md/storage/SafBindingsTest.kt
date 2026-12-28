package io.github.koucpy001.simplify2md.storage

import io.github.koucpy001.simplify2md.bridge.BridgeException
import io.github.koucpy001.simplify2md.bridge.PickerSlot
import kotlinx.coroutines.runBlocking
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

class SafBindingsTest {

    private class FakeLauncher(
        var open: SafPickOutcome = SafPickOutcome.Cancelled,
        var create: SafPickOutcome = SafPickOutcome.Cancelled,
    ) : SafLauncher {
        val createdNames = mutableListOf<String>()

        override suspend fun openDocument(): SafPickOutcome = open

        override suspend fun createDocument(defaultName: String): SafPickOutcome {
            createdNames.add(defaultName)
            return create
        }
    }

    private class FakeMetadata(
        var name: String? = null,
        var writable: Boolean = false,
    ) : DocumentMetadataReader {
        override fun displayName(uri: String): String? = name

        override fun supportsWrite(uri: String): Boolean = writable
    }

    private class FakePermissions : UriPermissionStore {
        val calls = mutableListOf<String>()

        override fun takePersistable(uri: String, write: Boolean) {
            calls.add("$uri|$write")
        }
    }

    private class FakeContent(
        private val bytes: ByteArray,
        private val failRead: Boolean = false,
    ) : DocumentContentReader {
        override fun read(uri: String): ByteArray {
            if (failRead) throw SecurityException("permission revoked")
            return bytes
        }
    }

    private class FakeRecents : RecentsSink {
        val recorded = mutableListOf<SafDocument>()
        val currents = mutableListOf<String>()

        override fun record(document: SafDocument) {
            recorded.add(document)
        }

        override fun markCurrent(uri: String) {
            currents.add(uri)
        }
    }

    private fun bindings(
        launcher: SafLauncher = FakeLauncher(),
        metadata: DocumentMetadataReader = FakeMetadata(),
        permissions: UriPermissionStore = FakePermissions(),
        content: ByteArray = "hello".toByteArray(Charsets.UTF_8),
        recents: RecentsSink = NoRecents,
        contentFailRead: Boolean = false,
    ): SafBindings = SafBindings(
        SafStore(PickerSlot(), launcher, metadata, permissions),
        FakeContent(content, contentFailRead),
        recents,
    )

    @Test
    fun openFileReturnsTheSameShapeAsReadFileAtWithNameAndReadonly() {
        val json: JSONObject = runBlocking {
            bindings(
                launcher = FakeLauncher(open = SafPickOutcome.Chosen("content://cloud/1")),
                metadata = FakeMetadata(name = "cloud.md", writable = false),
                content = "café".toByteArray(Charsets.UTF_8),
            ).openFile()
        }

        assertEquals("content://cloud/1", json.getString(SafBindings.KEY_PATH))
        assertEquals("café", json.getString(SafBindings.KEY_CONTENT))
        assertEquals("utf-8", json.getString(SafBindings.KEY_ENCODING))
        assertEquals("lf", json.getString(SafBindings.KEY_NEWLINE))
        assertEquals("cloud.md", json.getString(SafBindings.KEY_NAME))
        assertTrue(json.getBoolean(SafBindings.KEY_READONLY))
        assertEquals(
            Sha256.hex("café".toByteArray(Charsets.UTF_8)),
            json.getString(SafBindings.KEY_SHA256),
        )
    }

    @Test
    fun readFileAtReDerivesNameAndReadonlyFromTheProvider() {
        val json: JSONObject = runBlocking {
            bindings(metadata = FakeMetadata(name = "reopened.md", writable = false))
                .readFileAt("content://d/reopened")
        }

        assertEquals("reopened.md", json.getString(SafBindings.KEY_NAME))
        assertTrue("reopened recents must keep the read-only protection", json.getBoolean(SafBindings.KEY_READONLY))
    }

    @Test
    fun readFileAtDetectsCrlfNewline() {
        val json: JSONObject = runBlocking {
            bindings(content = "a\r\nb".toByteArray(Charsets.UTF_8)).readFileAt("content://d/1")
        }
        assertEquals("crlf", json.getString(SafBindings.KEY_NEWLINE))
    }

    @Test
    fun readFileAtRejectsBlankUri() {
        var thrown: BridgeException? = null
        try {
            runBlocking { bindings().readFileAt("   ") }
        } catch (e: BridgeException) {
            thrown = e
        }
        assertEquals("empty path", thrown?.token)
    }

    @Test
    fun pickSavePathReturnsTheCreatedUri() {
        val permissions = FakePermissions()
        val uri = runBlocking {
            bindings(
                launcher = FakeLauncher(create = SafPickOutcome.Chosen("content://d/new.md")),
                metadata = FakeMetadata(name = "new.md", writable = true),
                permissions = permissions,
            ).pickSavePath("未标题.md")
        }
        assertEquals("content://d/new.md", uri)
        assertEquals(listOf("content://d/new.md|true"), permissions.calls)
    }

    @Test
    fun pickSavePathReturnsEmptyOnCancelToMatchTheDesktopContract() {
        val uri = runBlocking { bindings(launcher = FakeLauncher(create = SafPickOutcome.Cancelled)).pickSavePath("x.md") }
        assertEquals("", uri)
    }

    @Test
    fun pickSavePathFallsBackToTheUntitledName() {
        val launcher = FakeLauncher(create = SafPickOutcome.Cancelled)
        runBlocking { bindings(launcher = launcher).pickSavePath("  ") }
        assertEquals(listOf(SafStore.UNTITLED_NAME), launcher.createdNames)
    }

    @Test
    fun openRecordsTheProviderDisplayNameAndMarksItCurrent() {
        val recents = FakeRecents()
        val uri = "content://com.android.providers.downloads.documents/document/msf%3A1000000123"
        runBlocking {
            bindings(
                launcher = FakeLauncher(open = SafPickOutcome.Chosen(uri)),
                metadata = FakeMetadata(name = "年度报告.md", writable = true),
                recents = recents,
            ).openFile()
        }

        assertEquals(listOf("年度报告.md"), recents.recorded.map { it.name })
        assertEquals(listOf(uri), recents.currents)
    }

    @Test
    fun readFailureDoesNotRecordOrMarkCurrent() {
        val recents = FakeRecents()
        try {
            runBlocking {
                bindings(recents = recents, contentFailRead = true).readFileAt("content://d/gone")
            }
        } catch (_: SecurityException) {
            // Expected: a revoked grant must not leave a recents entry behind.
        }

        assertTrue(recents.recorded.isEmpty())
        assertTrue(recents.currents.isEmpty())
    }

    @Test
    fun pickSavePathRecordsTheCreatedDocument() {
        val recents = FakeRecents()
        val uri = runBlocking {
            bindings(
                launcher = FakeLauncher(create = SafPickOutcome.Chosen("content://d/new.md")),
                metadata = FakeMetadata(name = "new.md", writable = true),
                recents = recents,
            ).pickSavePath("未标题.md")
        }

        assertEquals("content://d/new.md", uri)
        assertEquals(listOf("new.md"), recents.recorded.map { it.name })
        assertEquals(listOf("content://d/new.md"), recents.currents)
    }
}
