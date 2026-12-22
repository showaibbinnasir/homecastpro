package app.homecast.phone

import android.content.Context
import android.net.wifi.WifiManager
import java.net.DatagramPacket
import java.net.DatagramSocket
import java.net.InetSocketAddress
import java.net.NetworkInterface
import java.util.concurrent.Executors

/** Finds PCs: asks the whole network, and listens for answers and for PCs announcing themselves. */
class Discovery(context: Context, private val heard: (String, String) -> Unit) {
    private val port = 47801
    private val lock = context.applicationContext.getSystemService(WifiManager::class.java)
        ?.createMulticastLock("homecast")?.apply { setReferenceCounted(false) }
    private val sender = Executors.newSingleThreadExecutor()
    @Volatile private var socket: DatagramSocket? = null

    fun start() {
        if (socket != null) return
        try { lock?.acquire() } catch (error: Exception) { /* some phones refuse; answers still arrive */ }
        val open = try {
            DatagramSocket(null).apply { reuseAddress = true; broadcast = true; bind(InetSocketAddress(port)) }
        } catch (error: Exception) {
            try { DatagramSocket().apply { broadcast = true } } catch (error: Exception) { return }
        }
        socket = open
        Thread {
            val buffer = ByteArray(1500)
            while (!open.isClosed) {
                try {
                    val packet = DatagramPacket(buffer, buffer.size)
                    open.receive(packet)
                    if (packet.length <= 1000) heard(String(packet.data, 0, packet.length), packet.address.hostAddress ?: continue)
                } catch (error: Exception) { if (!open.isClosed) Thread.sleep(200) }
            }
        }.start()
    }

    fun stop() {
        socket?.close()
        socket = null
        try { if (lock?.isHeld == true) lock.release() } catch (error: Exception) { /* already released */ }
    }

    fun ask(message: String) {
        sender.execute {
            val open = socket ?: return@execute
            val bytes = message.toByteArray()
            try {
                NetworkInterface.getNetworkInterfaces().toList().filter { it.isUp && !it.isLoopback }
                    .flatMap { it.interfaceAddresses }.mapNotNull { it.broadcast }.distinct()
                    .forEach { address -> try { open.send(DatagramPacket(bytes, bytes.size, address, port)) } catch (error: Exception) { /* e.g. mobile data */ } }
            } catch (error: Exception) { /* no network */ }
        }
    }
}
