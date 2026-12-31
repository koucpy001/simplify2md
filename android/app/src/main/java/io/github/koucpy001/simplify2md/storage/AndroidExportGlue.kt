package io.github.koucpy001.simplify2md.storage

import android.annotation.SuppressLint
import android.app.Activity
import android.content.ActivityNotFoundException
import android.content.ContentResolver
import android.content.Intent
import android.net.Uri
import android.os.Bundle
import android.os.CancellationSignal
import android.os.ParcelFileDescriptor
import android.os.SystemClock
import android.print.PageRange
import android.print.PrintAttributes
import android.print.PrintDocumentAdapter
import android.print.PrintDocumentCallbacks
import android.view.View
import android.view.ViewGroup
import android.webkit.RenderProcessGoneDetail
import android.webkit.WebResourceRequest
import android.webkit.WebResourceResponse
import android.webkit.WebView
import android.webkit.WebViewClient
import androidx.webkit.WebViewAssetLoader
import java.io.ByteArrayInputStream
import java.io.File
import java.io.IOException
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.delay
import kotlinx.coroutines.suspendCancellableCoroutine
import kotlinx.coroutines.withContext
import kotlinx.coroutines.withTimeoutOrNull
import kotlin.coroutines.resume

/** Fixed request code for the export ACTION_CREATE_DOCUMENT picker. */
const val EXPORT_SAVE_REQUEST_CODE: Int = 0x5AF3

/** Dedicated launcher for HTML / PDF export destinations (SAF create document). */
class AndroidExportSaveLauncher(
    private val activity: Activity,
    private val requestCode: Int = EXPORT_SAVE_REQUEST_CODE,
) : ExportLauncher {

    @Volatile
    private var pending: CompletableDeferred<String?>? = null

    override suspend fun createDocument(defaultName: String, mime: String): String? {
        val intent = Intent(Intent.ACTION_CREATE_DOCUMENT).apply {
            addCategory(Intent.CATEGORY_OPENABLE)
            type = mime.ifBlank { "application/octet-stream" }
            putExtra(Intent.EXTRA_TITLE, defaultName)
            addFlags(AndroidSafLauncher.SAF_GRANT_FLAGS)
        }
        val deferred = CompletableDeferred<String?>()
        pending = deferred
        return try {
            try {
                withContext(Dispatchers.Main) {
                    if (activity.isFinishing || activity.isDestroyed) throw IOException("导出窗口已关闭")
                    activity.startActivityForResult(intent, requestCode)
                }
            } catch (_: ActivityNotFoundException) {
                return null
            }
            deferred.await()
        } finally {
            pending = null
        }
    }

    fun onActivityResult(requestCode: Int, resultCode: Int, data: Intent?): Boolean {
        if (requestCode != this.requestCode) return false
        val deferred = pending ?: return true
        val uri = if (resultCode == Activity.RESULT_OK) data?.data?.toString() else null
        deferred.complete(uri?.takeIf { it.isNotBlank() })
        return true
    }
}

/** Writes export bytes to the SAF-created document. */
class AndroidExportDocumentWriter(private val resolver: ContentResolver) : ExportDocumentWriter {
    override fun write(uri: String, input: java.io.InputStream) {
        // Never request truncation. Check and write through the same descriptor.
        // A provider may return a pre-existing document, so never delete on failure.
        val descriptor = resolver.openFileDescriptor(Uri.parse(uri), "rw")
            ?: throw IOException("cannot open export output stream")
        descriptor.use {
            ExportStore.requireEmptyDestination(it.statSize)
            ParcelFileDescriptor.AutoCloseOutputStream(it).use { stream ->
                input.copyTo(stream)
                stream.flush()
            }
        }
    }
}

/**
 * Renders the paginated export HTML to PDF using Android WebView's Chromium
 * print pipeline (`createPrintDocumentAdapter`).
 *
 * The document is served through a synthetic HTTPS URL intercepted in memory;
 * all other requests are refused. JavaScript is enabled only so the host can
 * poll readiness via evaluateJavascript (the export HTML itself has CSP
 * `script-src 'none'`). Printing goes to an app-private temp file first and
 * only validated PDF bytes are returned to [ExportStore].
 */
class AndroidWebViewPdfRenderer(
    private val activity: Activity,
) : ExportPdfRenderer {

    // JS is enabled only for the host-side readiness poll (the export HTML has
    // CSP script-src 'none'). The WebViewClient constructor-call lint warning
    // is the same androidx.webkit false positive documented in MainActivity;
    // onRenderProcessGone IS overridden in the client below.
    @SuppressLint("SetJavaScriptEnabled", "MissingOnRenderProcessGone")
    override suspend fun renderPdf(html: String): ByteArray = withContext(Dispatchers.Main) {
        if (activity.isFinishing || activity.isDestroyed) throw IOException("导出窗口已关闭")
        val bytes = html.toByteArray(Charsets.UTF_8)
        val web = WebView(activity)
        val parent = activity.window?.decorView as? ViewGroup
        var attached = false
        var rendererGone = false
        var printing: PrintDocumentAdapter? = null
        val layout = CompletableDeferred<Boolean>()
        val written = CompletableDeferred<Boolean>()
        try {
            web.settings.javaScriptEnabled = true
            web.settings.domStorageEnabled = false
            web.settings.allowFileAccess = false
            web.settings.allowContentAccess = false
            web.settings.loadsImagesAutomatically = true
            web.alpha = 0f
            web.isFocusable = false
            web.isClickable = false
            web.importantForAccessibility = View.IMPORTANT_FOR_ACCESSIBILITY_NO
            val loaded = CompletableDeferred<Unit>()
            val blocked = WebResourceResponse(
                "text/plain",
                "utf-8",
                403,
                "Forbidden",
                emptyMap(),
                ByteArrayInputStream(ByteArray(0)),
            )
            // Serve the self-contained document through the same in-process
            // asset-loader mechanism the main app uses; no file or network
            // origin is exposed to the print page.
            val assetLoader = WebViewAssetLoader.Builder()
                .setDomain(EXPORT_DOC_DOMAIN)
                .addPathHandler(
                    "/",
                    WebViewAssetLoader.PathHandler { path ->
                        if (path == EXPORT_DOC_PATH || path == "/$EXPORT_DOC_PATH") {
                            WebResourceResponse(
                                "text/html",
                                "utf-8",
                                200,
                                "OK",
                                mapOf("Cache-Control" to "no-store"),
                                ByteArrayInputStream(bytes),
                            )
                        } else {
                            blocked
                        }
                    },
                )
                .build()
            web.webViewClient = object : WebViewClient() {
                override fun shouldInterceptRequest(
                    view: WebView,
                    request: WebResourceRequest,
                ): WebResourceResponse? = assetLoader.shouldInterceptRequest(request.url) ?: blocked

                override fun onPageFinished(view: WebView?, url: String?) {
                    if (!loaded.isCompleted) loaded.complete(Unit)
                }

                override fun onRenderProcessGone(
                    view: WebView?,
                    detail: RenderProcessGoneDetail?,
                ): Boolean {
                    // A dead throwaway export renderer must fail the export, not
                    // crash the host Activity; the WebView is destroyed in finally.
                    rendererGone = true
                    loaded.completeExceptionally(IOException("导出渲染进程已退出"))
                    layout.complete(false)
                    written.complete(false)
                    return true
                }
            }
            if (parent != null) {
                parent.addView(web, ViewGroup.LayoutParams(1, 1))
                attached = true
            }
            web.loadUrl(EXPORT_DOC_URL)
            val pageOk = withTimeoutOrNull(LOAD_TIMEOUT_MS) { loaded.await() } != null
            if (!pageOk) throw IOException("打印页面加载超时")
            if (!waitUntilReady(web) { rendererGone }) throw IOException("导出内容未能就绪")
            val adapter = web.createPrintDocumentAdapter("simplify2md-export")
            printing = adapter
            adapter.onStart()
            val attrs = PrintAttributes.Builder()
                .setMediaSize(PrintAttributes.MediaSize.ISO_A4)
                .setResolution(PrintAttributes.Resolution("pdf", "pdf", 300, 300))
                .setMinMargins(PrintAttributes.Margins.NO_MARGINS)
                .setColorMode(PrintAttributes.COLOR_MODE_COLOR)
                .build()
            printStep(layout, LAYOUT_TIMEOUT_MS, "PDF 页面布局失败") { signal ->
                adapter.onLayout(null, attrs, signal, PrintDocumentCallbacks.layout { layout.complete(it) }, Bundle())
            }
            val temp = File.createTempFile("simplify2md-export-", ".pdf", activity.cacheDir)
            try {
                val pfd = ParcelFileDescriptor.open(
                    temp,
                    ParcelFileDescriptor.MODE_READ_WRITE or ParcelFileDescriptor.MODE_TRUNCATE,
                )
                try {
                    printStep(written, WRITE_TIMEOUT_MS, "PDF 写入失败") { signal ->
                        adapter.onWrite(
                            arrayOf(PageRange.ALL_PAGES), pfd, signal,
                            PrintDocumentCallbacks.write { written.complete(it) },
                        )
                    }
                } finally {
                    pfd.close()
                }
                withContext(Dispatchers.IO) { temp.readBytes() }
            } finally {
                temp.delete()
            }
        } catch (e: LinkageError) {
            throw IOException("当前系统不支持直接打印，请导出 HTML 后使用系统打印", e)
        } finally {
            runCatching { printing?.onFinish() }
            if (!rendererGone) runCatching { web.stopLoading() }
            if (attached) {
                runCatching { (web.parent as? ViewGroup)?.removeView(web) }
            }
            runCatching { web.destroy() }
        }
    }

    private suspend fun printStep(
        result: CompletableDeferred<Boolean>,
        timeout: Long,
        message: String,
        start: (CancellationSignal) -> Unit,
    ) {
        val signal = CancellationSignal()
        try {
            start(signal)
            if (withTimeoutOrNull(timeout) { result.await() } != true) throw IOException(message)
        } catch (failure: Throwable) {
            runCatching { signal.cancel() }
            throw failure
        }
    }

    private suspend fun waitUntilReady(web: WebView, gone: () -> Boolean): Boolean {
        val deadline = SystemClock.uptimeMillis() + READY_TIMEOUT_MS
        while (SystemClock.uptimeMillis() < deadline) {
            if (gone() || activity.isFinishing || activity.isDestroyed) return false
            val result = withTimeoutOrNull(2000) { evaluate(web, READY_JS) }
            if (result != null && result.contains("ready")) return true
            delay(80)
        }
        return false
    }

    private suspend fun evaluate(web: WebView, script: String): String? =
        suspendCancellableCoroutine { cont ->
            web.evaluateJavascript(script) { value ->
                if (cont.isActive) cont.resume(value)
            }
        }

    private companion object {
        const val EXPORT_DOC_DOMAIN = "export.local"
        const val EXPORT_DOC_PATH = "export.html"
        const val EXPORT_DOC_URL = "https://$EXPORT_DOC_DOMAIN/$EXPORT_DOC_PATH"
        const val LOAD_TIMEOUT_MS = 15_000L
        const val READY_TIMEOUT_MS = 15_000L
        const val LAYOUT_TIMEOUT_MS = 15_000L
        const val WRITE_TIMEOUT_MS = 30_000L
        const val READY_JS =
            "(function(){try{" +
                "var imgs=document.images;for(var i=0;i<imgs.length;i++){if(!imgs[i].complete||!imgs[i].naturalWidth)return 'wait';}" +
                "if(document.fonts&&document.fonts.status!=='loaded')return 'wait';" +
                "return 'ready';}catch(e){return 'wait';}})()"
    }
}
