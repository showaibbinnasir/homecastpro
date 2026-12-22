package app.homecast.phone

import android.content.Intent
import androidx.core.content.FileProvider
import okhttp3.OkHttpClient
import okhttp3.Request
import org.json.JSONObject
import java.io.File
import java.security.MessageDigest
import java.util.concurrent.Executors

/**
 * Offers new versions from the GitHub releases. The download is checked against the published checksum, and Android
 * itself refuses an update that was not signed with the same key as this app.
 */
class Updater(private val activity: MainActivity, private val tell: (String) -> Unit) {
    private val client = OkHttpClient()
    private val worker = Executors.newSingleThreadExecutor()
    private var state = JSONObject().put("state", "idle")
    private var offer: JSONObject? = null
    @Volatile private var cancelled = false

    private fun set(name: String, more: JSONObject = JSONObject()) {
        state = more.put("state", name).put("current", BuildConfig.VERSION_NAME).put("supported", true)
        tell(state.toString())
    }
    private fun available(later: Boolean = false) = offer!!.let {
        set("available", JSONObject().put("version", it.getString("version")).put("notes", it.optString("notes")).put("later", later))
    }

    private fun newer(version: String): Boolean {
        val theirs = version.split(".").map { it.toInt() }
        val mine = BuildConfig.VERSION_NAME.split(".").map { it.toInt() }
        for (i in 0..2) if (theirs[i] != mine[i]) return theirs[i] > mine[i]
        return false
    }

    fun check() = worker.execute {
        try {
            client.newCall(Request.Builder().url("${BuildConfig.UPDATES}/android.json").build()).execute().use { response ->
                if (response.code == 404) { set("latest"); return@execute } // that release has no phone version
                check(response.isSuccessful)
                val found = JSONObject(response.body!!.string())
                check(found.getString("version").matches(Regex("\\d+\\.\\d+\\.\\d+")) && found.getString("file").matches(Regex("[\\w.-]+\\.apk")))
                if (newer(found.getString("version"))) { offer = found; available() } else { offer = null; set("latest") }
            }
        } catch (error: Exception) { set("error") }
    }

    fun install() = worker.execute {
        val wanted = offer ?: return@execute
        cancelled = false
        val version = wanted.getString("version")
        fun progress(done: Long) = set("downloading", JSONObject().put("version", version).put("notes", wanted.optString("notes")).put("done", done).put("size", wanted.getLong("size")))
        try {
            val folder = File(activity.cacheDir, "updates").apply { mkdirs() }
            folder.listFiles()?.filter { it.name != wanted.getString("file") }?.forEach { it.delete() }
            val file = File(folder, wanted.getString("file"))
            if (!file.exists() || sum(file) != wanted.getString("sha256")) {
                progress(0)
                val base = BuildConfig.UPDATES.replace("/latest/download", "/download/v$version")
                client.newCall(Request.Builder().url("$base/${file.name}").build()).execute().use { response ->
                    check(response.isSuccessful)
                    var done = 0L
                    var told = 0L
                    response.body!!.byteStream().use { from -> file.outputStream().use { to ->
                        val buffer = ByteArray(65536)
                        while (true) {
                            if (cancelled) { file.delete(); available(later = true); return@execute }
                            val n = from.read(buffer)
                            if (n < 0) break
                            to.write(buffer, 0, n)
                            done += n
                            if (System.currentTimeMillis() - told > 250) { told = System.currentTimeMillis(); progress(done) }
                        }
                    } }
                }
                check(sum(file) == wanted.getString("sha256")) { "Checksum" }
            }
            val uri = FileProvider.getUriForFile(activity, "app.homecast.phone.files", file)
            activity.runOnUiThread {
                activity.startActivity(Intent(Intent.ACTION_VIEW).setDataAndType(uri, "application/vnd.android.package-archive").addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION))
            }
            available(later = true) // Android asks now; if the person says no, the offer is still here
        } catch (error: Exception) { set("error", JSONObject().put("version", version)) }
    }

    fun cancel() { cancelled = true }

    private fun sum(file: File): String {
        val digest = MessageDigest.getInstance("SHA-256")
        file.inputStream().use { from -> val buffer = ByteArray(65536); while (true) { val n = from.read(buffer); if (n < 0) break; digest.update(buffer, 0, n) } }
        return digest.digest().joinToString("") { "%02x".format(it) }
    }
}
