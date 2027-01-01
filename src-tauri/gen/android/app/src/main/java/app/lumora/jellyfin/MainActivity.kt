package app.lumora.jellyfin

import android.os.Bundle
import android.view.InputDevice
import android.view.KeyEvent
import android.content.pm.ActivityInfo
import androidx.core.view.WindowCompat
import androidx.core.view.WindowInsetsControllerCompat
import android.webkit.WebView
import androidx.activity.OnBackPressedCallback
import androidx.activity.enableEdgeToEdge
import androidx.core.view.ViewCompat
import androidx.core.view.WindowInsetsCompat
import java.lang.ref.WeakReference

class MainActivity : TauriActivity() {
    val video = NativeVideo(this)
    private var scanResult: ((Boolean) -> Unit)? = null
    private val networkRequest = registerForActivityResult(
        androidx.activity.result.contract.ActivityResultContracts.RequestPermission()
    ) { granted ->
        scanResult?.invoke(granted)
        scanResult = null
    }

    fun prepareDiscovery(result: (Boolean) -> Unit) {
        val permission = "android.permission.ACCESS_LOCAL_NETWORK"
        if (android.os.Build.VERSION.SDK_INT < 37 ||
            checkSelfPermission(permission) == android.content.pm.PackageManager.PERMISSION_GRANTED) {
            result(true)
        } else if (scanResult == null) {
            scanResult = result
            networkRequest.launch(permission)
        } else result(false)
    }
    override fun onDestroy() {
        video.close()
        super.onDestroy()
    }

    private val television = BuildConfig.TELEVISION

    override fun dispatchKeyEvent(event: KeyEvent): Boolean {
        // WebView can consume DPAD_CENTER on editors before the page receives
        // a keydown. Give remote OK the same path as a physical Enter key.
        if (television && event.keyCode == KeyEvent.KEYCODE_DPAD_CENTER) {
            return super.dispatchKeyEvent(KeyEvent(
                event.downTime, event.eventTime, event.action, KeyEvent.KEYCODE_ENTER,
                event.repeatCount, event.metaState, event.deviceId, event.scanCode,
                event.flags, InputDevice.SOURCE_KEYBOARD
            ))
        }
        if (television && event.keyCode == KeyEvent.KEYCODE_MENU) {
            if (event.action == KeyEvent.ACTION_DOWN && event.repeatCount == 0)
                PlaybackService.view.get()?.evaluateJavascript(
                    "window.dispatchEvent(new KeyboardEvent('keydown',{key:'ContextMenu'}))", null)
            return true
        }
        if (television && immersive) {
            val command = when (event.keyCode) {
                KeyEvent.KEYCODE_MEDIA_PLAY_PAUSE -> "MediaPlayPause"
                KeyEvent.KEYCODE_MEDIA_PLAY -> "MediaPlay"
                KeyEvent.KEYCODE_MEDIA_PAUSE -> "MediaPause"
                KeyEvent.KEYCODE_MEDIA_FAST_FORWARD -> "MediaFastForward"
                KeyEvent.KEYCODE_MEDIA_REWIND -> "MediaRewind"
                else -> null
            }
            if (command != null) {
                if (event.action == KeyEvent.ACTION_DOWN && event.repeatCount == 0)
                    PlaybackService.view.get()?.evaluateJavascript(
                        "window.dispatchEvent(new KeyboardEvent('keydown',{key:'$command'}))", null)
                return true
            }
        }
        return super.dispatchKeyEvent(event)
    }

    private var immersive = false
    private var priorOrientation = ActivityInfo.SCREEN_ORIENTATION_UNSPECIFIED

    fun setVideoFullscreen(full: Boolean) {
        if (full == immersive) return
        immersive = full
        if (full) priorOrientation = requestedOrientation
        requestedOrientation = if (full) ActivityInfo.SCREEN_ORIENTATION_SENSOR_LANDSCAPE else priorOrientation
        applyBars()
    }

    private fun applyBars() {
        val bars = WindowInsetsCompat.Type.systemBars()
        val controller = WindowCompat.getInsetsController(window, window.decorView)
        controller.systemBarsBehavior = WindowInsetsControllerCompat.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE
        if (immersive) controller.hide(bars) else controller.show(bars)
        ViewCompat.requestApplyInsets(findViewById(android.R.id.content))
    }

    override fun onWindowFocusChanged(hasFocus: Boolean) {
        super.onWindowFocusChanged(hasFocus)
        if (hasFocus && immersive) applyBars()
    }

    override fun onCreate(savedInstanceState: Bundle?) {
        enableEdgeToEdge()
        super.onCreate(savedInstanceState)
        onBackPressedDispatcher.addCallback(this,object: OnBackPressedCallback(true){
            override fun handleOnBackPressed(){
                val web=PlaybackService.view.get()
                if(web==null) moveTaskToBack(true)
                else web.evaluateJavascript("window.lumoraBack?.() === true"){
                    if(it!="true") moveTaskToBack(true)
                }
            }
        })
    }

    override fun onWebViewCreate(webView: WebView) {
        super.onWebViewCreate(webView)
        PlaybackService.view=WeakReference(webView)
        webView.setBackgroundColor(0xff101113.toInt())
        webView.settings.mediaPlaybackRequiresUserGesture=false
        webView.settings.allowFileAccess=false
        webView.settings.allowContentAccess=false
        webView.settings.userAgentString += if (television) " LumoraAndroid LumoraTV" else " LumoraAndroid"
        if (television) webView.requestFocus()
        val root=findViewById<android.view.View>(android.R.id.content)
        ViewCompat.setOnApplyWindowInsetsListener(root){v,win->
            val insets = win.getInsets(if (immersive) WindowInsetsCompat.Type.ime()
                else WindowInsetsCompat.Type.systemBars() or WindowInsetsCompat.Type.displayCutout() or WindowInsetsCompat.Type.ime())
            v.setPadding(insets.left,insets.top,insets.right,insets.bottom)
            WindowInsetsCompat.CONSUMED
        }
        ViewCompat.requestApplyInsets(root)
    }
}
