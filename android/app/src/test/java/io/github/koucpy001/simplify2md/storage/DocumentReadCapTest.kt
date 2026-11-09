package io.github.koucpy001.simplify2md.storage

import io.github.koucpy001.simplify2md.bridge.BridgeException
import java.io.ByteArrayInputStream
import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertEquals
import org.junit.Assert.fail
import org.junit.Test

/**
 * The 16 MiB document read cap (AndroidDocumentContentReader / readCapped).
 * The cap is the OOM guard for a hostile or accidental pick, so its boundary
 * is asserted exactly: at-cap passes, one byte over rejects.
 */
class DocumentReadCapTest {

    @Test
    fun belowCapReturnsTheWholeStream() {
        val payload = ByteArray(1024) { (it % 251).toByte() }
        val bytes = readCapped(ByteArrayInputStream(payload), 2048)
        assertArrayEquals(payload, bytes)
    }

    @Test
    fun exactlyAtCapIsAccepted() {
        val payload = ByteArray(4096) { 7 }
        val bytes = readCapped(ByteArrayInputStream(payload), 4096)
        assertEquals(4096, bytes.size)
    }

    @Test
    fun oneByteOverCapRejectsWithTheUserFacingMessage() {
        val payload = ByteArray(4097) { 7 }
        try {
            readCapped(ByteArrayInputStream(payload), 4096)
            fail("an over-cap document must be rejected")
        } catch (e: BridgeException) {
            assertEquals(AndroidDocumentContentReader.DOCUMENT_TOO_LARGE, e.message)
        }
    }

    @Test
    fun emptyStreamReadsEmpty() {
        assertEquals(0, readCapped(ByteArrayInputStream(ByteArray(0)), 16).size)
    }
}
