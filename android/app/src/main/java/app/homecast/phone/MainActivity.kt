package app.homecast.phone

import android.annotation.SuppressLint
import android.content.Intent
import android.content.pm.ActivityInfo
import android.content.pm.PackageManager
import android.media.projection.MediaProjectionConfig
import android.media.projection.MediaProjectionManager
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.view.View
import android.view.WindowManager
import android.webkit.WebResourceRequest
import android.webkit.WebResourceResponse
import android.webkit.WebView
import android.webkit.WebViewClient
import android.widget.FrameLayout
import androidx.activity.ComponentActivity
import androidx.activity.OnBackPressedCallback
import androidx.activity.result.PickVisualMediaRequest
import androidx.activity.result.contract.ActivityResultContracts
import androidx.core.content.IntentCompat
import androidx.core.view.ViewCompat
import androidx.core.view.WindowCompat
import androidx.core.view.WindowInsetsCompat
import androidx.core.view.WindowInsetsControllerCompat
import androidx.webkit.WebViewAssetLoader
import org.json.JSONArray
import org.json.JSONObject

/** Shows the app's pages (phone/) and does what a page cannot: pickers, permissions, full screen. */
class MainActivity : ComponentActivity() {
    private lateinit var web: WebView
    private lateinit var frame: FrameLayout
    private lateinit var bridge: Bridge
    private var full = false
    private var pageReady = false
    private val waiting = mutableListOf<Pair<String, String>>()

    private val pickMedia = registerForActivityResult(ActivityResultContracts.PickMultipleVisualMedia(100)) { picked(it) }
    private val pickAny = registerForActivityResult(ActivityResultContracts.GetMultipleContents()) { picked(it) }
    private val askNotify = registerForActivityResult(ActivityResultContracts.RequestPermission()) { }
    private val askStorage = registerForActivityResult(ActivityResultContracts.RequestPermission()) { }
    private val askAudio = registerForActivityResult(ActivityResultContracts.RequestPermission()) { askProjection() }
    private val askScreen = registerForActivityResult(ActivityResultContracts.StartActivityForResult()) { result ->
        val data = result.data
        if (result.resultCode == RESULT_OK && data != null) SessionService.show(this, data) else emit("show-ended", "{}")
    }

    @SuppressLint("SetJavaScriptEnabled")
    override fun onCreate(state: Bundle?) {
        super.onCreate(state)
        WindowCompat.setDecorFitsSystemWindows(window, false)
        window.attributes = window.attributes.apply {
            if (Build.VERSION.SDK_INT >= 28) layoutInDisplayCutoutMode = WindowManager.LayoutParams.LAYOUT_IN_DISPLAY_CUTOUT_MODE_SHORT_EDGES
        }
        WebView.setWebContentsDebuggingEnabled(BuildConfig.DEBUG)
        frame = FrameLayout(this).apply { setBackgroundColor(getColor(R.color.wall)) }
        web = WebView(this).apply {
            setBackgroundColor(getColor(R.color.wall))
            settings.javaScriptEnabled = true
            settings.mediaPlaybackRequiresUserGesture = false
            settings.allowFileAccess = false
            settings.allowContentAccess = false
            settings.textZoom = 100
            overScrollMode = View.OVER_SCROLL_NEVER
        }
        frame.addView(web)
        setContentView(frame)
        ViewCompat.setOnApplyWindowInsetsListener(frame) { view, insets ->
            val kinds = WindowInsetsCompat.Type.systemBars() or WindowInsetsCompat.Type.displayCutout() or WindowInsetsCompat.Type.ime()
            val bars = insets.getInsets(kinds)
            if (full) view.setPadding(0, 0, 0, 0) else view.setPadding(bars.left, bars.top, bars.right, bars.bottom)
            WindowInsetsCompat.CONSUMED
        }

        bridge = Bridge(this)
        ScreenShare.tell = { name, json -> emit(name, json) }
        val pages = WebViewAssetLoader.Builder()
            .addPathHandler("/shared/") { path -> SharedFiles.serve(this, path) }
            .addPathHandler("/assets/", WebViewAssetLoader.AssetsPathHandler(this))
            .build()
        web.webViewClient = object : WebViewClient() {
            override fun shouldInterceptRequest(view: WebView, request: WebResourceRequest): WebResourceResponse? =
                pages.shouldInterceptRequest(request.url)
            // The app's own page is the only one ever shown: it is the only one that may use the bridge.
            override fun shouldOverrideUrlLoading(view: WebView, request: WebResourceRequest) = true
        }
        web.addJavascriptInterface(bridge, "HomecastNative")
        web.loadUrl("https://appassets.androidplatform.net/assets/www/index.html")

        onBackPressedDispatcher.addCallback(this, object : OnBackPressedCallback(true) {
            override fun handleOnBackPressed() { if (pageReady) emit("back", "{}") else moveTaskToBack(true) }
        })
        if (state == null) received(intent)
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        received(intent)
    }

    override fun onStart() { super.onStart(); bridge.discovery.start() }
    override fun onStop() { bridge.discovery.stop(); super.onStop() }

    override fun onDestroy() {
        ScreenShare.tell = null
        ScreenShare.stop()
        bridge.close()
        SessionService.end(this)
        web.destroy()
        super.onDestroy()
    }

    /** Calls the page. Anything that happens before it has loaded waits. */
    fun emit(name: String, json: String) = runOnUiThread {
        if (pageReady) web.evaluateJavascript("fromNative(${JSONObject.quote(name)},$json)", null)
        else waiting.add(name to json)
    }

    fun ready() = runOnUiThread {
        pageReady = true
        waiting.toList().also { waiting.clear() }.forEach { (name, json) -> emit(name, json) }
    }

    // ---------- choosing files ----------
    fun pick(kind: String) = runOnUiThread {
        try {
            when (kind) {
                "media" -> pickMedia.launch(PickVisualMediaRequest(ActivityResultContracts.PickVisualMedia.ImageAndVideo))
                "audio" -> pickAny.launch("audio/*")
                else -> pickAny.launch("*/*")
            }
        } catch (error: Exception) { emit("toast", JSONObject().put("message", "No app on this phone can choose files.").toString()) }
    }

    private fun picked(uris: List<Uri>) = describe("picked", uris)

    private fun describe(event: String, uris: List<Uri>) {
        Thread {
            val list = JSONArray()
            uris.forEach { uri -> SharedFiles.add(this, uri)?.let(list::put) }
            if (list.length() < uris.size) emit("toast", JSONObject().put("message", "Some files could not be opened.").toString())
            emit(event, list.toString())
        }.start()
    }

    /** Files sent here with another app's Share button. */
    private fun received(intent: Intent?) {
        val uris = when (intent?.action) {
            Intent.ACTION_SEND -> listOfNotNull(IntentCompat.getParcelableExtra(intent, Intent.EXTRA_STREAM, Uri::class.java))
            Intent.ACTION_SEND_MULTIPLE -> IntentCompat.getParcelableArrayListExtra(intent, Intent.EXTRA_STREAM, Uri::class.java)?.toList().orEmpty()
            else -> return
        }.filter { it.scheme == "content" && it.authority != "app.homecast.phone.files" }.take(1000)
        if (uris.isNotEmpty()) { describe("shared", uris); return }
        val text = intent.getStringExtra(Intent.EXTRA_TEXT) ?: return
        emit("shared", JSONArray().put(SharedFiles.addText(this, text)).toString())
    }

    // ---------- permissions ----------
    private fun has(permission: String) = checkSelfPermission(permission) == PackageManager.PERMISSION_GRANTED

    fun sessionPermissions() = runOnUiThread {
        if (Build.VERSION.SDK_INT >= 33 && !has(android.Manifest.permission.POST_NOTIFICATIONS)) askNotify.launch(android.Manifest.permission.POST_NOTIFICATIONS)
        if (Build.VERSION.SDK_INT <= 28 && !has(android.Manifest.permission.WRITE_EXTERNAL_STORAGE)) askStorage.launch(android.Manifest.permission.WRITE_EXTERNAL_STORAGE)
    }

    fun startShow() = runOnUiThread {
        if (Build.VERSION.SDK_INT >= 29 && !has(android.Manifest.permission.RECORD_AUDIO)) askAudio.launch(android.Manifest.permission.RECORD_AUDIO)
        else askProjection()
    }

    private fun askProjection() {
        val manager = getSystemService(MediaProjectionManager::class.java)
        askScreen.launch(
            if (Build.VERSION.SDK_INT >= 34) manager.createScreenCaptureIntent(MediaProjectionConfig.createConfigForDefaultDisplay())
            else manager.createScreenCaptureIntent()
        )
    }

    // ---------- the PC's screen ----------
    fun fullScreen(on: Boolean) = runOnUiThread {
        full = on
        requestedOrientation = if (on) ActivityInfo.SCREEN_ORIENTATION_SENSOR_LANDSCAPE else ActivityInfo.SCREEN_ORIENTATION_UNSPECIFIED
        if (on) window.addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON) else window.clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
        val bars = WindowInsetsControllerCompat(window, frame)
        bars.systemBarsBehavior = WindowInsetsControllerCompat.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE
        if (on) bars.hide(WindowInsetsCompat.Type.systemBars()) else bars.show(WindowInsetsCompat.Type.systemBars())
        ViewCompat.requestApplyInsets(frame)
    }
}
