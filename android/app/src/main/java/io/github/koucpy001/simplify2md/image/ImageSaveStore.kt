package io.github.koucpy001.simplify2md.image

import io.github.koucpy001.simplify2md.bridge.BridgeException
import java.net.URLDecoder
import kotlinx.coroutines.sync.Mutex

/** Reads the original bytes behind an app-resolved image document URI. */
fun interface ImageBytesReader {
    fun read(uri: String): ByteArray
}

/** Creates a user-chosen SAF destination document; null / blank means cancelled. */
interface ImageSaveLauncher {
    suspend fun createDocument(defaultName: String, mime: String): String?
}

/** Writes the original bytes to the created SAF destination. */
fun interface ImageDocumentWriter {
    fun write(uri: String, bytes: ByteArray)
}

/**
 * Android image file operations (v0.4.0 P1-03). The source image must resolve
 * through [RelativeImageResolver] (the same SAF/tree grant rules as preview
 * loading); remote/data URLs are rejected because Android has no local file to
 * copy. Destination access comes only from ACTION_CREATE_DOCUMENT.
 */
class ImageSaveStore(
    private val resolver: RelativeImageResolver,
    private val bytes: ImageBytesReader,
    private val launcher: ImageSaveLauncher,
    private val writer: ImageDocumentWriter,
    private val maxBytes: Long = RelativeImageResolver.MAX_IMAGE_BYTES,
) {

    private val saveLock = Mutex()

    suspend fun saveImageAs(src: String, mdUri: String, imageRoot: String, defaultName: String): String {
        // ACTION_CREATE_DOCUMENT has one result slot. Ignore repeated taps until it returns.
        if (!saveLock.tryLock()) return ""
        return try {
            saveImage(src, mdUri, imageRoot, defaultName)
        } finally {
            saveLock.unlock()
        }
    }

    private suspend fun saveImage(src: String, mdUri: String, imageRoot: String, defaultName: String): String {
        val resolved = resolver.resolve(src, mdUri, imageRoot)
        if (resolved.uri.isBlank()) {
            throw BridgeException(
                "image-save-unsupported",
                "image-save-unsupported: only local images can be saved",
            )
        }
        val name = sanitizeImageName(defaultName, src)
        val raw = try {
            bytes.read(resolved.uri)
        } catch (e: SecurityException) {
            throw BridgeException("image-permission", "image-permission: ${e.message ?: "denied"}")
        } catch (e: Exception) {
            throw BridgeException("image-load-failed", "image-load-failed: ${e.message ?: e.javaClass.simpleName}")
        }
        if (raw.size.toLong() > maxBytes) {
            throw BridgeException(
                "image-too-large",
                "image-too-large: image larger than ${maxBytes / (1024 * 1024)} MB",
            )
        }
        val dest = launcher.createDocument(name, resolved.mime.ifBlank { "application/octet-stream" }) ?: return ""
        if (dest.isBlank()) return ""
        try {
            writer.write(dest, raw)
        } catch (e: SecurityException) {
            throw BridgeException("image-permission", "image-permission: ${e.message ?: "denied"}")
        } catch (e: Exception) {
            throw BridgeException("image-save-failed", "image-save-failed: ${e.message ?: e.javaClass.simpleName}")
        }
        return dest
    }

    companion object {
        /**
         * Keeps only the basename and replaces characters forbidden in SAF
         * display names, falling back to the source basename or "image".
         */
        fun sanitizeImageName(defaultName: String, src: String): String {
            val candidate = defaultName.ifBlank {
                val decoded = runCatching { URLDecoder.decode(src.substringAfterLast('/'), "UTF-8") }
                    .getOrDefault(src.substringAfterLast('/'))
                decoded
            }
            val base = candidate.replace('\\', '/').substringAfterLast('/')
            val cleaned = base.map { ch ->
                if (ch.code < 0x20 || ch in "<>:\"/\\|?*") '_' else ch
            }.joinToString("").trim()
            if (cleaned.isEmpty() || cleaned == "." || cleaned == "..") return "image"
            return cleaned
        }
    }
}
