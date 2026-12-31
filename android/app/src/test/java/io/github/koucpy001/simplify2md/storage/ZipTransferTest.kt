package io.github.koucpy001.simplify2md.storage

import org.junit.Assert.*
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder

class ZipTransferTest {
    @get:Rule val folder = TemporaryFolder()

    @Test fun sequenceAndCleanup() {
        val transfer = ZipTransfer(folder.root)
        val header = byteArrayOf(80,75,3,4)
        assertNull(transfer.push("a", 0, 2, header))
        assertTrue(runCatching { transfer.push("b", 1, 2, header) }.isFailure)
        assertTrue(runCatching { transfer.push("a", 1, 2, header) }.isFailure)
        assertNull(transfer.push("b", 0, 3, header))
        assertTrue(runCatching { transfer.push("b", 2, 3, header) }.isFailure)
        assertNull(transfer.push("c", 0, 2, header))
        transfer.push("c", 1, 2, byteArrayOf(5))!!.use {
            assertArrayEquals(header + byteArrayOf(5), it.readBytes())
        }
        assertNull(transfer.push("d", 0, 2, header))
        transfer.abort("d")
        assertTrue(runCatching { transfer.push("d", 1, 2, header) }.isFailure)
        transfer.close()
        assertTrue(folder.root.listFiles()!!.isEmpty())
    }
}
