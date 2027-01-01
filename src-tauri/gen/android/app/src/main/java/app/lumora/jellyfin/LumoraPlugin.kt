package app.lumora.jellyfin

import android.app.Activity
import android.app.AlertDialog
import android.content.Intent
import android.net.Uri
import android.provider.Settings
import androidx.activity.result.ActivityResult
import androidx.core.content.FileProvider
import app.tauri.annotation.ActivityCallback
import java.io.File
import android.security.keystore.KeyGenParameterSpec
import android.security.keystore.KeyProperties
import android.util.Base64
import android.webkit.WebView
import android.view.inputmethod.InputMethodManager
import android.view.inputmethod.EditorInfo
import android.widget.EditText
import android.widget.FrameLayout
import android.view.WindowManager
import android.view.View
import android.view.KeyEvent
import android.text.InputType
import app.tauri.annotation.Command
import app.tauri.annotation.TauriPlugin
import app.tauri.plugin.Invoke
import app.tauri.plugin.JSObject
import app.tauri.plugin.Plugin
import java.lang.ref.WeakReference
import java.security.KeyStore
import javax.crypto.Cipher
import javax.crypto.KeyGenerator
import javax.crypto.SecretKey
import javax.crypto.spec.GCMParameterSpec

@TauriPlugin
class LumoraPlugin(private val host:Activity): Plugin(host) {
    override fun load(webView: WebView) {
        PlaybackService.view = WeakReference(webView)
    }

    @Command fun castDiscovery(invoke: Invoke) {
        host.runOnUiThread {
            (host as MainActivity).prepareDiscovery { allowed ->
                if (allowed) {
                    runCatching {
                        val wifi = host.applicationContext.getSystemService(android.net.wifi.WifiManager::class.java)
                        val lock = requireNotNull(wifi).createMulticastLock("Lumora Cast")
                        lock.acquire()
                        android.os.Handler(host.mainLooper).postDelayed({
                            if (lock.isHeld) lock.release()
                        }, 5000)
                    }
                }
                invoke.resolve(JSObject().apply { put("allowed", allowed) })
            }
        }
    }

    @Command fun video(invoke: Invoke) {
        val args = invoke.getArgs()
        host.runOnUiThread {
            try {
                invoke.resolve((host as MainActivity).video.command(args))
            } catch (_: Exception) {
                invoke.reject("Video unavailable")
            }
        }
    }

    @Command fun distribution(invoke: Invoke) {
        invoke.resolve(JSObject().apply { put("tv", BuildConfig.TELEVISION) })
    }

    private fun sessionKey(): SecretKey {
        val alias = "lumora.credentials"
        val store = KeyStore.getInstance("AndroidKeyStore").apply { load(null) }
        (store.getKey(alias,null) as? SecretKey)?.let { return it }
        return KeyGenerator.getInstance("AES","AndroidKeyStore").apply {
            init(KeyGenParameterSpec.Builder(alias,KeyProperties.PURPOSE_ENCRYPT or KeyProperties.PURPOSE_DECRYPT)
                .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
                .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE).build())
        }.generateKey()
    }
    private fun protect(req:Invoke, encrypt:Boolean) {
        try {
            val value=req.getArgs().getString("value")
            val cipher=Cipher.getInstance("AES/GCM/NoPadding")
            val result=if(encrypt){
                cipher.init(Cipher.ENCRYPT_MODE, sessionKey())
                Base64.encodeToString(cipher.iv + cipher.doFinal(value.toByteArray()),Base64.NO_WRAP)
            } else {
                val data=Base64.decode(value,Base64.NO_WRAP)
                cipher.init(Cipher.DECRYPT_MODE,sessionKey(),GCMParameterSpec(128,data,0,12))
                String(cipher.doFinal(data,12,data.size-12),Charsets.UTF_8)
            }
            req.resolve(JSObject().apply { put("value",result) })
        }catch(e:Exception){req.reject("Cannot access saved session. Please sign in again.")}
    }
    @Command fun seal(invoke:Invoke) = protect(invoke,true)
    @Command fun unseal(invoke:Invoke) = protect(invoke,false)

    @Command fun installUpdate(invoke: Invoke) {
        host.runOnUiThread {
            try {
                if (host.packageManager.canRequestPackageInstalls()) {
                    promptInstall(invoke)
                } else {
                    val permission = Intent(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES,
                        Uri.parse("package:" + host.packageName))
                    startActivityForResult(invoke, permission, "installPermissionResult")
                }
            } catch (_: Exception) { invoke.reject("Installer unavailable") }
        }
    }

    @ActivityCallback
    private fun installPermissionResult(invoke: Invoke, @Suppress("UNUSED_PARAMETER") result: ActivityResult) {
        if (!host.packageManager.canRequestPackageInstalls()) {
            invoke.reject("Install permission required")
            return
        }
        try { promptInstall(invoke) }
        catch (_: Exception) { invoke.reject("Installer unavailable") }
    }

    private fun promptInstall(invoke: Invoke) {
        val file = File(invoke.getArgs().getString("path")).canonicalFile
        val root = File(host.cacheDir, "updates").canonicalFile
        require(file.parentFile?.parentFile == root && file.extension == "apk" && file.isFile)
        val info = host.packageManager.getPackageArchiveInfo(file.path, 0)
        require(info?.packageName == host.packageName)
        val uri = FileProvider.getUriForFile(host, host.packageName + ".fileprovider", file)
        host.startActivity(Intent(Intent.ACTION_VIEW).apply {
            setDataAndType(uri, "application/vnd.android.package-archive")
            addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
        })
        invoke.resolve()
    }

    @Command fun storageVolume(invoke:Invoke) {
        host.runOnUiThread {
            val volumes=host.getExternalFilesDirs(null).filterNotNull().filter {it.canWrite()}
            if(volumes.isEmpty())invoke.reject("Storage unavailable")
            else AlertDialog.Builder(host).setTitle("Lumora Downloads")
                .setItems(volumes.map {it.absolutePath+" · "+it.usableSpace/1048576+" MB"}.toTypedArray()){_,i->
                    invoke.resolve(JSObject().apply{put("path",volumes[i].absolutePath)})
                }.setOnCancelListener {invoke.resolve()}.show()
        }
    }

    @Command fun browse(invoke: Invoke) {
        val uri = Uri.parse(invoke.getArgs().getString("url"))
        host.runOnUiThread {
            try {
                host.startActivity(Intent(Intent.ACTION_VIEW, uri))
                invoke.resolve()
            } catch (_: Exception) {
                invoke.reject("Could not open GitHub")
            }
        }
    }

    @Command fun showKeyboard(invoke: Invoke) {
        if (!BuildConfig.TELEVISION) {
            invoke.reject("Android TV only")
            return
        }
        val args = invoke.getArgs()
        host.runOnUiThread {
            if (host.isFinishing || host.isDestroyed) {
                invoke.resolve()
                return@runOnUiThread
            }
            // A native editor keeps the input connection when WebView resizes for the IME.
            val secret = args.optBoolean("secret")
            val editor = EditText(host).apply {
                setSingleLine()
                inputType = InputType.TYPE_CLASS_TEXT or if (secret)
                    InputType.TYPE_TEXT_VARIATION_PASSWORD else InputType.TYPE_TEXT_FLAG_NO_SUGGESTIONS
                imeOptions = EditorInfo.IME_ACTION_DONE or EditorInfo.IME_FLAG_NO_EXTRACT_UI or
                    EditorInfo.IME_FLAG_NO_PERSONALIZED_LEARNING
                isSaveEnabled = false
                importantForAutofill = View.IMPORTANT_FOR_AUTOFILL_NO
                setText(args.optString("value"))
                setSelection(length())
            }
            val gap = (20 * host.resources.displayMetrics.density).toInt()
            val dialog = AlertDialog.Builder(host)
                .setTitle(args.optString("label"))
                .setView(FrameLayout(host).apply {
                    setPadding(gap, gap / 2, gap, 0)
                    addView(editor)
                })
                .setPositiveButton(android.R.string.ok, null)
                .setNegativeButton(android.R.string.cancel, null)
                .create()
            if (secret) dialog.window?.addFlags(WindowManager.LayoutParams.FLAG_SECURE)
            var accepted = false
            var direction = 0
            dialog.setOnDismissListener {
                PlaybackService.view.get()?.requestFocus()
                if (accepted) invoke.resolve(JSObject().apply {
                    put("value", editor.text.toString())
                    put("direction", direction)
                }) else invoke.resolve()
            }
            dialog.setOnShowListener {
                val ok = dialog.getButton(AlertDialog.BUTTON_POSITIVE)
                ok.setOnClickListener {
                    accepted = true
                    host.getSystemService(InputMethodManager::class.java)
                        .hideSoftInputFromWindow(editor.windowToken, 0)
                    dialog.dismiss()
                }
                editor.setOnEditorActionListener { _, action, event ->
                    // Physical Enter can report IME_NULL instead of DONE.
                    when {
                        action == EditorInfo.IME_ACTION_NEXT -> {
                            direction = 1
                            ok.performClick()
                        }
                        action == EditorInfo.IME_ACTION_DONE ||
                            event?.keyCode == KeyEvent.KEYCODE_ENTER -> ok.performClick()
                        else -> false
                    }
                }
                // The IME consumes its own D-pad input first. Once dismissed,
                // let the next vertical press leave the editor in one step.
                if (args.optBoolean("login")) editor.setOnKeyListener { _, code, event ->
                    if (code != KeyEvent.KEYCODE_DPAD_DOWN && code != KeyEvent.KEYCODE_DPAD_UP)
                        return@setOnKeyListener false
                    if (event.action == KeyEvent.ACTION_DOWN && event.repeatCount == 0) {
                        direction = if (code == KeyEvent.KEYCODE_DPAD_DOWN) 1 else -1
                        ok.performClick()
                    }
                    true
                }
                editor.requestFocus()
                editor.post { host.getSystemService(InputMethodManager::class.java).showSoftInput(editor, 0) }
            }
            dialog.window?.setSoftInputMode(WindowManager.LayoutParams.SOFT_INPUT_STATE_ALWAYS_VISIBLE)
            dialog.show()
        }
    }

    @Command fun screen(invoke:Invoke) {
        val full=invoke.getArgs().getBoolean("full")
        val awake=invoke.getArgs().getBoolean("awake")
        host.runOnUiThread {
            val window=host.window
            (host as MainActivity).setVideoFullscreen(full)
            val flag=android.view.WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON
            if(awake) window.addFlags(flag) else window.clearFlags(flag)
            invoke.resolve()
        }
    }

    @Command fun audio(invoke:Invoke) {
        val request=invoke.getRawArgs()
        host.runOnUiThread {
            try {
                val player=PlaybackService.instance
                if(player!=null)player.handle(request)
                else if(invoke.getArgs().getString("action") in listOf("load", "play")){
                    checkNotNull(host.startService(Intent(host,PlaybackService::class.java).putExtra("request",request)))
                }
                invoke.resolve()
            }catch(e:Exception){invoke.reject("Android playback is unavailable.")}
        }
    }
}
