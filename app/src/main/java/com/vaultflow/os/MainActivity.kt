package com.vaultflow.os

import android.Manifest
import android.annotation.SuppressLint
import android.app.Activity
import android.content.BroadcastReceiver
import android.content.ContentValues
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.content.pm.PackageManager
import android.graphics.Color
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.os.Environment
import android.os.VibrationEffect
import android.os.Vibrator
import android.os.VibratorManager
import android.provider.MediaStore
import android.provider.Settings
import android.speech.RecognitionListener
import android.speech.RecognizerIntent
import android.speech.SpeechRecognizer
import android.view.ViewGroup
import android.webkit.JavascriptInterface
import android.webkit.ValueCallback
import android.webkit.WebChromeClient
import android.webkit.WebSettings
import android.webkit.WebView
import android.webkit.WebViewClient
import android.widget.FrameLayout
import androidx.activity.OnBackPressedCallback
import androidx.activity.result.contract.ActivityResultContracts
import androidx.core.content.ContextCompat
import androidx.core.view.ViewCompat
import androidx.core.view.WindowCompat
import androidx.core.view.WindowInsetsCompat
import androidx.fragment.app.FragmentActivity
import org.json.JSONObject
import java.io.File
import java.io.FileOutputStream

class MainActivity : FragmentActivity() {

    private lateinit var webView: WebView
    private lateinit var faceAuthManager: FaceAuthManager
    private var speechRecognizer: SpeechRecognizer? = null
    private var isListening = false
    private var filePathCallback: ValueCallback<Array<Uri>>? = null
    private var pageLoaded = false
    private var statusBarHeightDp = 28
    private var navBarHeightDp = 16
    private var pendingCameraAction: String? = null

    private val fileChooserLauncher = registerForActivityResult(
        ActivityResultContracts.StartActivityForResult()
    ) { result ->
        val callback = filePathCallback
        filePathCallback = null
        if (callback == null) return@registerForActivityResult

        if (result.resultCode == Activity.RESULT_OK) {
            val data = result.data
            val uris = when {
                data?.clipData != null -> {
                    val count = data.clipData!!.itemCount
                    Array(count) { i -> data.clipData!!.getItemAt(i).uri }
                }
                data?.data != null -> arrayOf(data.data!!)
                else -> null
            }
            callback.onReceiveValue(uris)
        } else {
            callback.onReceiveValue(null)
        }
    }

    private val micPermissionLauncher = registerForActivityResult(
        ActivityResultContracts.RequestPermission()
    ) { granted ->
        if (granted) {
            startSpeechInternal()
        } else {
            emitJs("window.onVoiceError && window.onVoiceError('Microphone permission denied');")
        }
    }

    private val cameraPermissionLauncher = registerForActivityResult(
        ActivityResultContracts.RequestPermission()
    ) { granted ->
        val action = pendingCameraAction
        pendingCameraAction = null
        if (granted) {
            when (action) {
                "enroll" -> faceAuthManager.startEnroll()
                "add_look" -> faceAuthManager.startQuickAddLook()
                "verify" -> faceAuthManager.startVerify()
            }
        } else {
            emitJs("window.onFaceState && window.onFaceState('failed', 'Camera permission denied');")
            if (action == "enroll" || action == "add_look") {
                emitJs("window.onFaceEnrollComplete && window.onFaceEnrollComplete(false, 'Camera permission denied');")
            }
        }
    }

    private val autoTxReceiver = object : BroadcastReceiver() {
        override fun onReceive(context: Context?, intent: Intent?) {
            if (intent?.action == TransactionNotificationService.ACTION_AUTO_TX) {
                deliverPendingAutoTransactions()
            }
        }
    }

    @SuppressLint("SetJavaScriptEnabled")
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)

        WindowCompat.setDecorFitsSystemWindows(window, false)
        window.statusBarColor = Color.TRANSPARENT
        window.navigationBarColor = Color.TRANSPARENT
        val insetsCtrl = WindowCompat.getInsetsController(window, window.decorView)
        insetsCtrl.isAppearanceLightStatusBars = false
        insetsCtrl.isAppearanceLightNavigationBars = true

        faceAuthManager = FaceAuthManager(
            context = this,
            lifecycleOwner = this,
            listener = object : FaceAuthManager.Listener {
                override fun onFaceState(state: String, message: String) {
                    emitJs("window.onFaceState && window.onFaceState(${JSONObject.quote(state)}, ${JSONObject.quote(message)});")
                }

                override fun onEnrollProgress(step: Int, total: Int, guide: String) {
                    emitJs("window.onFaceEnrollProgress && window.onFaceEnrollProgress($step, $total, ${JSONObject.quote(guide)});")
                }

                override fun onEnrollComplete(success: Boolean, message: String) {
                    emitJs("window.onFaceEnrollComplete && window.onFaceEnrollComplete($success, ${JSONObject.quote(message)});")
                }

                override fun onLowLight(isDark: Boolean) {
                    emitJs("window.onFaceLowLight && window.onFaceLowLight($isDark);")
                }
            }
        )

        val rootContainer = FrameLayout(this)
        webView = WebView(this)
        rootContainer.addView(
            webView,
            FrameLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.MATCH_PARENT
            )
        )
        setContentView(rootContainer)

        ViewCompat.setOnApplyWindowInsetsListener(rootContainer) { v, windowInsets ->
            val sysBars = windowInsets.getInsets(WindowInsetsCompat.Type.systemBars())
            val ime = windowInsets.getInsets(WindowInsetsCompat.Type.ime())
            val imeVisible = windowInsets.isVisible(WindowInsetsCompat.Type.ime())

            val bottomPad = if (imeVisible) ime.bottom else 0
            v.setPadding(sysBars.left, 0, sysBars.right, bottomPad)

            val density = resources.displayMetrics.density
            if (sysBars.top > 0) {
                statusBarHeightDp = (sysBars.top / density + 0.5f).toInt()
            }
            navBarHeightDp = if (imeVisible) 0 else (sysBars.bottom / density + 0.5f).toInt()

            if (pageLoaded) {
                pushSafeInsetsToJs()
            }
            WindowInsetsCompat.CONSUMED
        }

        val settings: WebSettings = webView.settings
        settings.javaScriptEnabled = true
        settings.domStorageEnabled = true
        settings.databaseEnabled = true
        settings.allowFileAccess = true
        settings.allowContentAccess = true
        settings.cacheMode = WebSettings.LOAD_DEFAULT
        settings.setSupportZoom(false)
        settings.builtInZoomControls = false
        settings.displayZoomControls = false

        webView.overScrollMode = WebView.OVER_SCROLL_NEVER
        webView.setBackgroundColor(Color.parseColor("#000000"))
        webView.addJavascriptInterface(AndroidBridge(), "AndroidNative")

        webView.webViewClient = object : WebViewClient() {
            override fun onPageFinished(view: WebView?, url: String?) {
                super.onPageFinished(view, url)
                pageLoaded = true
                pushSafeInsetsToJs()
                deliverPendingAutoTransactions()
            }
        }

        webView.webChromeClient = object : WebChromeClient() {
            override fun onShowFileChooser(
                webView: WebView?,
                filePathCallback: ValueCallback<Array<Uri>>?,
                fileChooserParams: FileChooserParams?
            ): Boolean {
                this@MainActivity.filePathCallback?.onReceiveValue(null)
                this@MainActivity.filePathCallback = filePathCallback
                return try {
                    val intent = Intent(Intent.ACTION_OPEN_DOCUMENT).apply {
                        addCategory(Intent.CATEGORY_OPENABLE)
                        type = "*/*"
                        putExtra(
                            Intent.EXTRA_MIME_TYPES,
                            arrayOf("application/json", "text/plain", "application/octet-stream")
                        )
                    }
                    fileChooserLauncher.launch(Intent.createChooser(intent, "Select Backup JSON"))
                    true
                } catch (e: Exception) {
                    this@MainActivity.filePathCallback = null
                    false
                }
            }
        }

        onBackPressedDispatcher.addCallback(this, object : OnBackPressedCallback(true) {
            override fun handleOnBackPressed() {
                webView.evaluateJavascript(
                    "(function(){ return (window.handleAndroidBack && window.handleAndroidBack()) ? 'HANDLED' : 'EXIT'; })()"
                ) { res ->
                    if (res == null || !res.contains("HANDLED")) {
                        moveTaskToBack(true)
                    }
                }
            }
        })

        val filter = IntentFilter(TransactionNotificationService.ACTION_AUTO_TX)
        ContextCompat.registerReceiver(
            this,
            autoTxReceiver,
            filter,
            ContextCompat.RECEIVER_NOT_EXPORTED
        )

        webView.loadUrl("file:///android_asset/index.html")
    }

    private fun pushSafeInsetsToJs() {
        emitJs(
            "document.documentElement.style.setProperty('--sb-h','${statusBarHeightDp}px');" +
            "document.documentElement.style.setProperty('--nav-h','${navBarHeightDp}px');"
        )
    }

    override fun onPause() {
        faceAuthManager.stop()
        super.onPause()
    }

    override fun onResume() {
        super.onResume()
        if (pageLoaded) {
            deliverPendingAutoTransactions()
            emitJs("window.onNativeResume && window.onNativeResume();")
        }
    }

    override fun onDestroy() {
        try {
            unregisterReceiver(autoTxReceiver)
        } catch (_: Exception) {
        }
        faceAuthManager.release()
        destroyRecognizer()
        super.onDestroy()
    }

    private fun emitJs(js: String) {
        runOnUiThread {
            webView.evaluateJavascript(js, null)
        }
    }

    private fun deliverPendingAutoTransactions() {
        val pendingJson = TransactionNotificationService.drainQueue(this)
        if (pendingJson != "[]") {
            val escaped = JSONObject.quote(pendingJson)
            emitJs("window.onAutoTransactions && window.onAutoTransactions($escaped);")
        }
    }

    private fun requestCameraThen(action: String) {
        if (ContextCompat.checkSelfPermission(this, Manifest.permission.CAMERA)
            == PackageManager.PERMISSION_GRANTED
        ) {
            when (action) {
                "enroll" -> faceAuthManager.startEnroll()
                "add_look" -> faceAuthManager.startQuickAddLook()
                "verify" -> faceAuthManager.startVerify()
            }
        } else {
            pendingCameraAction = action
            cameraPermissionLauncher.launch(Manifest.permission.CAMERA)
        }
    }

    private fun startSpeechInternal() {
        runOnUiThread {
            if (!SpeechRecognizer.isRecognitionAvailable(this)) {
                emitJs("window.onVoiceError && window.onVoiceError('Speech recognition unavailable on device');")
                return@runOnUiThread
            }
            destroyRecognizer()
            val recognizer = SpeechRecognizer.createSpeechRecognizer(this)
            speechRecognizer = recognizer

            recognizer.setRecognitionListener(object : RecognitionListener {
                override fun onReadyForSpeech(params: Bundle?) {
                    isListening = true
                    emitJs("window.onVoiceState && window.onVoiceState('listening');")
                }

                override fun onBeginningOfSpeech() {}
                override fun onRmsChanged(rmsdB: Float) {}
                override fun onBufferReceived(buffer: ByteArray?) {}

                override fun onEndOfSpeech() {
                    isListening = false
                    emitJs("window.onVoiceState && window.onVoiceState('processing');")
                }

                override fun onError(error: Int) {
                    isListening = false
                    val msg = when (error) {
                        SpeechRecognizer.ERROR_NO_MATCH -> "No speech matched"
                        SpeechRecognizer.ERROR_SPEECH_TIMEOUT -> "Listening timed out"
                        SpeechRecognizer.ERROR_AUDIO -> "Audio error"
                        SpeechRecognizer.ERROR_NETWORK, SpeechRecognizer.ERROR_NETWORK_TIMEOUT -> "Network error for voice"
                        SpeechRecognizer.ERROR_INSUFFICIENT_PERMISSIONS -> "Mic permission required"
                        else -> "Voice error ($error)"
                    }
                    emitJs("window.onVoiceState && window.onVoiceState('idle');")
                    emitJs("window.onVoiceError && window.onVoiceError(${JSONObject.quote(msg)});")
                }

                override fun onResults(results: Bundle?) {
                    isListening = false
                    emitJs("window.onVoiceState && window.onVoiceState('idle');")
                    val list = results?.getStringArrayList(SpeechRecognizer.RESULTS_RECOGNITION)
                    val text = list?.firstOrNull()?.trim() ?: ""
                    if (text.isNotEmpty()) {
                        emitJs("window.onVoiceResult && window.onVoiceResult(${JSONObject.quote(text)});")
                    }
                }

                override fun onPartialResults(partialResults: Bundle?) {
                    val list = partialResults?.getStringArrayList(SpeechRecognizer.RESULTS_RECOGNITION)
                    val text = list?.firstOrNull()?.trim() ?: ""
                    if (text.isNotEmpty()) {
                        emitJs("window.onVoicePartial && window.onVoicePartial(${JSONObject.quote(text)});")
                    }
                }

                override fun onEvent(eventType: Int, params: Bundle?) {}
            })

            val intent = Intent(RecognizerIntent.ACTION_RECOGNIZE_SPEECH).apply {
                putExtra(RecognizerIntent.EXTRA_LANGUAGE_MODEL, RecognizerIntent.LANGUAGE_MODEL_FREE_FORM)
                putExtra(RecognizerIntent.EXTRA_LANGUAGE, "en-IN")
                putExtra(RecognizerIntent.EXTRA_LANGUAGE_PREFERENCE, "en-IN")
                putExtra(RecognizerIntent.EXTRA_PARTIAL_RESULTS, true)
                putExtra(RecognizerIntent.EXTRA_MAX_RESULTS, 1)
            }
            recognizer.startListening(intent)
        }
    }

    private fun destroyRecognizer() {
        try {
            speechRecognizer?.stopListening()
            speechRecognizer?.cancel()
            speechRecognizer?.destroy()
        } catch (_: Exception) {
        }
        speechRecognizer = null
        isListening = false
    }

    inner class AndroidBridge {

        @JavascriptInterface
        fun isFaceEnrolled(): Boolean {
            return faceAuthManager.isEnrolled()
        }

        @JavascriptInterface
        fun getFaceStats(): String {
            return faceAuthManager.getStatsJson()
        }

        @JavascriptInterface
        fun startFaceAuth() {
            runOnUiThread { requestCameraThen("verify") }
        }

        @JavascriptInterface
        fun startFaceEnroll() {
            runOnUiThread { requestCameraThen("enroll") }
        }

        @JavascriptInterface
        fun startAddFaceLook() {
            runOnUiThread { requestCameraThen("add_look") }
        }

        @JavascriptInterface
        fun onPinUnlocked(): Boolean {
            return faceAuthManager.learnFromPinUnlock()
        }

        @JavascriptInterface
        fun stopFaceAuth() {
            faceAuthManager.stop()
        }

        @JavascriptInterface
        fun clearFaceData() {
            faceAuthManager.clearFaceData()
        }

        @JavascriptInterface
        fun clearLearnedFaces() {
            faceAuthManager.clearAdaptiveData()
        }

        @JavascriptInterface
        fun startVoiceInput() {
            if (ContextCompat.checkSelfPermission(this@MainActivity, Manifest.permission.RECORD_AUDIO)
                == PackageManager.PERMISSION_GRANTED
            ) {
                startSpeechInternal()
            } else {
                micPermissionLauncher.launch(Manifest.permission.RECORD_AUDIO)
            }
        }

        @JavascriptInterface
        fun stopVoiceInput() {
            runOnUiThread {
                try {
                    speechRecognizer?.stopListening()
                } catch (_: Exception) {
                }
                isListening = false
                emitJs("window.onVoiceState && window.onVoiceState('idle');")
            }
        }

        @JavascriptInterface
        fun saveBackupToDownloads(jsonString: String, fileName: String): String {
            return try {
                val safeName = if (fileName.endsWith(".json")) fileName else "$fileName.json"
                val folderName = "VaultFlow_Backups"

                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                    val resolver = contentResolver
                    val relativePath = Environment.DIRECTORY_DOWNLOADS + "/" + folderName + "/"

                    val selection = "${MediaStore.Downloads.DISPLAY_NAME}=? AND ${MediaStore.Downloads.RELATIVE_PATH}=?"
                    val args = arrayOf(safeName, relativePath)
                    resolver.delete(MediaStore.Downloads.EXTERNAL_CONTENT_URI, selection, args)

                    val values = ContentValues().apply {
                        put(MediaStore.Downloads.DISPLAY_NAME, safeName)
                        put(MediaStore.Downloads.MIME_TYPE, "application/json")
                        put(MediaStore.Downloads.RELATIVE_PATH, relativePath)
                        put(MediaStore.Downloads.IS_PENDING, 1)
                    }
                    val uri = resolver.insert(MediaStore.Downloads.EXTERNAL_CONTENT_URI, values)
                        ?: return "ERR:Could not create MediaStore entry"

                    resolver.openOutputStream(uri)?.use { out ->
                        out.write(jsonString.toByteArray(Charsets.UTF_8))
                        out.flush()
                    }
                    values.clear()
                    values.put(MediaStore.Downloads.IS_PENDING, 0)
                    resolver.update(uri, values, null, null)
                    "OK:Downloads/$folderName/$safeName"
                } else {
                    @Suppress("DEPRECATION")
                    val downloadsDir = Environment.getExternalStoragePublicDirectory(Environment.DIRECTORY_DOWNLOADS)
                    val targetDir = File(downloadsDir, folderName)
                    if (!targetDir.exists()) targetDir.mkdirs()
                    val file = File(targetDir, safeName)
                    FileOutputStream(file).use { out ->
                        out.write(jsonString.toByteArray(Charsets.UTF_8))
                        out.flush()
                    }
                    "OK:${file.absolutePath}"
                }
            } catch (e: Exception) {
                "ERR:${e.message ?: "Backup failed"}"
            }
        }

        @JavascriptInterface
        fun isNotificationAccessEnabled(): Boolean {
            return try {
                val flat = Settings.Secure.getString(contentResolver, "enabled_notification_listeners")
                flat != null && flat.contains(packageName)
            } catch (_: Exception) {
                false
            }
        }

        @JavascriptInterface
        fun openNotificationSettings() {
            runOnUiThread {
                try {
                    startActivity(Intent(Settings.ACTION_NOTIFICATION_LISTENER_SETTINGS))
                } catch (_: Exception) {
                }
            }
        }

        @JavascriptInterface
        fun openAppInfoSettings() {
            runOnUiThread {
                try {
                    val intent = Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS).apply {
                        data = Uri.fromParts("package", packageName, null)
                    }
                    startActivity(intent)
                } catch (_: Exception) {
                }
            }
        }

        @JavascriptInterface
        fun getPendingAutoTransactions(): String {
            return TransactionNotificationService.drainQueue(this@MainActivity)
        }

        @JavascriptInterface
        fun simulateAutoTransaction(type: String, amount: Double, merchant: String, accountHint: String) {
            val cleanType = if (type.uppercase() == "CREDIT") "CREDIT" else "DEBIT"
            TransactionNotificationService.enqueueSimulated(
                this@MainActivity,
                cleanType,
                amount,
                merchant,
                accountHint
            )
            deliverPendingAutoTransactions()
        }

        @JavascriptInterface
        fun setStatusBarStyle(isDark: Boolean) {
            runOnUiThread {
                val bg = if (isDark) Color.parseColor("#0D0F14") else Color.parseColor("#F4F5F7")
                window.statusBarColor = Color.TRANSPARENT
                window.navigationBarColor = Color.TRANSPARENT
                webView.setBackgroundColor(bg)
                val ctrl = WindowCompat.getInsetsController(window, window.decorView)
                ctrl.isAppearanceLightStatusBars = false
                ctrl.isAppearanceLightNavigationBars = !isDark
            }
        }

        @JavascriptInterface
        fun vibrate(ms: Long) {
            try {
                val duration = ms.coerceIn(5L, 80L)
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
                    val vm = getSystemService(Context.VIBRATOR_MANAGER_SERVICE) as VibratorManager
                    vm.defaultVibrator.vibrate(
                        VibrationEffect.createOneShot(duration, VibrationEffect.DEFAULT_AMPLITUDE)
                    )
                } else {
                    @Suppress("DEPRECATION")
                    val v = getSystemService(Context.VIBRATOR_SERVICE) as Vibrator
                    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                        v.vibrate(VibrationEffect.createOneShot(duration, VibrationEffect.DEFAULT_AMPLITUDE))
                    } else {
                        @Suppress("DEPRECATION")
                        v.vibrate(duration)
                    }
                }
            } catch (_: Exception) {
            }
        }
    }
}
