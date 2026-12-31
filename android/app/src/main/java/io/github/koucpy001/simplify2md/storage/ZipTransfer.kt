package io.github.koucpy001.simplify2md.storage

import java.io.Closeable
import java.io.File
import java.io.InputStream
import java.io.RandomAccessFile
import java.nio.channels.Channels

/** Only expose an ordered, complete archive to the SAF chooser. */
class ZipTransfer(private val cache: File) : Closeable {
    private var handle: RandomAccessFile? = null
    private var path: File? = null
    private var current = ""
    private var expected = 0
    private var count = 0

    @Synchronized
    fun push(id: String, index: Int, total: Int, bytes: ByteArray): InputStream? {
        try {
            require(id.isNotEmpty() && index in 0 until total && bytes.isNotEmpty())
            if (index == 0) {
                close()
                val temp = File.createTempFile("export-", ".part", cache)
                path = temp
                handle = RandomAccessFile(temp, "rw")
                // Android keeps the descriptor usable after unlink, even across a cancelled export.
                temp.delete()
                current = id
                expected = 0
                count = total
            }
            val file = checkNotNull(handle)
            require(current == id && expected == index && count == total)
            file.write(bytes)
            expected++
            if (expected != count) return null
            file.seek(0)
            val temp = path
            val input = Channels.newInputStream(file.channel)
            handle = null
            path = null
            return object : java.io.FilterInputStream(input) {
                override fun close() {
                    try { super.close() } finally { temp?.delete() }
                }
            }
        } catch (e: Exception) {
            close()
            throw e
        }
    }

    @Synchronized
    fun abort(id: String) {
        if (id == current) close()
    }

    @Synchronized
    override fun close() {
        handle?.close()
        handle = null
        path?.delete()
        path = null
    }
}
