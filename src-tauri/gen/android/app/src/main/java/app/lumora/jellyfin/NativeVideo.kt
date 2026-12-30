package app.lumora.jellyfin

import android.graphics.*
import android.media.AudioManager
import android.media.audiofx.AudioEffect
import android.media.audiofx.DynamicsProcessing
import android.media.audiofx.LoudnessEnhancer
import android.os.Build
import android.net.Uri
import android.view.View
import android.view.ViewGroup
import android.view.TextureView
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
    private var dynamics: AudioEffect? = null
    private var core: LibVLC? = null
    private var player: MediaPlayer? = null
    private var id = ""
    private var terminal = 0
    private var output = false
    private var requestedAudio = -1
    private var audioAttempts = 0
    private var autoCrop = false
    private var nextSample = 0L
    private var previousZoom = 0f

    private fun texture(view: View): TextureView? {
        if (view is TextureView) return view
        if (view is ViewGroup) for (i in 0 until view.childCount) {
            texture(view.getChildAt(i))?.let { return it }
        }
        return null
    }

    private fun sampleBars() {
        val surface = layout ?: return
        val now = android.os.SystemClock.elapsedRealtime()
        if (!autoCrop || !output || now < nextSample) return
        nextSample = now + 1200
        val image = runCatching { texture(surface)?.getBitmap(96,54) }.getOrNull() ?: return
        val pixels = IntArray(96*54)
        image.getPixels(pixels,0,96,0,0,96,54)
        image.recycle()
        fun lit(x:Int, y:Int):Boolean {
            val p = pixels[y*96+x]
            return Color.red(p)+Color.green(p)+Color.blue(p)>54
        }
        if ((13..40).sumOf { y -> (24..71).count { x -> lit(x,y) } } < 180) return
        fun margin(vertical:Boolean):Float {
            val depth = if (vertical) 54 else 96
            val length = if (vertical) 96 else 54
            fun edge(reverse:Boolean):Int {
                for (i in 0 until depth/4) {
                    val p = if (reverse) depth-1-i else i
                    if ((0 until length).count { if(vertical) lit(it,p) else lit(p,it) } > length*.04) return i
                }
                return 0
            }
            val a=edge(true)
            val b=edge(false)
            return if (kotlin.math.abs(a-b)<=1 && minOf(a,b)>=2) minOf(a,b).toFloat()/depth else 0f
        }
        val zoom=1f/(1f-2f*maxOf(margin(true),margin(false)))
        if (zoom==previousZoom) {
            surface.scaleX=zoom
            surface.scaleY=zoom
        }
        previousZoom=zoom
    }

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
        dynamics?.release()
        dynamics = null
        autoCrop = false
        previousZoom = 0f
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

    // Only attach to this player's AudioTrack, never the global audio mix.
    private fun nightEffect(session: Int): AudioEffect {
        if (Build.VERSION.SDK_INT >= 28) {
            var effect: DynamicsProcessing? = null
            try {
                val config = DynamicsProcessing.Config.Builder(
                    DynamicsProcessing.VARIANT_FAVOR_TIME_RESOLUTION, 2,
                    false, 0, true, 1, false, 0, true
                ).build()
                effect = DynamicsProcessing(0, session, config)
                effect.setMbcBandAllChannelsTo(0, DynamicsProcessing.MbcBand(
                    true, 20000f, 5f, 280f, 5f, -24f, 6f, -90f, 1f, 0f, 5f
                ))
                check(effect.setEnabled(true) == AudioEffect.SUCCESS)
                return effect
            } catch (_: RuntimeException) {
                effect?.release()
            }
        }
        // Older phones and TVs may only offer a loudness limiter.
        val limiter = LoudnessEnhancer(session)
        try {
            limiter.setTargetGain(600)
            check(limiter.setEnabled(true) == AudioEffect.SUCCESS)
            return limiter
        } catch (e: RuntimeException) {
            limiter.release()
            throw e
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
        val options = arrayListOf(
            "--no-video-title-show", "--no-spu", "--no-sub-autodetect-file",
            "--text-renderer=none"
        )
        val dialogue = args.optBoolean("dialogue")
        val night = args.optBoolean("night")
        val session = if (night) host.getSystemService(AudioManager::class.java)!!.generateAudioSessionId() else 0
        if (night) {
            check(session > 0)
            options.add("--aout=android_audiotrack")
            options.add("--audiotrack-session-id=$session")
        }
        val engine = LibVLC(host, options)
        core = engine
        val p = MediaPlayer(engine)
        player = p
        if (dialogue) {
            val eq = MediaPlayer.Equalizer.create()
            check(eq.setPreAmp(6f))
            floatArrayOf(-7f, -6f, -4f, 0f, 3f, 6f, 5f, 2f, 0f, 0f).forEachIndexed { index, gain ->
                check(eq.setAmp(index, gain))
            }
            check(p.setEqualizer(eq))
        }
        if (night) dynamics = nightEffect(session)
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
                val delay = args.optInt("audioDelay").coerceIn(-1000,1000)*1000L
                if (p.audioDelay != delay) p.setAudioDelay(delay)
                val framing = args.optInt("framing")
                val scale = if (framing < 0) MediaPlayer.ScaleType.SURFACE_FIT_SCREEN else MediaPlayer.ScaleType.SURFACE_BEST_FIT
                if (p.videoScale != scale) p.videoScale = scale
                val zoom = if (framing > 0) framing.coerceIn(100,200)/100f else 1f
                if (framing != -2 || !autoCrop) {
                    layout?.scaleX = zoom
                    layout?.scaleY = zoom
                    previousZoom = 0f
                }
                autoCrop = framing == -2
                picture(args.getJSONObject("picture"))
            }
        }
        if (action == "status") sampleBars()
        val ready = output && p.getVLCVout().areViewsAttached() && audioReady(p)
        return JSObject().apply {
            put("state", if (terminal != 0) terminal else p.playerState)
            put("time", p.time.coerceAtLeast(0)/1000.0)
            put("duration", p.length.coerceAtLeast(0)/1000.0)
            put("video", ready)
        }
    }
}
