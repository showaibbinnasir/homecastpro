package app.homecast.phone

import android.content.Context
import android.net.Uri
import android.provider.OpenableColumns
import android.webkit.WebResourceResponse
import org.json.JSONObject
import java.io.ByteArrayInputStream
import java.io.File
import java.io.InputStream

/** Files on this phone that the person chose to send. The page reads them piece by piece from /shared/id/from/length. */
object SharedFiles {
    private class Entry(val open: () -> InputStream?, val size: Long) { var stream: InputStream? = null; var at = 0L }
    private val entries = HashMap<Int, Entry>()
    private var next = 1

    @Synchronized private fun keep(entry: Entry, name: String): JSONObject {
        val id = next++
        entries[id] = entry
        return JSONObject().put("id", id).put("name", name).put("size", entry.size)
    }

    fun add(context: Context, uri: Uri): JSONObject? = try {
        val resolver = context.contentResolver
        var name = ""
        var size = -1L
        resolver.query(uri, arrayOf(OpenableColumns.DISPLAY_NAME, OpenableColumns.SIZE), null, null, null)?.use { row ->
            if (row.moveToFirst()) {
                val n = row.getColumnIndex(OpenableColumns.DISPLAY_NAME)
                val s = row.getColumnIndex(OpenableColumns.SIZE)
                if (n >= 0 && !row.isNull(n)) name = row.getString(n)
                if (s >= 0 && !row.isNull(s)) size = row.getLong(s)
            }
        }
        if (name.isBlank()) name = uri.lastPathSegment?.substringAfterLast('/') ?: "file"
        if (size <= 0) {
            // Some apps don't say how big a file is, or make it on the fly: take a copy and measure that.
            val copy = File.createTempFile("send", null, folder(context))
            resolver.openInputStream(uri)!!.use { from -> copy.outputStream().use { from.copyTo(it) } }
            keep(Entry({ copy.inputStream() }, copy.length()), name)
        } else {
            resolver.openInputStream(uri)!!.close() // fails here, not halfway through sending
            val app = context.applicationContext
            keep(Entry({ app.contentResolver.openInputStream(uri) }, size), name)
        }
    } catch (error: Exception) { null }

    fun addText(context: Context, text: String): JSONObject {
        val copy = File.createTempFile("text", ".txt", folder(context)).apply { writeText(text) }
        return keep(Entry({ copy.inputStream() }, copy.length()), "Shared text.txt")
    }

    private fun folder(context: Context) = File(context.cacheDir, "sending").apply {
        mkdirs()
        listFiles()?.filter { System.currentTimeMillis() - it.lastModified() > 86_400_000 }?.forEach { it.delete() }
    }

    @Synchronized fun serve(context: Context, path: String): WebResourceResponse {
        val failed = { WebResourceResponse("text/plain", null, 404, "Not found", emptyMap(), ByteArrayInputStream(ByteArray(0))) }
        try {
            val (id, from, length) = path.split("/").map { it.toLong() }
            val entry = entries[id.toInt()] ?: return failed()
            if (length < 0 || length > 4 * 1024 * 1024) return failed()
            // Pieces are read in order, so the same stream carries on where it stopped.
            if (entry.stream == null || entry.at != from) {
                entry.stream?.close()
                entry.stream = entry.open() ?: return failed()
                entry.at = 0
                while (entry.at < from) {
                    val skipped = entry.stream!!.skip(from - entry.at)
                    if (skipped <= 0) return failed()
                    entry.at += skipped
                }
            }
            val data = ByteArray(length.toInt())
            var got = 0
            while (got < data.size) {
                val n = entry.stream!!.read(data, got, data.size - got)
                if (n < 0) break
                got += n
            }
            entry.at += got
            if (entry.at >= entry.size) { entry.stream?.close(); entry.stream = null }
            return WebResourceResponse("application/octet-stream", null, 200, "OK", mapOf("Cache-Control" to "no-store"), ByteArrayInputStream(data, 0, got))
        } catch (error: Exception) { return failed() }
    }
}
