package app.homecast.phone

import android.annotation.SuppressLint
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.media.AudioAttributes
import android.media.AudioFormat
import android.media.AudioPlaybackCaptureConfiguration
import android.media.AudioRecord
import android.media.projection.MediaProjection
import android.os.Build
import android.os.Handler
import android.os.HandlerThread
import android.util.DisplayMetrics
import android.util.Log
import android.view.WindowManager
import org.json.JSONObject
import org.webrtc.AudioSource
import org.webrtc.CandidatePairChangeEvent
import org.webrtc.DataChannel
import org.webrtc.DefaultVideoDecoderFactory
import org.webrtc.DefaultVideoEncoderFactory
import org.webrtc.EglBase
import org.webrtc.IceCandidate
import org.webrtc.MediaConstraints
import org.webrtc.MediaStream
import org.webrtc.PeerConnection
import org.webrtc.PeerConnectionFactory
import org.webrtc.RtpParameters
import org.webrtc.RtpReceiver
import org.webrtc.ScreenCapturerAndroid
import org.webrtc.SdpObserver
import org.webrtc.SessionDescription
import org.webrtc.SurfaceTextureHelper
import org.webrtc.VideoSource
import org.webrtc.audio.JavaAudioDeviceModule
import java.nio.ByteBuffer

/** Sends this phone's screen, and the sound of apps that allow it, straight to the PC. */
object ScreenShare {
    var tell: ((String, String) -> Unit)? = null
    val running get() = session != null

    // Everything here runs on one thread, so starting, turning and stopping never overlap.
    private val thread = HandlerThread("screen-share").apply { start() }
    private val handler = Handler(thread.looper)
    @Volatile private var session: Session? = null

    fun start(context: Context, data: Intent) = post {
        session?.close()
        session = null
        session = Session(context.applicationContext, data).also { it.begin() }
        SessionService.refresh(context.applicationContext)
    }
    fun answer(sdp: String) = post { session?.answer(sdp) }
    fun ice(json: String) = post { session?.ice(JSONObject(json)) }
    fun turned(context: Context) = post { session?.turned() }
    fun stop() = post { finish("") }
    fun failed(error: Throwable) = post {
        Log.e("Homecast", "Screen share failed", error)
        finish("This phone could not start sharing its screen.", always = true)
    }

    private fun finish(message: String, always: Boolean = false) {
        val old = session
        session = null
        old?.close()
        if (old == null && !always) return
        tell?.invoke("show-ended", JSONObject().put("message", message).toString())
        old?.let { SessionService.refresh(it.context) }
    }

    private fun post(work: () -> Unit) { handler.post { try { work() } catch (error: Throwable) { if (session != null) failed(error) else Log.e("Homecast", "Screen share", error) } } }

    private var factoryReady = false

    private class Session(val context: Context, data: Intent) {
        private val egl = EglBase.create()
        private val sound = if (Build.VERSION.SDK_INT >= 29 &&
            context.checkSelfPermission(android.Manifest.permission.RECORD_AUDIO) == PackageManager.PERMISSION_GRANTED) PhoneSound() else null
        private val module: JavaAudioDeviceModule
        private val factory: PeerConnectionFactory
        private val helper = SurfaceTextureHelper.create("screen-frames", egl.eglBaseContext)
        private val video: VideoSource
        private var audio: AudioSource? = null
        private val capturer = ScreenCapturerAndroid(data, object : MediaProjection.Callback() {
            override fun onStop() { ScreenShare.stop() } // stopped from Android's own controls
        })
        private var pc: PeerConnection? = null
        private val early = mutableListOf<IceCandidate>()
        private var answered = false

        init {
            if (!factoryReady) {
                PeerConnectionFactory.initialize(PeerConnectionFactory.InitializationOptions.builder(context).createInitializationOptions())
                factoryReady = true
            }
            module = JavaAudioDeviceModule.builder(context)
                .setSampleRate(48000).setUseStereoInput(true)
                .setUseHardwareAcousticEchoCanceler(false).setUseHardwareNoiseSuppressor(false)
                // The library reads the microphone. Every buffer is replaced with the phone's own sound before use.
                .setAudioBufferCallback { buffer, _, _, _, bytes, time -> sound?.fill(buffer, bytes); time }
                .createAudioDeviceModule()
            factory = PeerConnectionFactory.builder().setAudioDeviceModule(module)
                .setVideoEncoderFactory(DefaultVideoEncoderFactory(egl.eglBaseContext, true, true))
                .setVideoDecoderFactory(DefaultVideoDecoderFactory(egl.eglBaseContext)).createPeerConnectionFactory()
            video = factory.createVideoSource(false)
        }

        private fun size(): Pair<Int, Int> {
            val metrics = DisplayMetrics()
            @Suppress("DEPRECATION") context.getSystemService(WindowManager::class.java).defaultDisplay.getRealMetrics(metrics)
            val fit = minOf(1.0, 1920.0 / maxOf(metrics.widthPixels, metrics.heightPixels))
            // Some phones' video chips only take sizes that divide by 16.
            return ((metrics.widthPixels * fit).toInt() / 16 * 16) to ((metrics.heightPixels * fit).toInt() / 16 * 16)
        }

        fun begin() {
            capturer.initialize(helper, context, video.capturerObserver)
            val (width, height) = size()
            capturer.startCapture(width, height, 60)
            if (Build.VERSION.SDK_INT >= 29) capturer.mediaProjection?.let { sound?.start(it) }

            val config = PeerConnection.RTCConfiguration(emptyList()).apply { sdpSemantics = PeerConnection.SdpSemantics.UNIFIED_PLAN }
            val line = factory.createPeerConnection(config, watcher) ?: error("No connection")
            pc = line
            val sender = line.addTrack(factory.createVideoTrack("screen", video), listOf("phone"))
            sender.parameters = sender.parameters.apply {
                degradationPreference = RtpParameters.DegradationPreference.MAINTAIN_FRAMERATE
                encodings.forEach { it.maxBitrateBps = 12_000_000; it.maxFramerate = 60 }
            }
            if (sound != null) {
                val plain = MediaConstraints().apply {
                    listOf("googEchoCancellation", "googAutoGainControl", "googNoiseSuppression", "googHighpassFilter")
                        .forEach { mandatory.add(MediaConstraints.KeyValuePair(it, "false")) }
                }
                audio = factory.createAudioSource(plain)
                line.addTrack(factory.createAudioTrack("sound", audio), listOf("phone"))
            }
            line.createOffer(object : Watch() {
                override fun onCreateSuccess(offer: SessionDescription) {
                    line.setLocalDescription(Watch(), offer)
                    tell?.invoke("show-offer", JSONObject().put("sdp", offer.description).toString())
                }
            }, MediaConstraints())
        }

        fun answer(sdp: String) {
            pc?.setRemoteDescription(object : Watch() {
                override fun onSetSuccess() { post { answered = true; early.forEach { pc?.addIceCandidate(it) }; early.clear() } }
            }, SessionDescription(SessionDescription.Type.ANSWER, sdp))
        }

        fun ice(json: JSONObject) {
            val candidate = IceCandidate(json.optString("sdpMid"), json.optInt("sdpMLineIndex"), json.getString("candidate"))
            if (answered) pc?.addIceCandidate(candidate) else early.add(candidate)
        }

        fun turned() { val (width, height) = size(); capturer.changeCaptureFormat(width, height, 60) }

        fun close() {
            sound?.stop()
            try { capturer.stopCapture() } catch (error: Exception) { /* already stopped */ }
            pc?.dispose(); pc = null
            capturer.dispose()
            video.dispose(); audio?.dispose()
            helper.dispose(); factory.dispose(); module.release(); egl.release()
        }

        private val watcher = object : PeerConnection.Observer {
            override fun onIceCandidate(c: IceCandidate) {
                tell?.invoke("show-ice", JSONObject().put("candidate", c.sdp).put("sdpMid", c.sdpMid).put("sdpMLineIndex", c.sdpMLineIndex).toString())
            }
            override fun onConnectionChange(state: PeerConnection.PeerConnectionState) {
                if (state == PeerConnection.PeerConnectionState.FAILED) ScreenShare.stop()
            }
            override fun onSignalingChange(state: PeerConnection.SignalingState?) {}
            override fun onIceConnectionChange(state: PeerConnection.IceConnectionState?) {}
            override fun onIceConnectionReceivingChange(receiving: Boolean) {}
            override fun onIceGatheringChange(state: PeerConnection.IceGatheringState?) {}
            override fun onIceCandidatesRemoved(candidates: Array<out IceCandidate>?) {}
            override fun onSelectedCandidatePairChanged(event: CandidatePairChangeEvent?) {}
            override fun onAddStream(stream: MediaStream?) {}
            override fun onRemoveStream(stream: MediaStream?) {}
            override fun onDataChannel(channel: DataChannel?) {}
            override fun onRenegotiationNeeded() {}
            override fun onAddTrack(receiver: RtpReceiver?, streams: Array<out MediaStream>?) {}
        }
    }

    private open class Watch : SdpObserver {
        override fun onCreateSuccess(description: SessionDescription) {}
        override fun onSetSuccess() {}
        override fun onCreateFailure(error: String?) = failed(IllegalStateException(error))
        override fun onSetFailure(error: String?) = failed(IllegalStateException(error))
    }

    /** What this phone is playing. Apps can opt out, and calls are never included. */
    private class PhoneSound {
        @Volatile private var record: AudioRecord? = null
        private var bytes = ByteArray(0)

        @SuppressLint("MissingPermission", "NewApi")
        fun start(projection: MediaProjection) {
            try {
                val sources = AudioPlaybackCaptureConfiguration.Builder(projection)
                    .addMatchingUsage(AudioAttributes.USAGE_MEDIA).addMatchingUsage(AudioAttributes.USAGE_GAME).addMatchingUsage(AudioAttributes.USAGE_UNKNOWN).build()
                val format = AudioFormat.Builder().setEncoding(AudioFormat.ENCODING_PCM_16BIT).setSampleRate(48000).setChannelMask(AudioFormat.CHANNEL_IN_STEREO).build()
                record = AudioRecord.Builder().setAudioFormat(format).setBufferSizeInBytes(48000 * 4 / 10).setAudioPlaybackCaptureConfig(sources).build().apply { startRecording() }
            } catch (error: Exception) { Log.w("Homecast", "No sound", error) }
        }

        fun fill(buffer: ByteBuffer, size: Int) {
            if (bytes.size < size) bytes = ByteArray(size)
            val got = record?.read(bytes, 0, size, AudioRecord.READ_NON_BLOCKING)?.coerceAtLeast(0) ?: 0
            bytes.fill(0, got, bytes.size)
            buffer.duplicate().apply { clear() }.put(bytes, 0, minOf(size, buffer.capacity()))
        }

        fun stop() { val old = record; record = null; try { old?.stop(); old?.release() } catch (error: Exception) { /* gone */ } }
    }
}
