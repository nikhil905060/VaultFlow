package com.vaultflow.os

import android.content.Context
import android.graphics.Bitmap
import android.graphics.Canvas
import android.graphics.Matrix
import android.graphics.Paint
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
import org.json.JSONObject
import java.util.concurrent.Executors
import java.util.concurrent.atomic.AtomicBoolean
import kotlin.math.abs
import kotlin.math.atan2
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
        fun onEnrollProgress(step: Int, total: Int, guide: String)
        fun onEnrollComplete(success: Boolean, message: String)
        fun onLowLight(isDark: Boolean)
    }

    companion object {
        private const val PREFS_NAME = "vaultflow_face_auth_v2"
        private const val KEY_BASE = "base_templates"
        private const val KEY_ADAPTIVE = "adaptive_templates"

        private const val ENROLL_STEPS = 5 // 0:Center, 1:SideA, 2:SideB, 3:PitchA, 4:PitchB
        private const val ENROLL_GAP_MS = 480L
        private const val VERIFY_TIMEOUT_MS = 9000L
        private const val ENROLL_TIMEOUT_MS = 35000L
        private const val QUICK_ADD_TIMEOUT_MS = 10000L

        private const val MAX_ADAPTIVE = 14
        private const val LOW_LIGHT_LUM = 58f
        private const val HIGH_LIGHT_LUM = 76f

        // Calibrated thresholds for Eye-Aligned Local-Norm Upper-Face-Weighted Descriptor
        private const val THRESH_INSTANT = 0.78f
        private const val THRESH_BASE_2F = 0.69f
        private const val THRESH_ADAPT_2F = 0.71f
        private const val THRESH_ANCHOR_GUARD = 0.52f
        private const val THRESH_PIN_LEARN_GUARD = 0.48f
        private const val THRESH_AUTO_LEARN_MAX = 0.87f
        private const val PIN_CANDIDATE_WINDOW_MS = 12_000L
    }

    private val mainHandler = Handler(Looper.getMainLooper())
    private val analysisExecutor = Executors.newSingleThreadExecutor()
    private val isProcessingFrame = AtomicBoolean(false)
    private val bitmapPaint = Paint(Paint.FILTER_BITMAP_FLAG)

    private val detector = FaceDetection.getClient(
        FaceDetectorOptions.Builder()
            .setPerformanceMode(FaceDetectorOptions.PERFORMANCE_MODE_FAST)
            .setLandmarkMode(FaceDetectorOptions.LANDMARK_MODE_ALL)
            .setMinFaceSize(0.16f)
            .build()
    )

    private var cameraProvider: ProcessCameraProvider? = null
    private var activeMode: String? = null // "verify" | "enroll" | "add_look"

    private var baseTemplates: MutableList<FaceSignature> = mutableListOf()
    private var adaptiveTemplates: MutableList<FaceSignature> = mutableListOf()

    private val enrollBuffer = mutableListOf<FaceSignature>()
    private var enrollStep = 0
    private var firstSideSign = 0
    private var firstPitchSign = 0
    private var lastSampleTimeMs = 0L

    private var consecutiveMatches = 0
    private var lowLightActive = false
    private var lastHintTimeMs = 0L
    private var timeoutRunnable: Runnable? = null

    // Recent candidate face kept briefly so correct 4-digit PIN can safely teach new look/lighting
    @Volatile
    private var lastCandidateSig: FaceSignature? = null
    @Volatile
    private var lastCandidateBaseScore: Float = 0f
    @Volatile
    private var lastCandidateTimeMs: Long = 0L

    private data class FaceSignature(
        val appearance: FloatArray,
        val ratios: FloatArray
    )

    private data class ExtractedFrame(
        val signature: FaceSignature,
        val meanLum: Float
    )

    init {
        reloadAllTemplates()
    }

    fun isEnrolled(): Boolean {
        if (baseTemplates.isEmpty()) reloadAllTemplates()
        return baseTemplates.isNotEmpty()
    }

    fun getStatsJson(): String {
        if (baseTemplates.isEmpty()) reloadAllTemplates()
        return JSONObject().apply {
            put("enrolled", baseTemplates.isNotEmpty())
            put("baseCount", baseTemplates.size)
            put("learnedCount", adaptiveTemplates.size)
        }.toString()
    }

    fun clearFaceData() {
        stop()
        context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
            .edit()
            .remove(KEY_BASE)
            .remove(KEY_ADAPTIVE)
            .apply()
        baseTemplates.clear()
        adaptiveTemplates.clear()
        lastCandidateSig = null
    }

    fun clearAdaptiveData() {
        context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
            .edit()
            .remove(KEY_ADAPTIVE)
            .apply()
        adaptiveTemplates.clear()
    }

    fun startVerify() {
        mainHandler.post {
            reloadAllTemplates()
            if (baseTemplates.isEmpty()) {
                listener.onFaceState("unenrolled", "Set up 3D Face ID in Settings → Security")
                return@post
            }
            stopInternal()
            activeMode = "verify"
            consecutiveMatches = 0
            lastCandidateSig = null
            lastCandidateBaseScore = 0f
            lastCandidateTimeMs = 0L
            listener.onFaceState("scanning", "Scanning face...")
            startCameraSession(VERIFY_TIMEOUT_MS) {
                stopInternal()
                listener.onFaceState("failed", "Face not matched — tap to retry or enter PIN")
            }
        }
    }

    fun startEnroll() {
        mainHandler.post {
            stopInternal()
            activeMode = "enroll"
            enrollBuffer.clear()
            enrollStep = 0
            firstSideSign = 0
            firstPitchSign = 0
            lastSampleTimeMs = 0L
            listener.onEnrollProgress(0, ENROLL_STEPS, "Look straight at camera")
            listener.onFaceState("enrolling", "Step 1/5: Look straight ahead")
            startCameraSession(ENROLL_TIMEOUT_MS) {
                stopInternal()
                listener.onFaceState("failed", "3D Face setup timed out — try in better light")
                listener.onEnrollComplete(false, "Setup timed out")
            }
        }
    }

    fun startQuickAddLook() {
        mainHandler.post {
            reloadAllTemplates()
            if (baseTemplates.isEmpty()) {
                listener.onEnrollComplete(false, "Complete 3D Face setup first")
                return@post
            }
            stopInternal()
            activeMode = "add_look"
            lastSampleTimeMs = 0L
            listener.onEnrollProgress(0, 1, "Hold steady to learn this light/look")
            listener.onFaceState("enrolling", "Look at camera to save current look...")
            startCameraSession(QUICK_ADD_TIMEOUT_MS) {
                stopInternal()
                listener.onFaceState("failed", "Could not capture look — try again")
                listener.onEnrollComplete(false, "Capture timed out")
            }
        }
    }

    fun learnFromPinUnlock(): Boolean {
        val sig = lastCandidateSig ?: return false
        val age = System.currentTimeMillis() - lastCandidateTimeMs
        val baseScore = lastCandidateBaseScore
        lastCandidateSig = null
        lastCandidateBaseScore = 0f

        if (age > PIN_CANDIDATE_WINDOW_MS || baseTemplates.isEmpty()) return false
        if (baseScore < THRESH_PIN_LEARN_GUARD) return false

        appendAdaptiveTemplate(sig)
        return true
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
        if (lowLightActive) {
            lowLightActive = false
            listener.onLowLight(false)
        }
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
                val modeWas = activeMode
                stopInternal()
                val err = e.message ?: "Front camera unavailable"
                listener.onFaceState("failed", err)
                if (modeWas == "enroll" || modeWas == "add_look") {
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
                if (face == null) {
                    val frameLum = sampleCenterBrightness(rotatedBmp)
                    updateLowLight(frameLum)
                    emitThrottledHint(
                        if (frameLum < LOW_LIGHT_LUM) "Low light — boosting screen glow..."
                        else "Position your face in front of camera"
                    )
                    return@addOnSuccessListener
                }

                val minSide = min(face.boundingBox.width(), face.boundingBox.height())
                if (minSide < 64) {
                    emitThrottledHint("Move slightly closer")
                    return@addOnSuccessListener
                }

                val extracted = extractAlignedSignature(rotatedBmp, face) ?: return@addOnSuccessListener
                updateLowLight(extracted.meanLum)

                when (mode) {
                    "enroll" -> handle3DEnrollFrame(face, extracted.signature)
                    "add_look" -> handleQuickAddFrame(face, extracted.signature)
                    "verify" -> handleVerifyFrame(extracted.signature)
                }
            }
            .addOnCompleteListener {
                if (!rotatedBmp.isRecycled) rotatedBmp.recycle()
                isProcessingFrame.set(false)
                imageProxy.close()
            }
    }

    private fun updateLowLight(lum: Float) {
        if (!lowLightActive && lum < LOW_LIGHT_LUM) {
            lowLightActive = true
            mainHandler.post { if (activeMode != null) listener.onLowLight(true) }
        } else if (lowLightActive && lum > HIGH_LIGHT_LUM) {
            lowLightActive = false
            mainHandler.post { listener.onLowLight(false) }
        }
    }

    private fun emitThrottledHint(msg: String) {
        val now = System.currentTimeMillis()
        if (now - lastHintTimeMs < 900L) return
        lastHintTimeMs = now
        val mode = activeMode ?: return
        mainHandler.post {
            if (activeMode == mode) {
                listener.onFaceState(if (mode == "verify") "scanning" else "enrolling", msg)
            }
        }
    }

    /* ---------- 5-Angle 3D-Style Guided Enrollment ---------- */
    private fun handle3DEnrollFrame(face: Face, sig: FaceSignature) {
        val now = System.currentTimeMillis()
        if (now - lastSampleTimeMs < ENROLL_GAP_MS) return

        val yaw = face.headEulerAngleY
        val pitch = face.headEulerAngleX

        val matchedAngle = when (enrollStep) {
            0 -> abs(yaw) <= 11f && abs(pitch) <= 11f
            1 -> {
                if (abs(yaw) in 12f..36f && abs(pitch) <= 16f) {
                    firstSideSign = if (yaw >= 0f) 1 else -1
                    true
                } else false
            }
            2 -> (yaw * firstSideSign) <= -12f && abs(yaw) <= 36f && abs(pitch) <= 16f
            3 -> {
                if (abs(pitch) in 8f..28f && abs(yaw) <= 18f) {
                    firstPitchSign = if (pitch >= 0f) 1 else -1
                    true
                } else false
            }
            4 -> (pitch * firstPitchSign) <= -8f && abs(pitch) <= 28f && abs(yaw) <= 18f
            else -> false
        }

        if (!matchedAngle) return

        lastSampleTimeMs = now
        enrollBuffer.add(sig)
        enrollStep++

        val completed = enrollStep
        mainHandler.post {
            if (activeMode != "enroll") return@post
            if (completed >= ENROLL_STEPS) {
                baseTemplates = enrollBuffer.toMutableList()
                saveTemplateList(KEY_BASE, baseTemplates)
                clearAdaptiveData()
                stopInternal()
                listener.onEnrollProgress(ENROLL_STEPS, ENROLL_STEPS, "3D Face Map Complete")
                listener.onFaceState("matched", "3D Face ID Registered")
                listener.onEnrollComplete(true, "3D Face ID enabled (5 angles saved)")
            } else {
                val guide = when (completed) {
                    1 -> "Slowly turn head slightly LEFT"
                    2 -> "Now turn head slightly RIGHT"
                    3 -> "Tilt chin slightly UP"
                    4 -> "Now tilt chin slightly DOWN"
                    else -> "Hold steady"
                }
                listener.onEnrollProgress(completed, ENROLL_STEPS, guide)
                listener.onFaceState("enrolling", "Step ${completed + 1}/$ENROLL_STEPS: $guide")
            }
        }
    }

    /* ---------- Manual Quick Add Current Light/Look ---------- */
    private fun handleQuickAddFrame(face: Face, sig: FaceSignature) {
        if (abs(face.headEulerAngleY) > 22f || abs(face.headEulerAngleX) > 20f) {
            emitThrottledHint("Look straight at camera")
            return
        }
        val baseScore = bestSimilarity(sig, baseTemplates)
        if (baseScore < THRESH_PIN_LEARN_GUARD) {
            emitThrottledHint("Face doesn't match primary profile — try better angle")
            return
        }
        appendAdaptiveTemplate(sig)
        mainHandler.post {
            if (activeMode != "add_look") return@post
            stopInternal()
            listener.onEnrollProgress(1, 1, "New look saved")
            listener.onFaceState("matched", "New look learned")
            listener.onEnrollComplete(true, "New lighting/look added (${adaptiveTemplates.size} learned)")
        }
    }

    /* ---------- Verification + Continuous Self-Learning ---------- */
    private fun handleVerifyFrame(sig: FaceSignature) {
        val baseScore = bestSimilarity(sig, baseTemplates)
        val adaptScore = bestSimilarity(sig, adaptiveTemplates)
        val bestScore = max(baseScore, adaptScore)

        // Store best recent candidate for safe PIN-assisted learning if user falls back to PIN
        if (baseScore >= lastCandidateBaseScore || (System.currentTimeMillis() - lastCandidateTimeMs) > 2500L) {
            lastCandidateSig = sig
            lastCandidateBaseScore = baseScore
            lastCandidateTimeMs = System.currentTimeMillis()
        }

        val strongBase = baseScore >= THRESH_INSTANT
        val strongAdapt = adaptScore >= THRESH_INSTANT && baseScore >= THRESH_ANCHOR_GUARD
        val solidBase = baseScore >= THRESH_BASE_2F
        val solidAdapt = adaptScore >= THRESH_ADAPT_2F && baseScore >= THRESH_ANCHOR_GUARD

        if (strongBase || strongAdapt) {
            consecutiveMatches = 2
        } else if (solidBase || solidAdapt) {
            consecutiveMatches++
        } else {
            consecutiveMatches = 0
        }

        if (consecutiveMatches >= 2) {
            // Silently learn gradual changes (beard growth, tan, new room light) while keeping base anchor strict
            if (baseScore >= 0.60f && bestScore < THRESH_AUTO_LEARN_MAX) {
                appendAdaptiveTemplate(sig)
            }
            lastCandidateSig = null
            mainHandler.post {
                if (activeMode != "verify") return@post
                stopInternal()
                listener.onFaceState("matched", "Face Verified")
            }
        }
    }

    private fun appendAdaptiveTemplate(sig: FaceSignature) {
        synchronized(this) {
            // Avoid flooding memory with near-duplicate samples
            val closestAdapt = bestSimilarity(sig, adaptiveTemplates)
            if (closestAdapt >= 0.90f) return
            adaptiveTemplates.add(sig)
            while (adaptiveTemplates.size > MAX_ADAPTIVE) {
                adaptiveTemplates.removeAt(0)
            }
            saveTemplateList(KEY_ADAPTIVE, adaptiveTemplates)
        }
    }

    /* ---------- Eye-Aligned Local-Normalized Upper-Face-Weighted Descriptor ---------- */
    private fun extractAlignedSignature(bmp: Bitmap, face: Face): ExtractedFrame? {
        val le = face.getLandmark(FaceLandmark.LEFT_EYE)?.position
        val re = face.getLandmark(FaceLandmark.RIGHT_EYE)?.position
        val nose = face.getLandmark(FaceLandmark.NOSE_BASE)?.position
        val ml = face.getLandmark(FaceLandmark.MOUTH_LEFT)?.position
        val mr = face.getLandmark(FaceLandmark.MOUTH_RIGHT)?.position

        val aligned = Bitmap.createBitmap(32, 32, Bitmap.Config.ARGB_8888)
        val canvas = Canvas(aligned)
        val matrix = Matrix()

        var iod = 0f
        if (le != null && re != null) {
            val e1 = if (le.x <= re.x) le else re
            val e2 = if (le.x <= re.x) re else le
            val dx = e2.x - e1.x
            val dy = e2.y - e1.y
            iod = hypot(dx.toDouble(), dy.toDouble()).toFloat()
            if (iod < 18f) {
                aligned.recycle()
                return null
            }
            val mx = (e1.x + e2.x) * 0.5f
            val my = (e1.y + e2.y) * 0.5f
            val rollDeg = Math.toDegrees(atan2(dy.toDouble(), dx.toDouble())).toFloat()
            val scale = 32f / (iod * 2.30f)

            matrix.setTranslate(-mx, -my)
            matrix.postRotate(-rollDeg)
            matrix.postScale(scale, scale)
            matrix.postTranslate(16f, 11.8f)
        } else {
            val box = face.boundingBox
            val side = max(box.width(), box.height()).toFloat().coerceAtLeast(48f)
            val scale = 32f / (side * 1.05f)
            matrix.setTranslate(-box.exactCenterX(), -box.exactCenterY())
            matrix.postRotate(-face.headEulerAngleZ)
            matrix.postScale(scale, scale)
            matrix.postTranslate(16f, 16f)
        }

        canvas.drawBitmap(bmp, matrix, bitmapPaint)

        val pixels = IntArray(32 * 32)
        aligned.getPixels(pixels, 0, 32, 0, 0, 32, 32)
        aligned.recycle()

        val lum = FloatArray(32 * 32)
        var totalLum = 0f
        for (i in pixels.indices) {
            val c = pixels[i]
            val r = (c shr 16) and 0xFF
            val g = (c shr 8) and 0xFF
            val b = c and 0xFF
            val v = 0.299f * r + 0.587f * g + 0.114f * b
            lum[i] = v
            totalLum += v
        }
        val meanLum = totalLum / lum.size

        // Local 5x5 Z-normalization (cancels skin-tone shifts, sunlight, and side shadows)
        val norm = FloatArray(32 * 32)
        for (y in 0 until 32) {
            val y0 = max(0, y - 2)
            val y1 = min(31, y + 2)
            for (x in 0 until 32) {
                val x0 = max(0, x - 2)
                val x1 = min(31, x + 2)
                var sum = 0f
                var cnt = 0
                for (yy in y0..y1) {
                    val rowOff = yy * 32
                    for (xx in x0..x1) {
                        sum += lum[rowOff + xx]
                        cnt++
                    }
                }
                val lMean = sum / cnt
                var sq = 0f
                for (yy in y0..y1) {
                    val rowOff = yy * 32
                    for (xx in x0..x1) {
                        val d = lum[rowOff + xx] - lMean
                        sq += d * d
                    }
                }
                val lStd = sqrt(sq / cnt).coerceAtLeast(8f)
                norm[y * 32 + x] = ((lum[y * 32 + x] - lMean) / lStd).coerceIn(-3f, 3f)
            }
        }

        // 8x8 structural grid x 4 channels (256-dim) with upper-face priority (beard-invariant)
        val features = FloatArray(8 * 8 * 4)
        var fIdx = 0
        for (gy in 0 until 8) {
            // Forehead/Brows/Eyes/Nose (rows 0..4) weighted strongly; jaw/beard (rows 5..7) down-weighted
            val zoneWeight = when (gy) {
                0 -> 1.10f
                1, 2, 3 -> 1.55f
                4 -> 1.25f
                5 -> 0.55f
                else -> 0.35f
            }
            for (gx in 0 until 8) {
                var sumV = 0f
                var sumDx = 0f
                var sumDy = 0f
                var sumMag = 0f
                val yStart = gy * 4
                val xStart = gx * 4
                for (dy in 0 until 4) {
                    val yy = yStart + dy
                    val ym = max(0, yy - 1)
                    val yp = min(31, yy + 1)
                    for (dx in 0 until 4) {
                        val xx = xStart + dx
                        val xm = max(0, xx - 1)
                        val xp = min(31, xx + 1)
                        val v = norm[yy * 32 + xx]
                        val gradX = norm[yy * 32 + xp] - norm[yy * 32 + xm]
                        val gradY = norm[yp * 32 + xx] - norm[ym * 32 + xx]
                        sumV += v
                        sumDx += gradX
                        sumDy += gradY
                        sumMag += sqrt(gradX * gradX + gradY * gradY)
                    }
                }
                val inv = zoneWeight / 16f
                features[fIdx++] = sumV * inv * 0.45f
                features[fIdx++] = sumDx * inv
                features[fIdx++] = sumDy * inv
                features[fIdx++] = sumMag * inv * 0.55f
            }
        }
        l2Normalize(features)

        // Bone-structure geometric ratios (skin-tone & beard invariant)
        val ratios = FloatArray(6) { -1f }
        if (le != null && re != null && nose != null && iod > 18f) {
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

        return ExtractedFrame(FaceSignature(features, ratios), meanLum)
    }

    private fun sampleCenterBrightness(bmp: Bitmap): Float {
        val w = bmp.width
        val h = bmp.height
        var sum = 0f
        var cnt = 0
        val stepX = max(1, w / 12)
        val stepY = max(1, h / 12)
        var y = h / 4
        while (y < (h * 3) / 4) {
            var x = w / 4
            while (x < (w * 3) / 4) {
                val c = bmp.getPixel(x, y)
                val r = (c shr 16) and 0xFF
                val g = (c shr 8) and 0xFF
                val b = c and 0xFF
                sum += 0.299f * r + 0.587f * g + 0.114f * b
                cnt++
                x += stepX
            }
            y += stepY
        }
        return if (cnt > 0) sum / cnt else 100f
    }

    private fun l2Normalize(vec: FloatArray) {
        var sumSq = 0f
        for (v in vec) sumSq += v * v
        val norm = sqrt(sumSq).coerceAtLeast(1e-6f)
        for (i in vec.indices) vec[i] /= norm
    }

    private fun bestSimilarity(sig: FaceSignature, pool: List<FaceSignature>): Float {
        var best = -1f
        for (tpl in pool) {
            val s = compareSignatures(sig, tpl)
            if (s > best) best = s
        }
        return best
    }

    private fun compareSignatures(a: FaceSignature, b: FaceSignature): Float {
        if (a.appearance.size != b.appearance.size) return 0f
        var dot = 0f
        for (i in a.appearance.indices) {
            dot += a.appearance[i] * b.appearance[i]
        }

        // Upper bone ratios (0..2) weighted higher than mouth ratios (3..5)
        var wDiff = 0f
        var wSum = 0f
        for (i in a.ratios.indices) {
            if (a.ratios[i] > 0f && b.ratios[i] > 0f) {
                val w = if (i < 3) 1.6f else 0.7f
                wDiff += abs(a.ratios[i] - b.ratios[i]) * w
                wSum += w
            }
        }

        return if (wSum >= 3f) {
            val geoSim = (1f - (wDiff / wSum) * 2.2f).coerceIn(0f, 1f)
            dot * 0.76f + geoSim * 0.24f
        } else {
            dot
        }
    }

    private fun reloadAllTemplates() {
        baseTemplates = loadTemplateList(KEY_BASE).toMutableList()
        adaptiveTemplates = loadTemplateList(KEY_ADAPTIVE).toMutableList()
    }

    private fun saveTemplateList(key: String, list: List<FaceSignature>) {
        val outer = JSONArray()
        for (sig in list) {
            val appArr = JSONArray()
            for (v in sig.appearance) appArr.put(v.toDouble())
            val ratArr = JSONArray()
            for (v in sig.ratios) ratArr.put(v.toDouble())
            outer.put(JSONArray().apply {
                put(appArr)
                put(ratArr)
            })
        }
        context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
            .edit()
            .putString(key, outer.toString())
            .apply()
    }

    private fun loadTemplateList(key: String): List<FaceSignature> {
        val raw = context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
            .getString(key, null) ?: return emptyList()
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
