package io.github.koucpy001.simplify2md.storage

import io.github.koucpy001.simplify2md.bridge.BridgeException
import java.io.IOException
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.CoroutineStart
import kotlinx.coroutines.async
import kotlinx.coroutines.runBlocking
import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class ExportStoreTest {
    @Test
    fun zipUsesBinaryBytesAndSourceGuard() = runBlocking {
        val launcher = FakeLauncher()
        val writer = RecordingWriter()
        val store = store(launcher, writer)
        val payload = byteArrayOf(80, 75, 3, 4, 0, -1)
        store.saveZip("论文.zip", payload.inputStream(), "")
        assertEquals("application/zip", launcher.lastMime)
        assertArrayEquals(byteArrayOf(80, 75, 3, 4, 0, -1), writer.bytes)
        assertToken("export-target-is-source") {
            store.saveZip("论文.zip", payload.inputStream(), "content://exports/out")
        }
        assertEquals(1, writer.calls)
    }

    @Test
    fun nonEmptyOrUnknownDestinationsAreRejected() {
        ExportStore.requireEmptyDestination(0)
        for (size in listOf(-1L, 1L, 5000L)) {
            assertTrue(runCatching { ExportStore.requireEmptyDestination(size) }.exceptionOrNull() is IOException)
        }
    }

    @Test
    fun treeAndDocumentAliasesCannotOverwriteSource() {
        val launcher = FakeLauncher("content://docs/document/root%3Aa.md")
        val writer = RecordingWriter()
        assertToken("export-target-is-source") {
            store(launcher, writer).saveHtml("a.html", "html", "content://docs/tree/root/document/root%3Aa.md")
        }
        assertEquals(0, writer.calls)
    }

    @Test
    fun failedRenderNeverCreatesDestination() {
        val launcher = FakeLauncher()
        assertToken("export-render-failed") {
            store(launcher = launcher, renderer = FakeRenderer().apply { failure = IOException("timeout") })
                .savePdf("report.pdf", "html", "")
        }
        assertEquals(0, launcher.launches)
    }

    @Test
    fun cancelledRenderPropagatesAndReleasesLock() = runBlocking {
        val launcher = FakeLauncher()
        val store = store(launcher = launcher, renderer = ExportPdfRenderer { throw kotlinx.coroutines.CancellationException() })
        try {
            store.savePdf("report.pdf", "html", "")
            error("expected cancellation")
        } catch (_: kotlinx.coroutines.CancellationException) {
            assertEquals(0, launcher.launches)
        }
        assertEquals("content://exports/out", store.saveHtml("report.html", "html", ""))
    }

    private class FakeLauncher(var dest: String? = "content://exports/out") : ExportLauncher {
        var launches = 0
        var lastName: String? = null
        var lastMime: String? = null
        var gate: CompletableDeferred<Unit>? = null
        override suspend fun createDocument(defaultName: String, mime: String): String? {
            launches++
            lastName = defaultName
            lastMime = mime
            gate?.await()
            return dest
        }
    }

    private class RecordingWriter : ExportDocumentWriter {
        var uri: String? = null
        var bytes: ByteArray? = null
        var failure: Exception? = null
        var calls = 0
        override fun write(uri: String, input: java.io.InputStream) {
            calls++
            failure?.let { throw it }
            this.uri = uri
            this.bytes = input.readBytes()
        }
    }

    private class FakeRenderer(var bytes: ByteArray = "%PDF-1.7\nok\n%%EOF".toByteArray()) : ExportPdfRenderer {
        var calls = 0
        var lastHtml: String? = null
        var failure: Exception? = null
        override suspend fun renderPdf(html: String): ByteArray {
            calls++
            lastHtml = html
            failure?.let { throw it }
            return bytes
        }
    }

    private fun store(
        launcher: ExportLauncher = FakeLauncher(),
        writer: ExportDocumentWriter = RecordingWriter(),
        renderer: ExportPdfRenderer = FakeRenderer(),
    ) = ExportStore(launcher, writer, renderer)

    private fun assertToken(token: String, block: suspend () -> Unit) {
        var thrown: BridgeException? = null
        try {
            runBlocking { block() }
        } catch (e: BridgeException) {
            thrown = e
        }
        assertEquals(token, thrown?.token)
    }

    @Test
    fun saveHtmlWritesUtf8ToCreatedDocumentWithStableMime() = runBlocking {
        val launcher = FakeLauncher("content://exports/a.html")
        val writer = RecordingWriter()
        val store = store(launcher = launcher, writer = writer)
        val dest = store.saveHtml("论文:草稿?.html", "<h1>中文</h1>", "content://docs/note.md")
        assertEquals("content://exports/a.html", dest)
        assertEquals("论文_草稿_.html", launcher.lastName)
        assertEquals("text/html", launcher.lastMime)
        assertEquals("content://exports/a.html", writer.uri)
        assertArrayEquals("<h1>中文</h1>".toByteArray(Charsets.UTF_8), writer.bytes)
    }

    @Test
    fun saveHtmlCancelReturnsEmptyWithoutWriting() = runBlocking {
        val launcher = FakeLauncher(null)
        val writer = RecordingWriter()
        val dest = store(launcher = launcher, writer = writer).saveHtml("a.html", "<html></html>", "")
        assertEquals("", dest)
        assertEquals(1, launcher.launches)
        assertNull(writer.uri)
    }

    @Test
    fun saveHtmlRefusesToOverwriteSourceDocumentAndDoesNotDeleteIt() {
        val launcher = FakeLauncher("content://docs/note.md")
        val writer = RecordingWriter()
        assertToken("export-target-is-source") {
            store(launcher = launcher, writer = writer)
                .saveHtml("note.md", "<html></html>", "content://docs/note.md")
        }
        assertEquals(0, writer.calls)
    }

    @Test
    fun saveHtmlPermissionAndWriteFailuresUseStableTokens() {
        val perm = RecordingWriter().apply { failure = SecurityException("revoked") }
        assertToken("export-permission") {
            store(writer = perm).saveHtml("a.html", "<html></html>", "")
        }

        val io = RecordingWriter().apply { failure = IOException("disk full") }
        assertToken("export-write-failed") {
            store(writer = io).saveHtml("a.html", "<html></html>", "")
        }
    }

    @Test
    fun concurrentExportIsRejectedAndReleasedAfterCompletion() = runBlocking {
        val gate = CompletableDeferred<Unit>()
        val launcher = FakeLauncher("content://exports/first.html").apply { this.gate = gate }
        val store = store(launcher = launcher)
        val first = async(start = CoroutineStart.UNDISPATCHED) {
            store.saveHtml("first.html", "<html>1</html>", "")
        }
        var busy: BridgeException? = null
        try {
            store.saveHtml("second.html", "<html>2</html>", "")
        } catch (e: BridgeException) {
            busy = e
        }
        assertEquals("export-busy", busy?.token)
        gate.complete(Unit)
        assertEquals("content://exports/first.html", first.await())
        launcher.gate = null
        launcher.dest = "content://exports/third.html"
        assertEquals("content://exports/third.html", store.saveHtml("third.html", "<html>3</html>", ""))
        assertEquals(2, launcher.launches)
    }

    @Test
    fun savePdfRendersThenWritesPdfWithApplicationMime() = runBlocking {
        val launcher = FakeLauncher("content://exports/doc.pdf")
        val writer = RecordingWriter()
        val renderer = FakeRenderer("%PDF-1.7\npdf-bytes\n%%EOF\n".toByteArray())
        val dest = store(launcher = launcher, writer = writer, renderer = renderer)
            .savePdf("doc", "<html>pdf</html>", "content://docs/doc.md")
        assertEquals("content://exports/doc.pdf", dest)
        assertEquals("doc.pdf", launcher.lastName)
        assertEquals("application/pdf", launcher.lastMime)
        assertEquals(1, renderer.calls)
        assertEquals("<html>pdf</html>", renderer.lastHtml)
        assertArrayEquals("%PDF-1.7\npdf-bytes\n%%EOF\n".toByteArray(), writer.bytes)
    }

    @Test
    fun truncatedPdfCannotReachPicker() {
        val launcher = FakeLauncher()
        assertToken("export-render-failed") {
            store(launcher = launcher, renderer = FakeRenderer("%PDF-1.7\npartial".toByteArray()))
                .savePdf("a.pdf", "html", "")
        }
        assertEquals(0, launcher.launches)
    }

    @Test
    fun savePdfCancelAfterRenderingDoesNotWrite() = runBlocking {
        val launcher = FakeLauncher(null)
        val writer = RecordingWriter()
        val renderer = FakeRenderer()
        val dest = store(launcher = launcher, writer = writer, renderer = renderer)
            .savePdf("doc.pdf", "<html></html>", "")
        assertEquals("", dest)
        assertEquals(1, renderer.calls)
        assertEquals(0, writer.calls)
    }

    @Test
    fun savePdfRendererFailureOrInvalidOutputNeverWrites() {
        val failRenderer = FakeRenderer().apply { failure = IOException("webview print failed") }
        val failWriter = RecordingWriter()
        assertToken("export-render-failed") {
            store(writer = failWriter, renderer = failRenderer)
                .savePdf("doc.pdf", "<html></html>", "")
        }
        assertEquals(0, failWriter.calls)

        val invalidWriter = RecordingWriter()
        assertToken("export-render-failed") {
            store(
                writer = invalidWriter,
                renderer = FakeRenderer("not a pdf".toByteArray()),
            ).savePdf("doc.pdf", "<html></html>", "")
        }
        assertEquals(0, invalidWriter.calls)
    }

    @Test
    fun savePdfRefusesSourceTargetAndHandlesWriteFailure() {
        val renderer = FakeRenderer()
        assertToken("export-target-is-source") {
            store(launcher = FakeLauncher("content://docs/note.md"), renderer = renderer)
                .savePdf("note.md", "<html></html>", "content://docs/note.md")
        }
        assertEquals(1, renderer.calls)

        val writer = RecordingWriter().apply { failure = IOException("read only") }
        assertToken("export-write-failed") {
            store(writer = writer, renderer = renderer)
                .savePdf("doc.pdf", "<html></html>", "")
        }
    }

    @Test
    fun sanitizeExportNameStripsPathsAndEnsuresExtension() {
        assertEquals("note_.html", ExportStore.sanitizeExportName("dir/sub\\note?.html", "html"))
        assertEquals("report.pdf", ExportStore.sanitizeExportName("report", "pdf"))
        assertEquals("document.html", ExportStore.sanitizeExportName("   ", "html"))
        assertEquals("a.pdf", ExportStore.sanitizeExportName("a.HTML", "pdf"))
    }
}
