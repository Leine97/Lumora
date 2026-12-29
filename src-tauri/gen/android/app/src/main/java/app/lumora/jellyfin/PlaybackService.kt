package app.lumora.jellyfin

import android.app.PendingIntent
import android.content.Intent
import android.net.Uri
import android.os.Handler
import android.os.Looper
import android.webkit.WebView
import androidx.media3.common.*
import androidx.media3.exoplayer.ExoPlayer
import androidx.media3.session.MediaSession
import androidx.media3.session.MediaSessionService
import java.lang.ref.WeakReference
import org.json.JSONObject

@androidx.media3.common.util.UnstableApi
class PlaybackService: MediaSessionService() {
    companion object {
        var view = WeakReference<WebView>(null)
        var instance: PlaybackService? = null
    }
    private lateinit var player:ExoPlayer
    private lateinit var session:MediaSession
    private var generation=0
    private val handler=Handler(Looper.getMainLooper())
    private fun transport(): Player = object : ForwardingPlayer(player) {
        override fun seekToPrevious() = notifyWeb("previous")
        override fun seekToNext() = notifyWeb("next")
        override fun seekToPreviousMediaItem() = seekToPrevious()
        override fun seekToNextMediaItem() = seekToNext()
        override fun getAvailableCommands(): Player.Commands {
            val commands = super.getAvailableCommands()
            if (!commands.contains(Player.COMMAND_SEEK_IN_CURRENT_MEDIA_ITEM)) return commands
            return commands.buildUpon()
                .add(Player.COMMAND_SEEK_TO_PREVIOUS)
                .add(Player.COMMAND_SEEK_TO_NEXT)
                .build()
        }
        override fun isCommandAvailable(command: Int) = availableCommands.contains(command)
    }

    private val tick=object:Runnable{
        override fun run(){
            if(player.isPlaying){
                notifyWeb("time")
            }
            handler.postDelayed(this,500)
        }
    }

    private fun notifyWeb(event:String, network:Boolean=false){
        val detail=JSONObject().put("event",event).put("generation",generation).put("network",network)
            .put("duration",player.duration.coerceAtLeast(0)/1000.0)
            .put("time",player.currentPosition.coerceAtLeast(0)/1000.0)
        view.get()?.evaluateJavascript("window.dispatchEvent(new CustomEvent('lumora-audio',{detail:"+detail+"}))",null)
    }

    override fun onCreate(){
        super.onCreate()
        instance=this
        player=ExoPlayer.Builder(this)
            .setAudioAttributes(AudioAttributes.Builder().setUsage(C.USAGE_MEDIA).setContentType(C.AUDIO_CONTENT_TYPE_MUSIC).build(),true)
            .setHandleAudioBecomingNoisy(true)
            .setWakeMode(C.WAKE_MODE_LOCAL)
            .build()
        player.addListener(object:Player.Listener{
            override fun onIsPlayingChanged(isPlaying:Boolean){
                if(isPlaying)notifyWeb("playing")
                else if(player.playbackState!=Player.STATE_ENDED)notifyWeb("pause")
            }
            override fun onPlaybackStateChanged(state:Int){
                if(state==Player.STATE_ENDED)notifyWeb("ended")
            }
            override fun onPlayerError(error:PlaybackException){
                notifyWeb("error", error.errorCode in 2000..2999)
            }
            override fun onPositionDiscontinuity(old:Player.PositionInfo,new:Player.PositionInfo,reason:Int){
                if(reason==Player.DISCONTINUITY_REASON_SEEK)notifyWeb("seek")
            }
        })
        val launch=PendingIntent.getActivity(this,0,Intent(this,MainActivity::class.java),PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT)
        session=MediaSession.Builder(this,transport()).setSessionActivity(launch).build()
        // The Rust bridge starts playback directly, before any MediaController
        // binds. Register now so Media3 publishes the foreground notification.
        addSession(session)
        handler.post(tick)
    }
    override fun onGetSession(controllerInfo:MediaSession.ControllerInfo)=session
    override fun onStartCommand(intent:Intent?,flags:Int,startId:Int):Int{
        val value=intent?.getStringExtra("request")
        if(value!=null){ handle(value); return START_NOT_STICKY }
        return super.onStartCommand(intent,flags,startId)
    }
    fun handle(data:String){
        val cmd=JSONObject(data)
        val action=cmd.getString("action")
        val key=cmd.getInt("generation")
        if(action!="load" && action!="play" && key!=generation)return
        when(action){
            "load", "play"->{
                if(action=="play" && key==generation && player.currentMediaItem!=null &&
                    player.playbackState in listOf(Player.STATE_READY,Player.STATE_BUFFERING)){
                    if(player.isPlaying)notifyWeb("playing") else player.play()
                    return
                }
                val url=cmd.getString("url")
                require(url.startsWith("http://127.0.0.1:"))
                player.stop()
                generation=key
                val meta=MediaMetadata.Builder().setTitle(cmd.getString("title")).setArtist(cmd.getString("author"))
                val art=cmd.optString("cover")
                if(art.startsWith("http://127.0.0.1:"))meta.setArtworkUri(Uri.parse(art))
                val item=MediaItem.Builder().setUri(Uri.parse(url)).setMediaMetadata(meta.build()).build()
                player.setMediaItem(item,(cmd.getDouble("time")*1000).toLong())
                player.setPlaybackSpeed(cmd.getDouble("speed").toFloat())
                player.volume=cmd.getDouble("volume").toFloat()
                player.playWhenReady=cmd.getBoolean("play")
                player.prepare()
            }
            "pause"->player.pause()
            "seek"->player.seekTo((cmd.getDouble("time")*1000).toLong())
            "settings"->{
                player.volume=cmd.getDouble("volume").toFloat()
                player.setPlaybackSpeed(cmd.getDouble("speed").toFloat())
            }
            "stop"->{player.stop();player.clearMediaItems()}
        }
    }
    override fun onTaskRemoved(rootIntent:Intent?){
        player.pause()
        stopSelf()
    }
    override fun onDestroy(){
        handler.removeCallbacksAndMessages(null)
        instance=null
        session.release()
        player.release()
        super.onDestroy()
    }
}
