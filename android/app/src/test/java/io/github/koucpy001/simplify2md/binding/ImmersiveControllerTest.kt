package io.github.koucpy001.simplify2md.binding

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class ImmersiveControllerTest {
    @Test
    fun delayedBridgeCallCannotKeepPausedWindowAwake() {
        val host = RecordingHost()
        val controller = ImmersiveController(host)
        controller.onPause()
        controller.set(true, true)
        assertFalse(host.keepOn)
        controller.onResume()
        assertTrue(host.keepOn)
    }


    private class RecordingHost : ImmersiveHost {
        val calls = mutableListOf<String>()
        var barsHidden = false
        var keepOn = false
        override fun setSystemBarsHidden(hidden: Boolean) {
            barsHidden = hidden
            calls.add("bars:$hidden")
        }
        override fun setKeepScreenOn(enabled: Boolean) {
            keepOn = enabled
            calls.add("keep:$enabled")
        }
    }

    @Test
    fun enterHidesBarsAndOptionalKeepAwake() {
        val host = RecordingHost()
        val controller = ImmersiveController(host)
        controller.set(true, true)
        assertTrue(controller.active)
        assertTrue(controller.keepAwake)
        assertTrue(host.barsHidden)
        assertTrue(host.keepOn)
        assertEquals(listOf("bars:true", "keep:true"), host.calls)

        controller.set(true, false)
        assertTrue(host.barsHidden)
        assertFalse(host.keepOn)
        assertEquals("keep:false", host.calls.last())
    }

    @Test
    fun leavingRestoresBarsAndReleasesKeepAwake() {
        val host = RecordingHost()
        val controller = ImmersiveController(host)
        controller.set(true, true)
        controller.set(false, true)
        assertFalse(controller.active)
        assertFalse(host.barsHidden)
        assertFalse(host.keepOn)
    }

    @Test
    fun backgroundReleasesKeepAwakeAndResumeRestoresImmersiveState() {
        val host = RecordingHost()
        val controller = ImmersiveController(host)
        controller.set(true, true)
        host.calls.clear()
        controller.onPause()
        assertFalse(host.keepOn)
        // Bars stay hidden while in the background; nothing else is touched.
        assertTrue(host.barsHidden)
        assertEquals(listOf("keep:false"), host.calls)

        host.calls.clear()
        controller.onResume()
        assertTrue(host.barsHidden)
        assertTrue(host.keepOn)
        assertEquals(listOf("bars:true", "keep:true"), host.calls)
    }

    @Test
    fun backgroundWithKeepAwakeDisabledStaysOffOnResume() {
        val host = RecordingHost()
        val controller = ImmersiveController(host)
        controller.set(true, false)
        controller.onPause()
        controller.onResume()
        assertTrue(host.barsHidden)
        assertFalse(host.keepOn)
    }

    @Test
    fun inactiveResumeShowsBarsAndKeepsScreenOff() {
        val host = RecordingHost()
        val controller = ImmersiveController(host)
        controller.onResume()
        assertFalse(host.barsHidden)
        assertFalse(host.keepOn)
        controller.onDestroy()
        assertFalse(host.keepOn)
    }
}
