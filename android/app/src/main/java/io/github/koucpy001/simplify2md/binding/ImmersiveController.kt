package io.github.koucpy001.simplify2md.binding

import io.github.koucpy001.simplify2md.bridge.Bridge
import io.github.koucpy001.simplify2md.bridge.BridgeMethods
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import org.json.JSONArray

/** Android window operations used by immersive reading (injected for JVM tests). */
interface ImmersiveHost {
    fun setSystemBarsHidden(hidden: Boolean)
    fun setKeepScreenOn(enabled: Boolean)
}

/**
 * Immersive reading window policy (v0.4.0 P1-01):
 * - entering hides system bars; leaving restores them;
 * - optional keep-awake follows the active reading mode;
 * - entering the background (onPause) always releases keep-awake, and
 *   returning to the foreground restores both bars-hidden and keep-awake when
 *   immersive reading is still active.
 */
class ImmersiveController(private val host: ImmersiveHost) {
    private var paused = false
    var active: Boolean = false
        private set
    var keepAwake: Boolean = false
        private set

    fun set(enabled: Boolean, keepAwake: Boolean) {
        active = enabled
        this.keepAwake = keepAwake
        refreshWindow()
    }

    fun onPause() {
        paused = true
        host.setKeepScreenOn(false)
    }

    fun onResume() {
        paused = false
        refreshWindow()
    }

    fun refreshWindow() {
        if (paused) return
        host.setSystemBarsHidden(active)
        host.setKeepScreenOn(active && keepAwake)
    }

    fun onDestroy() {
        onPause()
    }
}

/** `SetImmersive(enabled, keepAwake)` bridge binding. */
class ImmersiveBindings(private val controller: ImmersiveController) {

    fun registerOn(bridge: Bridge) {
        bridge.registerHandler(BridgeMethods.SET_IMMERSIVE) { args: JSONArray ->
            withContext(Dispatchers.Main.immediate) {
                controller.set(args.optBoolean(0, false), args.optBoolean(1, false))
            }
            null
        }
    }
}
