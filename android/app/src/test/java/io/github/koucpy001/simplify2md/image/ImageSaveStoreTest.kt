package io.github.koucpy001.simplify2md.image

import io.github.koucpy001.simplify2md.bridge.BridgeException
import java.io.IOException
import kotlinx.coroutines.runBlocking
import kotlinx.coroutines.async
import kotlinx.coroutines.CoroutineStart
import org.json.JSONObject
import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class ImageSaveStoreTest {
    @Test
    fun overlappingSaveDoesNotReplacePendingPicker() = runBlocking {
        var launches = 0
        val gate = kotlinx.coroutines.CompletableDeferred<Unit>()
        val store = store(launcher = object : ImageSaveLauncher {
            override suspend fun createDocument(defaultName: String, mime: String): String? {
                launches++
                gate.await()
                return null
            }
        })
        val first = async(start = CoroutineStart.UNDISPATCHED) { store.saveImageAs("images/a.png", mdUri, "", "") }
        val second = async(start = CoroutineStart.UNDISPATCHED) { store.saveImageAs("images/b.png", mdUri, "", "") }
        gate.complete(Unit)
        assertEquals("", first.await())
        assertEquals("", second.await())
        assertEquals(1, launches)
        store.saveImageAs("images/b.png", mdUri, "", "")
        assertEquals(2, launches)
    }


    private class FakePersistence : TreeGrantPersistence {
        override fun takePersistable(treeUri: String) = Unit
        override fun release(treeUri: String) = Unit
        override fun persistedTreeUris(): List<String> = emptyList()
    }

    private class FakeReader(
        var exists: Boolean = true,
        var size: Long? = 1234,
        var mime: String? = "image/png",
    ) : ImageDocumentReader {
        override fun exists(uri: String): Boolean = exists
        override fun size(uri: String): Long? = size
        override fun mimeType(uri: String): String? = mime
    }

    private class FakeLauncher(var dest: String? = "content://dest/copy.png") : ImageSaveLauncher {
        var lastDefaultName: String? = null
        var lastMime: String? = null
        var launches = 0
        override suspend fun createDocument(defaultName: String, mime: String): String? {
            launches++
            lastDefaultName = defaultName
            lastMime = mime
            return dest
        }
    }

    private class RecordingWriter : ImageDocumentWriter {
        var uri: String? = null
        var bytes: ByteArray? = null
        var failure: Exception? = null
        override fun write(uri: String, bytes: ByteArray) {
            failure?.let { throw it }
            this.uri = uri
            this.bytes = bytes
        }
    }

    private val external = "com.android.externalstorage.documents"
    private val mdUri = "content://$external/document/primary%3ANotes%2Fnote.md"

    private fun resolver(
        treeStore: ImageTreeStore = ImageTreeStore(FakePersistence(), { uri -> uri.substringAfterLast('/').replace("%3A", ":") }, { external }),
        reader: ImageDocumentReader = FakeReader(),
    ): RelativeImageResolver {
        if (treeStore.findTreeForDocument("primary:Notes") == null) {
            treeStore.registerTree("content://$external/tree/primary%3ANotes", "doc")
        }
        return RelativeImageResolver(
            treeStore = treeStore,
            coordinator = RelativeImageTreeCoordinator(treeStore, object : TreeGrantLauncher {
                override suspend fun launchTreePicker(): TreeGrantResult = TreeGrantResult.Cancelled
            }),
            reader = reader,
            tokens = MediaTokenStore(),
            documentIdOf = { uri -> uri.substringAfterLast('/').replace("%3A", ":") },
            authorityOf = { external },
            buildChildUri = ChildDocumentUriBuilder { treeUri, childId -> "content://auth/tree/$childId" },
            endpointBase = "https://appassets.androidplatform.net/media/",
        )
    }

    private fun store(
        resolver: RelativeImageResolver = resolver(),
        bytes: ImageBytesReader = ImageBytesReader { ByteArray(0) },
        launcher: ImageSaveLauncher = FakeLauncher(),
        writer: ImageDocumentWriter = RecordingWriter(),
        maxBytes: Long = RelativeImageResolver.MAX_IMAGE_BYTES,
    ) = ImageSaveStore(resolver, bytes, launcher, writer, maxBytes)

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
    fun saveCopiesOriginalBytesAndUsesSanitizedNameAndMime() = runBlocking {
        val payload = byteArrayOf(1, 2, 3, 4, 5)
        val launcher = FakeLauncher("content://dest/副本.png")
        val writer = RecordingWriter()
        val dest = store(
            bytes = ImageBytesReader { payload },
            launcher = launcher,
            writer = writer,
        ).saveImageAs("images/图 1.png", mdUri, "", "图 1.png")

        assertEquals("content://dest/副本.png", dest)
        assertEquals("图 1.png", launcher.lastDefaultName)
        assertEquals("image/png", launcher.lastMime)
        assertEquals("content://dest/副本.png", writer.uri)
        assertArrayEquals(payload, writer.bytes)
    }

    @Test
    fun cancelReturnsEmptyWithoutWriting() = runBlocking {
        val launcher = FakeLauncher(null)
        val writer = RecordingWriter()
        val dest = store(bytes = ImageBytesReader { byteArrayOf(1) }, launcher = launcher, writer = writer)
            .saveImageAs("images/a.png", mdUri, "", "a.png")
        assertEquals("", dest)
        assertEquals(1, launcher.launches)
        assertNull(writer.uri)
    }

    @Test
    fun remoteAndDataSourcesAreRejectedBeforePicking() {
        val launcher = FakeLauncher()
        assertToken("image-save-unsupported") {
            store(launcher = launcher).saveImageAs("https://example.com/a.png", mdUri, "", "a.png")
        }
        assertToken("image-save-unsupported") {
            store(launcher = launcher).saveImageAs("data:image/png;base64,AAAA", mdUri, "", "a.png")
        }
        assertEquals(0, launcher.launches)
    }

    @Test
    fun readPermissionAndWriteFailuresUseStableTokens() {
        assertToken("image-permission") {
            store(bytes = ImageBytesReader { throw SecurityException("revoked") })
                .saveImageAs("images/a.png", mdUri, "", "a.png")
        }
        assertToken("image-load-failed") {
            store(bytes = ImageBytesReader { throw IOException("gone") })
                .saveImageAs("images/a.png", mdUri, "", "a.png")
        }
        val writeFail = RecordingWriter().apply { failure = IOException("disk full") }
        assertToken("image-save-failed") {
            store(bytes = ImageBytesReader { byteArrayOf(1) }, writer = writeFail)
                .saveImageAs("images/a.png", mdUri, "", "a.png")
        }
        val writeDenied = RecordingWriter().apply { failure = SecurityException("denied") }
        assertToken("image-permission") {
            store(bytes = ImageBytesReader { byteArrayOf(1) }, writer = writeDenied)
                .saveImageAs("images/a.png", mdUri, "", "a.png")
        }
    }

    @Test
    fun oversizedImageIsRejectedBeforeDestinationPicker() {
        val launcher = FakeLauncher()
        assertToken("image-too-large") {
            store(
                bytes = ImageBytesReader { ByteArray(4) },
                launcher = launcher,
                maxBytes = 3,
            ).saveImageAs("images/a.png", mdUri, "", "a.png")
        }
        assertEquals(0, launcher.launches)
    }

    @Test
    fun sanitizeImageNameStripsPathsAndForbiddenCharacters() {
        assertEquals("c_file_.png", ImageSaveStore.sanitizeImageName("a/b\\c:file?.png", "images/a.png"))
        assertEquals("image", ImageSaveStore.sanitizeImageName("   ", ".."))
        assertEquals("fallback.png", ImageSaveStore.sanitizeImageName("", "images/fallback.png"))
        assertEquals("image", ImageSaveStore.sanitizeImageName("..", "images/x.png"))
    }

    @Test
    fun imageBindingsExposeSizeAndRevealRejectsOnAndroid() = runBlocking {
        val bindings = ImageBindings(resolver(reader = FakeReader(size = 4321)))
        val json = bindings.loadImageForSrc("images/a.png", mdUri, "")
        assertTrue(json.getString(ImageBindings.KEY_URL).startsWith("https://appassets.androidplatform.net/media/"))
        assertEquals("image/png", json.getString(ImageBindings.KEY_MIME))
        assertEquals(4321L, json.getLong(ImageBindings.KEY_SIZE))

        val resolver = resolver()
        val fileBindings = ImageFileBindings(store(resolver = resolver))
        var thrown: BridgeException? = null
        try {
            fileBindings.revealImage("images/a.png", mdUri, "")
        } catch (e: BridgeException) {
            thrown = e
        }
        assertEquals("image-reveal-unsupported", thrown?.token)
    }

    @Test
    fun loadedSizeIsNullForAbsoluteUrl() = runBlocking {
        val bindings = ImageBindings(resolver())
        val json = bindings.loadImageForSrc("https://example.com/a.png", mdUri, "")
        assertEquals(JSONObject.NULL, json.get(ImageBindings.KEY_SIZE))
    }
}
