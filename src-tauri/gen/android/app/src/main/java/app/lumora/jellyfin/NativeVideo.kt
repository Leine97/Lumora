package app.lumora.jellyfin

import android.graphics.*
import android.net.Uri
import android.view.View
import android.view.ViewGroup
import android.webkit.WebView
import app.tauri.plugin.JSObject
import org.json.JSONObject
import org.videolan.libvlc.LibVLC
import org.videolan.libvlc.Media
import org.videolan.libvlc.MediaPlayer
import org.videolan.libvlc.util.VLCVideoLayout

// View changes and commands run on the activity thread. The WebView keeps
// focus and draws all controls, captions and TV navigation above the texture.
class NativeVideo(private val host: MainActivity) {
    private var web: WebView? = null
    private var layout: VLCVideoLayout? = null
    private var core: LibVLC? = null
    private var player: MediaPlayer? = null
    private var id = ""
    private var terminal = 0
    private var output = false
    private var requestedAudio = -1
    private var audioAttempts = 0

    // Jellyfin stream indices and VLC elementary stream IDs are unrelated.
    // Wait for VLC to enumerate tracks and confirm the choice before reporting playback.
    private fun audioReady(p: MediaPlayer): Boolean {
        if (requestedAudio < 0) return true
        val tracks = p.audioTracks?.filter { it.id >= 0 }.orEmpty()
        val target = tracks.getOrNull(requestedAudio)
        if (target != null && p.audioTrack == target.id) {
            requestedAudio = -1
            return true
        }
        if (target != null && audioAttempts % 4 == 0) p.setAudioTrack(target.id)
        if (++audioAttempts >= 15) terminal = 7
        return false
    }

    fun close() {
        val old = player
        player = null
        old?.setEventListener(null)
        old?.detachViews()
        layout?.let { (it.parent as? ViewGroup)?.removeView(it) }
        layout = null
        web?.setBackgroundColor(0xff101113.toInt())
        web = null
        val engine = core
        core = null
        if (engine != null) kotlin.concurrent.thread {
            old?.stop()
            old?.release()
            engine.release()
        }
    }

    private fun open(args: JSONObject) {
        close()
        id = args.getString("id")
        terminal = 0
        output = false
        requestedAudio = args.optInt("track", -1)
        audioAttempts = 0
        val view = checkNotNull(PlaybackService.view.get())
        val parent = view.parent as ViewGroup
        val surface = VLCVideoLayout(host).apply {
            descendantFocusability = ViewGroup.FOCUS_BLOCK_DESCENDANTS
            setBackgroundColor(Color.BLACK)
        }
        layout = surface
        web = view
        parent.addView(surface, parent.indexOfChild(view), ViewGroup.LayoutParams(-1,-1))
        view.setBackgroundColor(Color.TRANSPARENT)
        // Lumora draws captions in the WebView. Loading VLC's text renderer
        // would build a system font cache before the first video frame.
        val engine = LibVLC(host, arrayListOf(
            "--no-video-title-show", "--no-spu", "--no-sub-autodetect-file",
            "--text-renderer=none"
        ))
        core = engine
        val p = MediaPlayer(engine)
        player = p
        p.attachViews(surface, null, false, true)
        p.setEventListener { event ->
            if (player === p) when (event.type) {
                MediaPlayer.Event.Vout -> output = event.voutCount > 0
                MediaPlayer.Event.EndReached -> terminal = 6
                MediaPlayer.Event.EncounteredError -> terminal = 7
            }
        }
        val media = Media(engine, Uri.parse(args.getString("url")))
        try {
            media.setHWDecoderEnabled(!args.optBoolean("software"),false)
            media.addOption(":start-time=" + args.getDouble("seconds"))
            if (args.optInt("track",-1) >= 0) media.addOption(":audio-track=" + args.getInt("track"))
            p.media = media
        } finally { media.release() }
        p.play()
        if (args.optBoolean("paused")) p.setVolume(0)
    }

    private fun picture(settings: JSONObject) {
        val b = settings.getDouble("Brightness").toFloat()/100
        val c = settings.getDouble("Contrast").toFloat()/100
        val w = settings.getDouble("Warmth").toFloat()/250
        val gamma = settings.getDouble("Gamma")/100
        // Match the gamma curve at mid-gray with a linear color matrix.
        val offset = (128*(1-c) + 255*b*c*(Math.pow(.5,1/gamma)-.5)).toFloat()
        val matrix = ColorMatrix().apply {
            setScale(b*c*(1+w), b*c, b*c*(1-w), 1f)
            array[4] = offset
            array[9] = offset
            array[14] = offset
            postConcat(ColorMatrix().apply { setSaturation(settings.getDouble("Saturation").toFloat()/100) })
        }
        layout?.setLayerType(View.LAYER_TYPE_HARDWARE, Paint().apply {
            colorFilter = ColorMatrixColorFilter(matrix)
        })
    }

    fun command(args: JSONObject): JSObject {
        val action = args.getString("action")
        if (action == "focus") return JSObject().apply { put("focused",host.hasWindowFocus()) }
        if (action == "open") {
            try { open(args) } catch (e: Exception) { close(); throw e }
        }
        val p = checkNotNull(player)
        check(id == args.getString("id"))
        when (action) {
            "stop" -> { close(); return JSObject() }
            "seek" -> p.setTime((args.getDouble("seconds")*1000).toLong())
            "pause" -> p.pause()
            "play" -> p.play()
            "settings","open" -> {
                p.setVolume(args.getInt("volume"))
                p.rate = args.getDouble("rate").toFloat()
                picture(args.getJSONObject("picture"))
            }
        }
        val ready = output && p.getVLCVout().areViewsAttached() && audioReady(p)
        return JSObject().apply {
            put("state", if (terminal != 0) terminal else p.playerState)
            put("time", p.time.coerceAtLeast(0)/1000.0)
            put("duration", p.length.coerceAtLeast(0)/1000.0)
            put("video", ready)
        }
    }
}
