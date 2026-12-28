package io.github.koucpy001.simplify2md.storage

import org.junit.Assert.assertEquals
import org.junit.Test

class DocumentFingerprintTest {
    @Test
    fun streamedStateMatchesOpenAndRecoveryBaselines() {
        for (bytes in listOf(byteArrayOf(), "中文\r\n".toByteArray(), ByteArray(17001) { it.toByte() })) {
            val actual = AndroidSaveDocumentIo.fingerprintOf(bytes.inputStream())
            assertEquals(DocumentFingerprint(bytes.size.toLong(), Sha256.hex(bytes)), actual)
        }
    }
}
