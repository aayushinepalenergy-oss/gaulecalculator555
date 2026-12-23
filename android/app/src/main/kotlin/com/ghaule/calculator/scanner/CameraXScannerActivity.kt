package com.ghaule.calculator.scanner

import android.Manifest
import android.app.Activity
import android.content.Intent
import android.content.pm.PackageManager
import android.graphics.Color
import android.os.Bundle
import android.view.Gravity
import android.view.View
import android.view.ViewGroup
import android.widget.Button
import android.widget.FrameLayout
import android.widget.LinearLayout
import android.widget.TextView
import android.widget.Toast
import androidx.activity.OnBackPressedCallback
import androidx.activity.result.contract.ActivityResultContracts
import androidx.appcompat.app.AppCompatActivity
import androidx.camera.core.Camera
import androidx.camera.core.CameraSelector
import androidx.camera.core.ImageAnalysis
import androidx.camera.core.ImageCapture
import androidx.camera.core.ImageCaptureException
import androidx.camera.core.ImageProxy
import androidx.camera.core.Preview
import androidx.camera.lifecycle.ProcessCameraProvider
import androidx.camera.view.PreviewView
import androidx.core.content.ContextCompat
import androidx.core.view.ViewCompat
import androidx.core.view.WindowCompat
import androidx.core.view.WindowInsetsCompat
import java.io.File
import java.util.concurrent.ExecutorService
import java.util.concurrent.Executors
import kotlin.math.abs

/**
 * Native Android CameraX Offline Document Scanner Activity:
 * - Requests Manifest.permission.CAMERA directly via runtime permission dialog
 * - Binds CameraX Preview + MAXIMIZE_QUALITY ImageCapture + YUV ImageAnalysis edge/light detector
 * - Supports Auto-Capture on document edge lock, Manual Capture, Flash Torch, and Lens Switch
 * - 100% offline on-device processing (zero Cloud API or network calls)
 */
class CameraXScannerActivity : AppCompatActivity() {

    companion object {
        const val EXTRA_CAPTURED_FILE_PATH = "captured_file_path"
        const val EXTRA_INITIAL_FACING = "initial_facing"
    }

    private lateinit var previewView: PreviewView
    private lateinit var statusLabel: TextView
    private lateinit var flashButton: Button
    private lateinit var autoButton: Button
    private lateinit var captureButton: Button
    private lateinit var switchButton: Button

    private var cameraProvider: ProcessCameraProvider? = null
    private var activeCamera: Camera? = null
    private var imageCapture: ImageCapture? = null
    private var imageAnalysis: ImageAnalysis? = null
    private lateinit var cameraExecutor: ExecutorService

    private var lensFacing: Int = CameraSelector.LENS_FACING_BACK
    private var torchEnabled: Boolean = false
    private var autoCaptureEnabled: Boolean = true
    private var isCapturing: Boolean = false
    private var stableEdgeFrames: Int = 0
    private var lastAnalyzedMs: Long = 0L

    private val cameraPermissionLauncher = registerForActivityResult(
        ActivityResultContracts.RequestPermission()
    ) { granted ->
        if (granted) {
            startCameraX()
        } else {
            statusLabel.text = "कैमरा अनुमति आवश्यक है — स्क्रीन टैप करें / Allow Camera"
            Toast.makeText(
                this,
                "कैमरा चालू करने के लिए Camera अनुमति दें",
                Toast.LENGTH_SHORT
            ).show()
        }
    }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        WindowCompat.setDecorFitsSystemWindows(window, false)
        cameraExecutor = Executors.newSingleThreadExecutor()

        val initialFacing = intent.getStringExtra(EXTRA_INITIAL_FACING) ?: "environment"
        lensFacing = if (initialFacing == "user") {
            CameraSelector.LENS_FACING_FRONT
        } else {
            CameraSelector.LENS_FACING_BACK
        }

        val root = FrameLayout(this).apply {
            setBackgroundColor(Color.BLACK)
            layoutParams = ViewGroup.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.MATCH_PARENT
            )
        }

        previewView = PreviewView(this).apply {
            layoutParams = FrameLayout.LayoutParams(
                FrameLayout.LayoutParams.MATCH_PARENT,
                FrameLayout.LayoutParams.MATCH_PARENT
            )
            scaleType = PreviewView.ScaleType.FILL_CENTER
        }
        root.addView(previewView)

        val topBar = LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER_VERTICAL
            setPadding(24, 36, 24, 24)
            setBackgroundColor(Color.parseColor("#9905080E"))
            layoutParams = FrameLayout.LayoutParams(
                FrameLayout.LayoutParams.MATCH_PARENT,
                FrameLayout.LayoutParams.WRAP_CONTENT,
                Gravity.TOP
            )
        }

        val backBtn = Button(this).apply {
            text = "← Back"
            setTextColor(Color.WHITE)
            setBackgroundColor(Color.parseColor("#661E293B"))
            setOnClickListener {
                setResult(Activity.RESULT_CANCELED)
                finish()
            }
        }

        statusLabel = TextView(this).apply {
            text = "Document Scanner (CameraX)"
            setTextColor(Color.WHITE)
            textSize = 13f
            gravity = Gravity.CENTER
            layoutParams = LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f)
        }

        autoButton = Button(this).apply {
            text = "Auto ON"
            setTextColor(Color.WHITE)
            setBackgroundColor(Color.parseColor("#CC059669"))
            setOnClickListener {
                autoCaptureEnabled = !autoCaptureEnabled
                stableEdgeFrames = 0
                text = if (autoCaptureEnabled) "Auto ON" else "Manual"
                setBackgroundColor(
                    if (autoCaptureEnabled) Color.parseColor("#CC059669")
                    else Color.parseColor("#661E293B")
                )
            }
        }

        flashButton = Button(this).apply {
            text = "Flash"
            setTextColor(Color.WHITE)
            setBackgroundColor(Color.parseColor("#661E293B"))
            setOnClickListener { toggleTorch() }
        }

        topBar.addView(backBtn)
        topBar.addView(statusLabel)
        topBar.addView(autoButton)
        topBar.addView(flashButton)
        root.addView(topBar)

        val bottomBar = LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER
            setPadding(24, 24, 24, 40)
            setBackgroundColor(Color.parseColor("#B305080E"))
            layoutParams = FrameLayout.LayoutParams(
                FrameLayout.LayoutParams.MATCH_PARENT,
                FrameLayout.LayoutParams.WRAP_CONTENT,
                Gravity.BOTTOM
            )
        }

        captureButton = Button(this).apply {
            text = "Capture Scan"
            setTextColor(Color.WHITE)
            setBackgroundColor(Color.parseColor("#2455C5"))
            setPadding(48, 24, 48, 24)
            setOnClickListener { capturePhotoNow() }
        }

        switchButton = Button(this).apply {
            text = "Switch"
            setTextColor(Color.WHITE)
            setBackgroundColor(Color.parseColor("#661E293B"))
            setOnClickListener {
                lensFacing = if (lensFacing == CameraSelector.LENS_FACING_BACK) {
                    CameraSelector.LENS_FACING_FRONT
                } else {
                    CameraSelector.LENS_FACING_BACK
                }
                torchEnabled = false
                bindCameraUseCases()
            }
        }

        bottomBar.addView(captureButton)
        bottomBar.addView(View(this).apply {
            layoutParams = LinearLayout.LayoutParams(24, 1)
        })
        bottomBar.addView(switchButton)
        root.addView(bottomBar)

        previewView.setOnClickListener {
            if (!hasCameraPermission()) {
                cameraPermissionLauncher.launch(Manifest.permission.CAMERA)
            }
        }

        ViewCompat.setOnApplyWindowInsetsListener(root) { v, insets ->
            val sys = insets.getInsets(WindowInsetsCompat.Type.systemBars())
            v.setPadding(sys.left, sys.top, sys.right, sys.bottom)
            WindowInsetsCompat.CONSUMED
        }

        onBackPressedDispatcher.addCallback(this, object : OnBackPressedCallback(true) {
            override fun handleOnBackPressed() {
                setResult(Activity.RESULT_CANCELED)
                finish()
            }
        })

        setContentView(root)

        if (hasCameraPermission()) {
            startCameraX()
        } else {
            cameraPermissionLauncher.launch(Manifest.permission.CAMERA)
        }
    }

    private fun hasCameraPermission(): Boolean {
        return ContextCompat.checkSelfPermission(
            this,
            Manifest.permission.CAMERA
        ) == PackageManager.PERMISSION_GRANTED
    }

    private fun startCameraX() {
        val providerFuture = ProcessCameraProvider.getInstance(this)
        providerFuture.addListener({
            cameraProvider = runCatching { providerFuture.get() }.getOrNull()
            bindCameraUseCases()
        }, ContextCompat.getMainExecutor(this))
    }

    private fun bindCameraUseCases() {
        val provider = cameraProvider ?: return
        val selector = CameraSelector.Builder()
            .requireLensFacing(lensFacing)
            .build()

        val preview = Preview.Builder().build().also {
            it.surfaceProvider = previewView.surfaceProvider
        }

        val capture = ImageCapture.Builder()
            .setCaptureMode(ImageCapture.CAPTURE_MODE_MAXIMIZE_QUALITY)
            .build()

        val analysis = ImageAnalysis.Builder()
            .setBackpressureStrategy(ImageAnalysis.STRATEGY_KEEP_ONLY_LATEST)
            .build()

        analysis.setAnalyzer(cameraExecutor) { image ->
            analyzeFrameForDocumentEdges(image)
        }

        runCatching {
            provider.unbindAll()
            activeCamera = provider.bindToLifecycle(this, selector, preview, capture, analysis)
            imageCapture = capture
            imageAnalysis = analysis
            runOnUiThread {
                statusLabel.text = "दस्तावेज़ फ़्रेम में रखें · Align Document"
            }
        }.onFailure {
            runOnUiThread {
                statusLabel.text = "कैमरा शुरू नहीं हो सका · Camera unavailable"
            }
        }
    }

    private fun analyzeFrameForDocumentEdges(image: ImageProxy) {
        try {
            val now = System.currentTimeMillis()
            if (now - lastAnalyzedMs < 180L || isCapturing) return
            lastAnalyzedMs = now

            val yPlane = image.planes.firstOrNull() ?: return
            val buffer = yPlane.buffer
            val rowStride = yPlane.rowStride
            val width = image.width
            val height = image.height
            if (width < 64 || height < 64) return

            val step = maxOf(4, minOf(width, height) / 48)
            var edgeCount = 0
            var sampleCount = 0
            var lumSum = 0L

            var y = step
            while (y < height - step) {
                var x = step
                while (x < width - step) {
                    val idx = y * rowStride + x
                    val rightIdx = y * rowStride + (x + step)
                    val downIdx = (y + step) * rowStride + x
                    if (downIdx < buffer.limit() && rightIdx < buffer.limit()) {
                        val c = buffer.get(idx).toInt() and 0xFF
                        val r = buffer.get(rightIdx).toInt() and 0xFF
                        val d = buffer.get(downIdx).toInt() and 0xFF
                        lumSum += c
                        sampleCount++
                        val grad = abs(c - r) + abs(c - d)
                        if (grad > 36) edgeCount++
                    }
                    x += step
                }
                y += step
            }

            if (sampleCount == 0) return
            val meanLum = lumSum.toDouble() / sampleCount
            val edgeRatio = edgeCount.toDouble() / sampleCount

            val isLowLight = meanLum < 45.0
            val docReady = !isLowLight && edgeRatio in 0.04..0.38

            if (docReady) {
                stableEdgeFrames++
            } else {
                stableEdgeFrames = 0
            }

            runOnUiThread {
                statusLabel.text = when {
                    isLowLight -> "कम रोशनी · Flash चालू करें"
                    stableEdgeFrames >= 4 -> "दस्तावेज़ तैयार · Ready"
                    docReady -> "दस्तावेज़ पहचाना गया · Hold steady"
                    else -> "दस्तावेज़ फ़्रेम में रखें"
                }
            }

            if (autoCaptureEnabled && stableEdgeFrames >= 6 && !isCapturing) {
                stableEdgeFrames = 0
                runOnUiThread { capturePhotoNow() }
            }
        } finally {
            image.close()
        }
    }

    private fun toggleTorch() {
        val cam = activeCamera ?: return
        if (!cam.cameraInfo.hasFlashUnit()) {
            Toast.makeText(this, "फ़्लैश उपलब्ध नहीं है", Toast.LENGTH_SHORT).show()
            return
        }
        torchEnabled = !torchEnabled
        cam.cameraControl.enableTorch(torchEnabled)
        flashButton.setBackgroundColor(
            if (torchEnabled) Color.parseColor("#EAB308")
            else Color.parseColor("#661E293B")
        )
    }

    private fun capturePhotoNow() {
        val capture = imageCapture ?: return
        if (isCapturing) return
        isCapturing = true
        captureButton.isEnabled = false
        statusLabel.text = "स्कैन कैप्चर हो रहा है..."

        val outDir = File(cacheDir, "camerax_scans").apply { mkdirs() }
        val outFile = File(outDir, "scan_${System.currentTimeMillis()}.jpg")
        val outputOptions = ImageCapture.OutputFileOptions.Builder(outFile).build()

        capture.takePicture(
            outputOptions,
            ContextCompat.getMainExecutor(this),
            object : ImageCapture.OnImageSavedCallback {
                override fun onImageSaved(outputFileResults: ImageCapture.OutputFileResults) {
                    val resultIntent = Intent().apply {
                        putExtra(EXTRA_CAPTURED_FILE_PATH, outFile.absolutePath)
                    }
                    setResult(Activity.RESULT_OK, resultIntent)
                    finish()
                }

                override fun onError(exception: ImageCaptureException) {
                    isCapturing = false
                    captureButton.isEnabled = true
                    statusLabel.text = "फ़ोटो कैप्चर विफल — फिर से प्रयास करें"
                }
            }
        )
    }

    override fun onDestroy() {
        cameraProvider?.unbindAll()
        cameraExecutor.shutdown()
        super.onDestroy()
    }
}
