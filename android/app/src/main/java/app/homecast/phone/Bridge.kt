package app.homecast.phone

import android.content.Intent
import android.net.Uri
import android.os.Build
import android.provider.Settings
import android.util.Base64
import android.webkit.JavascriptInterface
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.Response
import okhttp3.WebSocket
import okhttp3.WebSocketListener
import org.json.JSONObject
import java.util.concurrent.TimeUnit

/** What the page can ask Android to do. Later results go back through MainActivity.emit. */
class Bridge(private val activity: MainActivity) {
    val discovery = Discovery(activity) { data, address ->
        activity.emit("packet", JSONObject().put("data", data).put("address", address).toString())
    }
    private val store = ReceivedFiles(activity)
    private val updater = Updater(activity) { activity.emit("update", it) }
    private val client = OkHttpClient.Builder().connectTimeout(6, TimeUnit.SECONDS).pingInterval(5, TimeUnit.SECONDS).build()
    @Volatile private var socketId = 0
    @Volatile private var socket: WebSocket? = null

    private fun reply(work: () -> Any?): String = try {
        JSONObject().put("value", work() ?: JSONObject.NULL).toString()
    } catch (error: Exception) {
        JSONObject().put("error", error.message ?: error.javaClass.simpleName).toString()
    }

    @JavascriptInterface fun info(): String {
        val name = Settings.Global.getString(activity.contentResolver, Settings.Global.DEVICE_NAME)?.takeIf { it.isNotBlank() } ?: Build.MODEL
        return JSONObject().put("name", name).put("version", BuildConfig.VERSION_NAME).put("canShareSound", Build.VERSION.SDK_INT >= 29).toString()
    }
    @JavascriptInterface fun ready() = activity.ready()
    @JavascriptInterface fun load(key: String): String = Vault.load(activity, key)
    @JavascriptInterface fun save(key: String, value: String) = Vault.save(activity, key, value)
    @JavascriptInterface fun look(packet: String) = discovery.ask(packet)
    @JavascriptInterface fun leaveApp() = activity.runOnUiThread { activity.moveTaskToBack(true) }
    @JavascriptInterface fun fullScreen(on: Boolean) = activity.fullScreen(on)
    @JavascriptInterface fun pick(kind: String) = activity.pick(kind)

    // ---------- the control channel ----------
    @JavascriptInterface fun open(id: Int, url: String) {
        socket?.cancel()
        socketId = id
        fun tell(kind: String, data: String? = null) {
            if (socketId == id) activity.emit("socket", JSONObject().put("id", id).put("kind", kind).put("data", data).toString())
        }
        val request = try { Request.Builder().url(url).build() } catch (error: IllegalArgumentException) { tell("closed"); return }
        socket = client.newWebSocket(request, object : WebSocketListener() {
            override fun onOpen(webSocket: WebSocket, response: Response) = tell("open")
            override fun onMessage(webSocket: WebSocket, text: String) = tell("text", text)
            override fun onClosing(webSocket: WebSocket, code: Int, reason: String) { webSocket.close(1000, null) }
            override fun onClosed(webSocket: WebSocket, code: Int, reason: String) = tell("closed")
            override fun onFailure(webSocket: WebSocket, t: Throwable, response: Response?) = tell("closed")
        })
    }
    @JavascriptInterface fun send(id: Int, text: String) { if (id == socketId) socket?.send(text) }
    @JavascriptInterface fun close(id: Int) { if (id == socketId) socket?.close(1000, null) }

    // ---------- connected ----------
    @JavascriptInterface fun session(on: Boolean, name: String) {
        if (on) { SessionService.begin(activity, name); activity.sessionPermissions() } else SessionService.end(activity)
    }
    @JavascriptInterface fun notify(title: String, body: String, fileId: String) =
        Notes.file(activity, title, body, store.viewIntent(fileId))

    // ---------- received files ----------
    @JavascriptInterface fun fileRoom(bytes: Double) = reply { store.room(bytes.toLong()) }
    @JavascriptInterface fun fileBegin(name: String, size: Double) = reply { store.begin(name, size.toLong()) }
    @JavascriptInterface fun fileWrite(id: String, base64: String) = reply { store.write(id, Base64.decode(base64, Base64.DEFAULT)); null }
    @JavascriptInterface fun fileFinish(id: String) = reply { store.finish(id) }
    @JavascriptInterface fun fileAbandon(id: String) = store.abandon(id)
    @JavascriptInterface fun fileShow(id: String) {
        val intent = store.viewIntent(id) ?: return
        activity.runOnUiThread {
            try { activity.startActivity(intent) } catch (error: Exception) {
                activity.emit("toast", JSONObject().put("message", "No app on this phone opens that kind of file.").toString())
            }
        }
    }

    // ---------- this phone's screen ----------
    @JavascriptInterface fun startShow() = activity.startShow()
    @JavascriptInterface fun showAnswer(sdp: String) = ScreenShare.answer(sdp)
    @JavascriptInterface fun showIce(json: String) = ScreenShare.ice(json)
    @JavascriptInterface fun stopShow() = ScreenShare.stop()

    // ---------- updates ----------
    @JavascriptInterface fun updateCheck() = updater.check()
    @JavascriptInterface fun updateInstall() = updater.install()
    @JavascriptInterface fun updateCancel() = updater.cancel()
    @JavascriptInterface fun updatePage() = activity.runOnUiThread {
        try {
            activity.startActivity(Intent(Intent.ACTION_VIEW, Uri.parse("https://github.com/showaibbinnasir/homecastpro/releases/latest")))
        } catch (error: Exception) { /* no browser */ }
    }

    fun close() {
        socketId = -1
        socket?.cancel()
        store.abandonAll()
        updater.cancel()
    }
}
