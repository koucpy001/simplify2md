package io.github.koucpy001.simplify2md.storage

import io.github.koucpy001.simplify2md.bridge.BridgeException
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.sync.Mutex
import java.io.InputStream

/** Creates a user-chosen SAF destination document; null / blank means cancelled. */
interface ExportLauncher {
    suspend fun createDocument(defaultName: String, mime: String): String?
}

/** Writes the finished export bytes to the created SAF document. */
fun interface ExportDocumentWriter {
    fun write(uri: String, input: InputStream)
}

/** Renders the paginated print HTML to PDF bytes (Android WebView print adapter). */
fun interface ExportPdfRenderer {
    suspend fun renderPdf(html: String): ByteArray
}

/**
 * Android HTML / PDF export policy (v0.4.0 P1-05/P1-06).
 *
 * HTML is written as UTF-8 to an ACTION_CREATE_DOCUMENT target. PDF is first
 * rendered to bytes in app cache space and only then copied to the created
 * document, so renderer failure or cancel never touches any existing file.
 * A single-flight mutex rejects overlapping requests with `export-busy` and a
 * destination equal to the open Markdown URI is refused before any write.
 */
class ExportStore(
    private val launcher: ExportLauncher,
    private val writer: ExportDocumentWriter,
    private val pdfRenderer: ExportPdfRenderer,
) {

    private val lock = Mutex()

    suspend fun saveHtml(defaultName: String, html: String, sourceUri: String): String {
        return saveStream(defaultName, "html", "text/html", html.byteInputStream(), sourceUri)
    }

    suspend fun saveZip(defaultName: String, input: InputStream, sourceUri: String): String {
        val data = input.buffered()
        data.mark(4)
        if (data.read() != 80 || data.read() != 75 || data.read() != 3 || data.read() != 4) {
            throw BridgeException("export-write-failed", "ZIP 数据无效")
        }
        data.reset()
        return saveStream(defaultName, "zip", "application/zip", data, sourceUri)
    }

    private suspend fun saveStream(defaultName: String, ext: String, mime: String, data: InputStream, sourceUri: String): String {
        if (!lock.tryLock()) throw BridgeException("export-busy", "export-busy: 导出正在进行中")
        return try {
            val name = sanitizeExportName(defaultName, ext)
            val uri = launcher.createDocument(name, mime) ?: return ""
            if (uri.isBlank()) return ""
            if (isSourceTarget(uri, sourceUri)) throw targetIsSource()
            writeBytes(uri, data)
            uri
        } finally {
            lock.unlock()
        }
    }

    suspend fun savePdf(defaultName: String, html: String, sourceUri: String): String {
        if (!lock.tryLock()) throw BridgeException("export-busy", "export-busy: 导出正在进行中")
        return try {
            val name = sanitizeExportName(defaultName, "pdf")
            val pdf = try {
                pdfRenderer.renderPdf(html)
            } catch (e: CancellationException) {
                throw e
            } catch (e: BridgeException) {
                throw e
            } catch (e: Exception) {
                throw BridgeException(
                    "export-render-failed",
                    "export-render-failed: ${e.message ?: e.javaClass.simpleName}",
                )
            }
            val tail = pdf.copyOfRange(maxOf(0, pdf.size - 1024), pdf.size).toString(Charsets.US_ASCII)
            if (pdf.size < 5 || pdf.copyOfRange(0, 5).toString(Charsets.US_ASCII) != "%PDF-" ||
                !tail.trimEnd().endsWith("%%EOF")
            ) {
                throw BridgeException("export-render-failed", "export-render-failed: 输出不是有效的 PDF")
            }
            val uri = launcher.createDocument(name, "application/pdf") ?: return ""
            if (uri.isBlank()) return ""
            if (isSourceTarget(uri, sourceUri)) throw targetIsSource()
            writeBytes(uri, pdf.inputStream())
            uri
        } finally {
            lock.unlock()
        }
    }

    private fun isSourceTarget(uri: String, sourceUri: String): Boolean =
        sourceUri.isNotBlank() && (uri == sourceUri || documentKey(uri)?.let { it == documentKey(sourceUri) } == true)

    // A tree URI and a single-document URI can name the same provider document.
    private fun documentKey(value: String): Pair<String, String>? {
        val parsed = runCatching { java.net.URI(value) }.getOrNull() ?: return null
        val authority = parsed.authority ?: return null
        val id = parsed.path?.substringAfter("/document/", "") ?: return null
        return if (id.isEmpty()) null else authority to id
    }

    private fun targetIsSource() = BridgeException(
        "export-target-is-source",
        "export-target-is-source: 不能覆盖 Markdown 原文件",
    )

    private fun writeBytes(uri: String, bytes: InputStream) {
        try {
            writer.write(uri, bytes)
        } catch (e: SecurityException) {
            throw BridgeException("export-permission", "export-permission: ${e.message ?: "denied"}")
        } catch (e: Exception) {
            throw BridgeException(
                "export-write-failed",
                "export-write-failed: ${e.message ?: e.javaClass.simpleName}",
            )
        }
    }

    companion object {
        internal fun requireEmptyDestination(size: Long) {
            if (size != 0L) throw java.io.IOException("目标已有内容或无法确认大小，请新建空文件")
        }

        /** Basename + safe characters; always ends with `.<ext>` (lowercase). */
        fun sanitizeExportName(defaultName: String, ext: String): String {
            val suffix = "." + ext.trimStart('.').lowercase()
            var base = defaultName.replace('\\', '/').substringAfterLast('/')
            base = base.map { ch ->
                if (ch.code < 0x20 || ch in "<>:\"/\\|?*") '_' else ch
            }.joinToString("").trim()
            if (base.isEmpty() || base == "." || base == "..") {
                return "document$suffix"
            }
            if (base.lowercase().endsWith(suffix)) return base
            val dot = base.lastIndexOf('.')
            if (dot > 0 && dot < base.length - 1) {
                val extPart = base.substring(dot + 1)
                if (extPart.length <= 5 && extPart.all { it.isLetterOrDigit() }) {
                    base = base.substring(0, dot)
                }
            }
            return base + suffix
        }
    }
}
