package io.github.koucpy001.simplify2md.image

import io.github.koucpy001.simplify2md.bridge.Bridge
import io.github.koucpy001.simplify2md.bridge.BridgeException
import io.github.koucpy001.simplify2md.bridge.BridgeMethods
import org.json.JSONArray

/**
 * Image file operations for P1-03: `SaveImageAs` and `RevealImage`.
 *
 * `SaveImageAs(src, mdUri, imageRoot, defaultName)` resolves the image through
 * the same SAF/tree rules as `LoadImageForSrc`, asks the system for a
 * destination with ACTION_CREATE_DOCUMENT, and copies the original bytes.
 * Cancel resolves `""`; failures carry stable tokens (`image-permission`,
 * `image-save-failed`, `image-save-unsupported`, ...). `RevealImage` is a
 * Windows-only affordance; on Android it rejects with `image-reveal-unsupported`.
 */
class ImageFileBindings(private val saveStore: ImageSaveStore) {

    suspend fun saveImageAs(
        src: String,
        mdUri: String,
        imageRoot: String,
        defaultName: String,
    ): String = saveStore.saveImageAs(src, mdUri, imageRoot, defaultName)

    fun revealImage(src: String, mdUri: String, imageRoot: String): Nothing {
        throw BridgeException(
            "image-reveal-unsupported",
            "image-reveal-unsupported: 仅 Windows 支持打开图片所在目录",
        )
    }

    fun registerOn(bridge: Bridge) {
        bridge.registerHandler(BridgeMethods.SAVE_IMAGE_AS) { args: JSONArray ->
            saveImageAs(
                src = args.optString(0, ""),
                mdUri = args.optString(1, ""),
                imageRoot = args.optString(2, ""),
                defaultName = args.optString(3, ""),
            )
        }
        bridge.registerHandler(BridgeMethods.REVEAL_IMAGE) { args: JSONArray ->
            revealImage(
                src = args.optString(0, ""),
                mdUri = args.optString(1, ""),
                imageRoot = args.optString(2, ""),
            )
        }
    }
}
