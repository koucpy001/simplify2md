package io.github.koucpy001.simplify2md.storage

import io.github.koucpy001.simplify2md.bridge.Bridge
import io.github.koucpy001.simplify2md.bridge.BridgeMethods
import org.json.JSONArray

/**
 * Export bindings for v0.4.0 P1-05/P1-06: `SaveHtmlExport` and `SavePdfExport`.
 *
 * Each takes `(defaultName, content, sourceUri)`. `content` is already the
 * complete self-contained offline HTML (HTML export) or paginated print HTML
 * (PDF export). Cancel resolves `""`; failures carry stable tokens
 * (`export-busy`, `export-permission`, `export-write-failed`,
 * `export-render-failed`, `export-target-is-source`).
 */
class ExportBindings(private val store: ExportStore, private val transfer: ZipTransfer) {

    suspend fun saveHtml(defaultName: String, html: String, sourceUri: String): String =
        store.saveHtml(defaultName, html, sourceUri)

    suspend fun savePdf(defaultName: String, html: String, sourceUri: String): String =
        store.savePdf(defaultName, html, sourceUri)

    fun registerOn(bridge: Bridge) {
        bridge.registerHandler(BridgeMethods.SAVE_ZIP_EXPORT) { args: JSONArray ->
            if (args.length() == 4) {
                transfer.abort(args.getString(3))
                return@registerHandler ""
            }
            val bytes = android.util.Base64.decode(args.getString(1), android.util.Base64.NO_WRAP)
            val input = if (args.length() == 3) bytes.inputStream() else {
                transfer.push(args.getString(3), args.getInt(4), args.getInt(5), bytes)
                    ?: return@registerHandler "next"
            }
            input.use { store.saveZip(args.getString(0), it, args.optString(2, "")) }
        }
        bridge.registerHandler(BridgeMethods.SAVE_HTML_EXPORT) { args: JSONArray ->
            saveHtml(
                defaultName = args.optString(0, ""),
                html = args.optString(1, ""),
                sourceUri = args.optString(2, ""),
            )
        }
        bridge.registerHandler(BridgeMethods.SAVE_PDF_EXPORT) { args: JSONArray ->
            savePdf(
                defaultName = args.optString(0, ""),
                html = args.optString(1, ""),
                sourceUri = args.optString(2, ""),
            )
        }
    }
}
