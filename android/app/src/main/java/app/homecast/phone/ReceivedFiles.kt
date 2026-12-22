package app.homecast.phone

import android.content.ContentValues
import android.content.Context
import android.content.Intent
import android.media.MediaScannerConnection
import android.net.Uri
import android.os.Build
import android.os.Environment
import android.os.StatFs
import android.provider.MediaStore
import android.webkit.MimeTypeMap
import java.io.File
import java.io.OutputStream
import java.util.UUID

/**
 * Saves files arriving from the PC: photos and videos to the gallery, the rest to Music or Downloads, each in a
 * Homecast folder. Names come from the PC, so they are cleaned, and an existing file is never replaced.
 */
class ReceivedFiles(private val context: Context) {
    private class Open(val stream: OutputStream, val size: Long, val name: String, val uri: Uri?, val part: File?) { var written = 0L }
    private val open = HashMap<String, Open>()
    private val saved = HashMap<String, Pair<Uri, String>>()

    fun room(bytes: Long) = StatFs(Environment.getExternalStorageDirectory().path).availableBytes > bytes + 100L * 1024 * 1024

    private fun clean(name: String): String {
        val plain = name.split('/', '\\').last()
            .replace(Regex("[\\u0000-\\u001f\\u007f<>:\"|?*\\u200e\\u200f\\u202a-\\u202e\\u2066-\\u2069]"), "_").trim().trimEnd('.').trimStart('.')
        val safe = plain.ifBlank { "file" }
        val ext = safe.substringAfterLast('.', "").take(20)
        return if (safe.length <= 150) safe else safe.take(145 - ext.length) + if (ext.isEmpty()) "" else ".$ext"
    }

    private fun mime(name: String) =
        MimeTypeMap.getSingleton().getMimeTypeFromExtension(name.substringAfterLast('.', "").lowercase()) ?: "application/octet-stream"

    @Synchronized fun begin(given: String, size: Long): String {
        require(size >= 0) { "Bad file size" }
        val name = clean(given)
        val id = UUID.randomUUID().toString()
        open[id] = if (Build.VERSION.SDK_INT >= 29) {
            val type = mime(name)
            val volume = MediaStore.VOLUME_EXTERNAL_PRIMARY
            val (place, folder) = when (type.substringBefore('/')) {
                "image" -> MediaStore.Images.Media.getContentUri(volume) to Environment.DIRECTORY_PICTURES
                "video" -> MediaStore.Video.Media.getContentUri(volume) to Environment.DIRECTORY_MOVIES
                "audio" -> MediaStore.Audio.Media.getContentUri(volume) to Environment.DIRECTORY_MUSIC
                else -> MediaStore.Downloads.getContentUri(volume) to Environment.DIRECTORY_DOWNLOADS
            }
            fun make(where: Uri, inside: String, kind: String) = context.contentResolver.insert(where, ContentValues().apply {
                put(MediaStore.MediaColumns.DISPLAY_NAME, name)
                put(MediaStore.MediaColumns.MIME_TYPE, kind)
                put(MediaStore.MediaColumns.RELATIVE_PATH, "$inside/Homecast")
                put(MediaStore.MediaColumns.IS_PENDING, 1)
            })
            // The gallery refuses kinds it does not know. Downloads takes anything.
            val uri = (try { make(place, folder, type) } catch (error: Exception) { null })
                ?: make(MediaStore.Downloads.getContentUri(volume), Environment.DIRECTORY_DOWNLOADS, "application/octet-stream")!!
            Open(context.contentResolver.openOutputStream(uri, "w")!!, size, name, uri, null)
        } else {
            val folder = oldFolder().apply { mkdirs() }
            val part = File(folder, "$id.part")
            Open(part.outputStream(), size, name, null, part)
        }
        return id
    }

    @Suppress("DEPRECATION")
    private fun oldFolder() = File(Environment.getExternalStoragePublicDirectory(Environment.DIRECTORY_DOWNLOADS), "Homecast")

    @Synchronized fun write(id: String, data: ByteArray) {
        val file = open[id] ?: error("That file is no longer open")
        check(file.written + data.size <= file.size) { "More data than announced" }
        file.stream.write(data)
        file.written += data.size
    }

    @Synchronized fun finish(id: String): String {
        val file = open[id] ?: error("That file is no longer open")
        check(file.written == file.size) { "The file is incomplete" }
        file.stream.close()
        open.remove(id)
        if (file.uri != null) {
            context.contentResolver.update(file.uri, ContentValues().apply { put(MediaStore.MediaColumns.IS_PENDING, 0) }, null, null)
            saved[id] = file.uri to (context.contentResolver.getType(file.uri) ?: mime(file.name))
            return file.name
        }
        val stem = file.name.substringBeforeLast('.')
        val ext = file.name.substringAfterLast('.', "").let { if (it.isEmpty()) "" else ".$it" }
        val final = generateSequence(0) { it + 1 }.map { File(oldFolder(), if (it == 0) file.name else "$stem ($it)$ext") }.first { it.createNewFile() }
        check(file.part!!.renameTo(final)) { "The file could not be saved" }
        MediaScannerConnection.scanFile(context, arrayOf(final.path), null) { _, uri -> if (uri != null) synchronized(this) { saved[id] = uri to mime(final.name) } }
        return final.name
    }

    @Synchronized fun abandon(id: String) {
        val file = open.remove(id) ?: return
        try { file.stream.close() } catch (error: Exception) { /* removed next */ }
        file.uri?.let { context.contentResolver.delete(it, null, null) }
        file.part?.delete()
    }

    fun abandonAll() = synchronized(this) { open.keys.toList() }.forEach(::abandon)

    @Synchronized fun viewIntent(id: String): Intent? {
        val (uri, type) = saved[id] ?: return null
        return Intent(Intent.ACTION_VIEW).setDataAndType(uri, type).addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION or Intent.FLAG_ACTIVITY_NEW_TASK)
    }
}
