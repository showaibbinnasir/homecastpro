package app.homecast.phone

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.Context
import android.content.Intent
import android.content.pm.ServiceInfo
import android.content.res.Configuration
import android.os.Build
import android.os.IBinder
import androidx.core.app.NotificationCompat
import androidx.core.app.ServiceCompat
import androidx.core.content.IntentCompat

/** Keeps the connection alive while the phone is used for something else, and says so in the notification bar. */
class SessionService : Service() {
    override fun onBind(intent: Intent?): IBinder? = null

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        when (intent?.action) {
            "stop-show" -> { ScreenShare.stop(); return START_NOT_STICKY }
            "show" -> {
                val data = IntentCompat.getParcelableExtra(intent, "data", Intent::class.java)
                try {
                    // Android only hands over the screen once this kind of service is running.
                    foreground(true)
                    ScreenShare.start(this, data!!)
                } catch (error: Exception) {
                    ScreenShare.failed(error)
                }
            }
            else -> {
                pc = intent?.getStringExtra("name") ?: pc
                try { foreground(ScreenShare.running) } catch (error: Exception) { stopSelf() }
            }
        }
        return START_NOT_STICKY
    }

    private fun foreground(showing: Boolean) {
        val kind = if (Build.VERSION.SDK_INT < 29) 0 else
            ServiceInfo.FOREGROUND_SERVICE_TYPE_CONNECTED_DEVICE or if (showing) ServiceInfo.FOREGROUND_SERVICE_TYPE_MEDIA_PROJECTION else 0
        ServiceCompat.startForeground(this, 1, Notes.session(this, pc, showing), kind)
    }

    override fun onConfigurationChanged(config: Configuration) { super.onConfigurationChanged(config); ScreenShare.turned(this) }

    override fun onDestroy() { ScreenShare.stop(); super.onDestroy() }

    companion object {
        private var pc = ""
        @Volatile private var active = false
        private fun intent(context: Context, action: String) = Intent(context, SessionService::class.java).setAction(action)
        fun begin(context: Context, name: String) { active = true; start(context, intent(context, "begin").putExtra("name", name)) }
        fun show(context: Context, data: Intent) = start(context, intent(context, "show").putExtra("data", data))
        fun refresh(context: Context) { if (active) start(context, intent(context, "begin")) }
        fun end(context: Context) { active = false; context.stopService(Intent(context, SessionService::class.java)) }
        fun stopShow(context: Context): PendingIntent =
            PendingIntent.getService(context, 2, intent(context, "stop-show"), PendingIntent.FLAG_IMMUTABLE)
        private fun start(context: Context, intent: Intent) {
            try { context.startForegroundService(intent) } catch (error: Exception) { /* not allowed from the background */ }
        }
    }
}

object Notes {
    private var next = 100

    private fun channel(context: Context, id: String, name: String, importance: Int): NotificationManager {
        val manager = context.getSystemService(NotificationManager::class.java)
        manager.createNotificationChannel(NotificationChannel(id, name, importance))
        return manager
    }

    private fun openApp(context: Context) = PendingIntent.getActivity(
        context, 0, Intent(context, MainActivity::class.java).addFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP), PendingIntent.FLAG_IMMUTABLE)

    fun session(context: Context, pc: String, showing: Boolean): Notification {
        channel(context, "session", "Connection", NotificationManager.IMPORTANCE_LOW)
        return NotificationCompat.Builder(context, "session").setSmallIcon(R.drawable.ic_note).setOngoing(true)
            .setContentTitle(if (showing) "Showing this phone on $pc" else "Connected to $pc")
            .setContentIntent(openApp(context))
            .setForegroundServiceBehavior(NotificationCompat.FOREGROUND_SERVICE_IMMEDIATE)
            .apply { if (showing) addAction(0, "Stop showing", SessionService.stopShow(context)) }
            .build()
    }

    fun file(context: Context, title: String, body: String, view: Intent?) {
        val manager = channel(context, "files", "Files", NotificationManager.IMPORTANCE_HIGH)
        val id = synchronized(this) { next++ }
        val tap = if (view == null) openApp(context) else PendingIntent.getActivity(context, id, view, PendingIntent.FLAG_IMMUTABLE)
        manager.notify(id, NotificationCompat.Builder(context, "files").setSmallIcon(R.drawable.ic_note)
            .setContentTitle(title).setContentText(body).setContentIntent(tap).setAutoCancel(true).build())
    }
}
