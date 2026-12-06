package com.vaultflow.os

import android.content.Context
import android.graphics.Bitmap
import android.graphics.Matrix
import android.os.Handler
import android.os.Looper
import androidx.camera.core.CameraSelector
import androidx.camera.core.ImageAnalysis
import androidx.camera.core.ImageProxy
import androidx.camera.lifecycle.ProcessCameraProvider
import androidx.core.content.ContextCompat
import androidx.lifecycle.LifecycleOwner
import com.google.mlkit.vision.common.InputImage
import com.google.mlkit.vision.face.Face
import com.google.mlkit.vision.face.FaceDetection
import com.google.mlkit.vision.face.FaceDetectorOptions
import com.google.mlkit.vision.face.FaceLandmark
import org.json.JSONArray
import java.util.concurrent.Executors
import java.util.concurrent.atomic.AtomicBoolean
import kotlin.math.abs
import kotlin.math.hypot
import kotlin.math.max
import kotlin.math.min
import kotlin.math.sqrt

class FaceAuthManager(
    private val context: Context,
    private val lifecycleOwner: LifecycleOwner,
    private val listener: Listener
) {

    interface Listener {
        fun onFaceState(state: String, message: String)
        fun onEnrollComplete(success: Boolean, message: String)
    }

    companion object {
        private const val PREFS_NAME = "vaultflow_face_auth_v1"
        private const val KEY_TEMPLATES = "face_templates"
        private const val ENROLL_SAMPLES_TARGET = 4
        private const val ENROLL_SAMPLE_GAP_MS = 380L
        private const val VERIFY_TIMEOUT_MS = 7500L
        private const val ENROLL_TIMEOUT_MS = 14000L
        private const val MATCH_THRESHOLD_CONSECUTIVE = 0.75f
        private const val MATCH_THRESHOLD_STRONG = 0.82f
    }

    private val mainHandler = Handler(Looper.getMainLooper())
    private val analysisExecutor = Executors.newSingleThreadExecutor()
    private val isProcessingFrame = AtomicBoolean(false)

    private val detector = FaceDetection.getClient(
        FaceDetectorOptions.Builder()
            .setPerformanceMode(FaceDetectorOptions.PERFORMANCE_MODE_FAST)
            .setLandmarkMode(FaceDetectorOptions.LANDMARK_MODE_ALL)
            .setMinFaceSize(0.20f)
            .build()
    )

    private var cameraProvider: ProcessCameraProvider? = null
    private var activeMode: String? = null // "verify" | "enroll"
    private var storedTemplates: List<FaceSignature> = emptyList()
    private val enrollBuffer = mutableListOf<FaceSignature>()
    private var lastSampleTimeMs = 0L
    private var consecutiveMatches = 0
    private var timeoutRunnable: Runnable? = null

    private data class FaceSignature(
        val appearance: FloatArray,
        val ratios: FloatArray
    )

    fun isEnrolled(): Boolean {
        val prefs = context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
        val raw = prefs.getString(KEY_TEMPLATES, null)
        return !raw.isNullOrBlank() && raw != "[]"
    }

    fun clearFaceData() {
        stop()
        context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
            .edit()
            .remove(KEY_TEMPLATES)
            .apply()
        storedTemplates = emptyList()
    }

    fun startVerify() {
        mainHandler.post {
            storedTemplates = loadTemplates()
            if (storedTemplates.isEmpty()) {
                listener.onFaceState("unenrolled", "Face not set up yet — use PIN or enroll in Settings")
                return@post
            }
            stopInternal()
            activeMode = "verify"
            consecutiveMatches = 0
            listener.onFaceState("scanning", "Scanning face...")
            startCameraSession(VERIFY_TIMEOUT_MS) {
                stopInternal()
                listener.onFaceState("failed", "Face not recognized — tap to retry or enter PIN")
            }
        }
    }

    fun startEnroll() {
        mainHandler.post {
            stopInternal()
            activeMode = "enroll"
            enrollBuffer.clear()
            lastSampleTimeMs = 0L
            listener.onFaceState("enrolling", "Look at camera — capturing 0/$ENROLL_SAMPLES_TARGET")
            startCameraSession(ENROLL_TIMEOUT_MS) {
                stopInternal()
                listener.onFaceState("failed", "Enrollment timed out — try in better light")
                listener.onEnrollComplete(false, "Face enrollment timed out")
            }
        }
    }

    fun stop() {
        mainHandler.post {
            stopInternal()
            listener.onFaceState("idle", "")
        }
    }

    fun release() {
        mainHandler.post { stopInternal() }
        try {
            detector.close()
        } catch (_: Exception) {
        }
        try {
            analysisExecutor.shutdownNow()
        } catch (_: Exception) {
        }
    }

    private fun stopInternal() {
        activeMode = null
        timeoutRunnable?.let { mainHandler.removeCallbacks(it) }
        timeoutRunnable = null
        try {
            cameraProvider?.unbindAll()
        } catch (_: Exception) {
        }
    }

    private fun startCameraSession(timeoutMs: Long, onTimeout: () -> Unit) {
        val future = ProcessCameraProvider.getInstance(context)
        future.addListener({
            if (activeMode == null) return@addListener
            try {
                val provider = future.get()
                cameraProvider = provider
                provider.unbindAll()

                val analysis = ImageAnalysis.Builder()
                    .setOutputImageFormat(ImageAnalysis.OUTPUT_IMAGE_FORMAT_RGBA_8888)
                    .setBackpressureStrategy(ImageAnalysis.STRATEGY_KEEP_ONLY_LATEST)
                    .build()

                analysis.setAnalyzer(analysisExecutor) { imageProxy ->
                    processFrame(imageProxy)
                }

                provider.bindToLifecycle(
                    lifecycleOwner,
                    CameraSelector.DEFAULT_FRONT_CAMERA,
                    analysis
                )

                val tr = Runnable { onTimeout() }
                timeoutRunnable = tr
                mainHandler.postDelayed(tr, timeoutMs)
            } catch (e: Exception) {
                stopInternal()
                val err = e.message ?: "Front camera unavailable"
                listener.onFaceState("failed", err)
                if (activeMode == "enroll") {
                    listener.onEnrollComplete(false, err)
                }
            }
        }, ContextCompat.getMainExecutor(context))
    }

    private fun processFrame(imageProxy: ImageProxy) {
        val mode = activeMode
        if (mode == null || !isProcessingFrame.compareAndSet(false, true)) {
            imageProxy.close()
            return
        }

        val rotatedBmp: Bitmap = try {
            val raw = imageProxy.toBitmap()
            val rot = imageProxy.imageInfo.rotationDegrees
            if (rot != 0) {
                val matrix = Matrix().apply { postRotate(rot.toFloat()) }
                val out = Bitmap.createBitmap(raw, 0, 0, raw.width, raw.height, matrix, true)
                if (out !== raw) raw.recycle()
                out
            } else {
                raw
            }
        } catch (_: Exception) {
            isProcessingFrame.set(false)
            imageProxy.close()
            return
        }

        val inputImage = InputImage.fromBitmap(rotatedBmp, 0)
        detector.process(inputImage)
            .addOnSuccessListener { faces ->
                if (activeMode == null) return@addOnSuccessListener
                val face = faces.maxByOrNull { it.boundingBox.width() * it.boundingBox.height() }
                if (face == null) return@addOnSuccessListener

                if (abs(face.headEulerAngleY) > 26f || abs(face.headEulerAngleZ) > 24f) {
                    return@addOnSuccessListener
                }

                val sig = extractSignature(rotatedBmp, face) ?: return@addOnSuccessListener

                if (mode == "enroll") {
                    handleEnrollSample(sig)
                } else if (mode == "verify") {
                    handleVerifySample(sig)
                }
            }
            .addOnCompleteListener {
                if (!rotatedBmp.isRecycled) rotatedBmp.recycle()
                isProcessingFrame.set(false)
                imageProxy.close()
            }
    }

    private fun handleEnrollSample(sig: FaceSignature) {
        val now = System.currentTimeMillis()
        if (now - lastSampleTimeMs < ENROLL_SAMPLE_GAP_MS) return
        lastSampleTimeMs = now
        enrollBuffer.add(sig)
        val count = enrollBuffer.size

        mainHandler.post {
            if (activeMode != "enroll") return@post
            if (count >= ENROLL_SAMPLES_TARGET) {
                saveTemplates(enrollBuffer.toList())
                storedTemplates = enrollBuffer.toList()
                stopInternal()
                listener.onFaceState("matched", "Face ID registered")
                listener.onEnrollComplete(true, "Face Recognition enabled")
            } else {
                listener.onFaceState("enrolling", "Hold steady — captured $count/$ENROLL_SAMPLES_TARGET")
            }
        }
    }

    private fun handleVerifySample(sig: FaceSignature) {
        var bestScore = -1f
        for (tpl in storedTemplates) {
            val s = compareSignatures(sig, tpl)
            if (s > bestScore) bestScore = s
        }

        if (bestScore >= MATCH_THRESHOLD_STRONG) {
            consecutiveMatches = 2
        } else if (bestScore >= MATCH_THRESHOLD_CONSECUTIVE) {
            consecutiveMatches++
        } else {
            consecutiveMatches = 0
        }

        if (consecutiveMatches >= 2) {
            mainHandler.post {
                if (activeMode != "verify") return@post
                stopInternal()
                listener.onFaceState("matched", "Face Verified")
            }
        }
    }

    private fun extractSignature(bmp: Bitmap, face: Face): FaceSignature? {
        val box = face.boundingBox
        val padX = (box.width() * 0.10f).toInt()
        val padY = (box.height() * 0.08f).toInt()

        val left = max(0, box.left + padX)
        val top = max(0, box.top + padY)
        val right = min(bmp.width, box.right - padX)
        val bottom = min(bmp.height, box.bottom - padY)
        val w = right - left
        val h = bottom - top
        if (w < 44 || h < 44) return null

        val crop = Bitmap.createBitmap(bmp, left, top, w, h)
        val scaled = Bitmap.createScaledBitmap(crop, 24, 24, true)
        if (scaled !== crop) crop.recycle()

        val pixels = IntArray(24 * 24)
        scaled.getPixels(pixels, 0, 24, 0, 0, 24, 24)
        scaled.recycle()

        val gray = FloatArray(24 * 24)
        var mean = 0f
        for (i in pixels.indices) {
            val c = pixels[i]
            val r = (c shr 16) and 0xFF
            val g = (c shr 8) and 0xFF
            val b = c and 0xFF
            val lum = 0.299f * r + 0.587f * g + 0.114f * b
            gray[i] = lum
            mean += lum
        }
        mean /= gray.size

        var variance = 0f
        for (i in gray.indices) {
            val d = gray[i] - mean
            variance += d * d
        }
        val std = sqrt(variance / gray.size).coerceAtLeast(1f)
        for (i in gray.indices) {
            gray[i] = (gray[i] - mean) / std
        }

        // 12x12 pooled intensity + horizontal & vertical gradients (432-dim lighting-resilient vector)
        val features = FloatArray(12 * 12 * 3)
        var idx = 0
        for (gy in 0 until 12) {
            for (gx in 0 until 12) {
                val y0 = gy * 2
                val x0 = gx * 2
                val p00 = gray[y0 * 24 + x0]
                val p01 = gray[y0 * 24 + x0 + 1]
                val p10 = gray[(y0 + 1) * 24 + x0]
                val p11 = gray[(y0 + 1) * 24 + x0 + 1]

                val avg = (p00 + p01 + p10 + p11) * 0.25f
                val dx = ((p01 + p11) - (p00 + p10)) * 0.5f
                val dy = ((p10 + p11) - (p00 + p01)) * 0.5f

                features[idx++] = avg * 0.55f
                features[idx++] = dx
                features[idx++] = dy
            }
        }
        l2Normalize(features)

        // Geometric facial ratios from ML Kit landmarks
        val ratios = FloatArray(6) { -1f }
        val le = face.getLandmark(FaceLandmark.LEFT_EYE)?.position
        val re = face.getLandmark(FaceLandmark.RIGHT_EYE)?.position
        val nose = face.getLandmark(FaceLandmark.NOSE_BASE)?.position
        val ml = face.getLandmark(FaceLandmark.MOUTH_LEFT)?.position
        val mr = face.getLandmark(FaceLandmark.MOUTH_RIGHT)?.position

        if (le != null && re != null && nose != null) {
            val iod = hypot((re.x - le.x).toDouble(), (re.y - le.y).toDouble()).toFloat()
            if (iod > 12f) {
                val eyeMidX = (le.x + re.x) * 0.5f
                val eyeMidY = (le.y + re.y) * 0.5f
                ratios[0] = hypot((nose.x - le.x).toDouble(), (nose.y - le.y).toDouble()).toFloat() / iod
                ratios[1] = hypot((nose.x - re.x).toDouble(), (nose.y - re.y).toDouble()).toFloat() / iod
                ratios[2] = hypot((nose.x - eyeMidX).toDouble(), (nose.y - eyeMidY).toDouble()).toFloat() / iod
                if (ml != null && mr != null) {
                    val mMidX = (ml.x + mr.x) * 0.5f
                    val mMidY = (ml.y + mr.y) * 0.5f
                    ratios[3] = hypot((mr.x - ml.x).toDouble(), (mr.y - ml.y).toDouble()).toFloat() / iod
                    ratios[4] = hypot((mMidX - nose.x).toDouble(), (mMidY - nose.y).toDouble()).toFloat() / iod
                    ratios[5] = hypot((mMidX - eyeMidX).toDouble(), (mMidY - eyeMidY).toDouble()).toFloat() / iod
                }
            }
        }

        return FaceSignature(features, ratios)
    }

    private fun l2Normalize(vec: FloatArray) {
        var sumSq = 0f
        for (v in vec) sumSq += v * v
        val norm = sqrt(sumSq).coerceAtLeast(1e-6f)
        for (i in vec.indices) vec[i] /= norm
    }

    private fun compareSignatures(a: FaceSignature, b: FaceSignature): Float {
        if (a.appearance.size != b.appearance.size) return 0f
        var dot = 0f
        for (i in a.appearance.indices) {
            dot += a.appearance[i] * b.appearance[i]
        }

        var ratioDiffSum = 0f
        var ratioCount = 0
        for (i in a.ratios.indices) {
            if (a.ratios[i] > 0f && b.ratios[i] > 0f) {
                ratioDiffSum += abs(a.ratios[i] - b.ratios[i])
                ratioCount++
            }
        }

        return if (ratioCount >= 3) {
            val avgDiff = ratioDiffSum / ratioCount
            val geoSim = (1f - avgDiff * 2.4f).coerceIn(0f, 1f)
            dot * 0.78f + geoSim * 0.22f
        } else {
            dot
        }
    }

    private fun saveTemplates(list: List<FaceSignature>) {
        val outer = JSONArray()
        for (sig in list) {
            val appArr = JSONArray()
            for (v in sig.appearance) appArr.put(v.toDouble())
            val ratArr = JSONArray()
            for (v in sig.ratios) ratArr.put(v.toDouble())
            val pair = JSONArray().apply {
                put(appArr)
                put(ratArr)
            }
            outer.put(pair)
        }
        context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
            .edit()
            .putString(KEY_TEMPLATES, outer.toString())
            .apply()
    }

    private fun loadTemplates(): List<FaceSignature> {
        val raw = context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
            .getString(KEY_TEMPLATES, null) ?: return emptyList()
        return try {
            val outer = JSONArray(raw)
            val result = mutableListOf<FaceSignature>()
            for (i in 0 until outer.length()) {
                val pair = outer.getJSONArray(i)
                val appArr = pair.getJSONArray(0)
                val ratArr = pair.getJSONArray(1)
                val app = FloatArray(appArr.length()) { idx -> appArr.getDouble(idx).toFloat() }
                val rat = FloatArray(ratArr.length()) { idx -> ratArr.getDouble(idx).toFloat() }
                result.add(FaceSignature(app, rat))
            }
            result
        } catch (_: Exception) {
            emptyList()
        }
    }
}
