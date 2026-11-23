package expo.modules.ourroadvision

import android.Manifest
import android.annotation.SuppressLint
import android.content.Context
import android.content.pm.PackageManager
import android.graphics.Bitmap
import android.graphics.Rect
import android.os.SystemClock
import android.util.Size
import android.view.Surface
import androidx.camera.core.CameraSelector
import androidx.camera.core.CameraState
import androidx.camera.core.ImageAnalysis
import androidx.camera.core.ImageProxy
import androidx.camera.core.Preview
import androidx.camera.core.UseCaseGroup
import androidx.camera.core.resolutionselector.AspectRatioStrategy
import androidx.camera.core.resolutionselector.ResolutionSelector
import androidx.camera.core.resolutionselector.ResolutionStrategy
import androidx.camera.lifecycle.ProcessCameraProvider
import androidx.camera.view.PreviewView
import androidx.core.content.ContextCompat
import androidx.lifecycle.LifecycleOwner
import androidx.lifecycle.LiveData
import androidx.lifecycle.Observer
import expo.modules.kotlin.AppContext
import expo.modules.kotlin.viewevent.EventDispatcher
import expo.modules.kotlin.views.ExpoView
import java.util.concurrent.Executors
import java.util.concurrent.atomic.AtomicBoolean

internal fun interface LiveBusAnalyzer {
  /** Returns true when the engine takes ownership of the bitmap. */
  fun analyze(bitmap: Bitmap, rotation: Int, complete: (Result<String>) -> Unit): Boolean
}

@SuppressLint("ViewConstructor")
class OurRoadBusCameraView(context: Context, appContext: AppContext) : ExpoView(context, appContext) {
  override val shouldUseAndroidLayout = true

  private val onCameraReady by EventDispatcher<Map<String, Any>>()
  private val onCameraError by EventDispatcher<Map<String, Any>>()
  private val onBusResult by EventDispatcher<Map<String, Any>>()
  private val mainExecutor = ContextCompat.getMainExecutor(context)
  private val previewView = PreviewView(context).apply {
    implementationMode = PreviewView.ImplementationMode.COMPATIBLE
    scaleType = PreviewView.ScaleType.FILL_CENTER
  }

  private data class CameraLayout(val width: Int, val height: Int, val rotation: Int)

  private class CameraBinding(
    val provider: ProcessCameraProvider,
    val preview: Preview,
    val analysis: ImageAnalysis,
  ) {
    val executor = Executors.newSingleThreadExecutor { task -> Thread(task, "OurRoadBusCamera") }
    val streaming = AtomicBoolean(false)
    val busy = AtomicBoolean(false)
    val frameGate = Any()
    var lastFrameAt = 0L // Only the analysis executor reads and writes this.
    var streamObserver: Observer<PreviewView.StreamState>? = null
    var cameraState: LiveData<CameraState>? = null
    var cameraObserver: Observer<CameraState>? = null
  }

  private var analyzer: LiveBusAnalyzer? = null
  private var onStopped: (() -> Unit)? = null
  private var binding: CameraBinding? = null
  private var layoutForBinding: CameraLayout? = null
  private var generation = 0
  private var failed = false

  init {
    addView(previewView, LayoutParams(LayoutParams.MATCH_PARENT, LayoutParams.MATCH_PARENT))
  }

  internal fun setRunning(active: Boolean, analyzer: LiveBusAnalyzer, onStopped: () -> Unit) {
    if (!active) {
      this.analyzer = null
      failed = false
      stopSession()
      this.onStopped = null
      return
    }
    this.analyzer = analyzer
    this.onStopped = onStopped
    startIfReady()
  }

  override fun onAttachedToWindow() {
    super.onAttachedToWindow()
    failed = false
    post { startIfReady() }
  }

  override fun onDetachedFromWindow() {
    stopSession()
    super.onDetachedFromWindow()
  }

  override fun onLayout(changed: Boolean, left: Int, top: Int, right: Int, bottom: Int) {
    super.onLayout(changed, left, top, right, bottom)
    startIfReady()
  }

  private fun startIfReady() {
    val analyzer = analyzer ?: return
    if (failed || !isAttachedToWindow || previewView.width <= 0 || previewView.height <= 0) return
    val rotation = display?.rotation ?: Surface.ROTATION_0
    val layout = CameraLayout(previewView.width, previewView.height, rotation)
    if (layoutForBinding == layout) return
    val viewPort = previewView.getViewPort(rotation) ?: return
    stopBinding()
    if (ContextCompat.checkSelfPermission(context, Manifest.permission.CAMERA) != PackageManager.PERMISSION_GRANTED) {
      fail("E_CAMERA_PERMISSION")
      return
    }
    val owner = appContext.currentActivity as? LifecycleOwner
    if (owner == null) {
      fail("E_CAMERA_UNAVAILABLE")
      return
    }

    layoutForBinding = layout
    val version = generation
    try {
      val future = ProcessCameraProvider.getInstance(context)
      future.addListener({
        if (version != generation || !isAttachedToWindow) return@addListener
        try {
          val provider = future.get()
          if (!provider.hasCamera(CameraSelector.DEFAULT_BACK_CAMERA)) {
            fail("E_CAMERA_UNAVAILABLE")
            return@addListener
          }
          val preview = Preview.Builder().setTargetRotation(rotation).build()
          preview.setSurfaceProvider(previewView.surfaceProvider)
          val analysis = ImageAnalysis.Builder()
            .setTargetRotation(rotation)
            .setBackpressureStrategy(ImageAnalysis.STRATEGY_KEEP_ONLY_LATEST)
            .setResolutionSelector(
              ResolutionSelector.Builder()
                .setAspectRatioStrategy(AspectRatioStrategy.RATIO_16_9_FALLBACK_AUTO_STRATEGY)
                .setResolutionStrategy(
                  ResolutionStrategy(Size(1280, 720), ResolutionStrategy.FALLBACK_RULE_CLOSEST_LOWER_THEN_HIGHER)
                )
                .build()
            )
            .build()
          val current = CameraBinding(provider, preview, analysis)
          binding = current
          analysis.setAnalyzer(current.executor) { image -> analyze(current, analyzer, image) }
          val useCases = UseCaseGroup.Builder()
            .setViewPort(viewPort)
            .addUseCase(preview)
            .addUseCase(analysis)
            .build()
          val camera = provider.bindToLifecycle(owner, CameraSelector.DEFAULT_BACK_CAMERA, useCases)
          observeCamera(current, owner, camera.cameraInfo.cameraState)
        } catch (_: Exception) {
          fail("E_CAMERA_OPEN")
        }
      }, mainExecutor)
    } catch (_: Exception) {
      fail("E_CAMERA_OPEN")
    }
  }

  private fun observeCamera(current: CameraBinding, owner: LifecycleOwner, state: LiveData<CameraState>) {
    var readySent = false
    val streamObserver = Observer<PreviewView.StreamState> { stream ->
      if (binding !== current) return@Observer
      val streaming = stream == PreviewView.StreamState.STREAMING
      current.streaming.set(streaming)
      if (streaming && !readySent) {
        readySent = true
        onCameraReady(emptyMap())
      }
    }
    val cameraObserver = Observer<CameraState> { cameraState ->
      if (binding === current && cameraState.error != null) fail("E_CAMERA_OPEN")
    }
    current.streamObserver = streamObserver
    current.cameraState = state
    current.cameraObserver = cameraObserver
    previewView.previewStreamState.observe(owner, streamObserver)
    state.observe(owner, cameraObserver)
  }

  private fun analyze(current: CameraBinding, analyzer: LiveBusAnalyzer, image: ImageProxy) {
    val now = SystemClock.elapsedRealtime()
    if (!current.streaming.get() || now - current.lastFrameAt < FRAME_INTERVAL_MS ||
      !current.busy.compareAndSet(false, true)
    ) {
      image.close()
      return
    }

    current.lastFrameAt = now
    var bitmap: Bitmap? = null
    var accepted = false
    try {
      val rotation: Int
      try {
        rotation = image.imageInfo.rotationDegrees
        bitmap = viewportBitmap(image)
      } finally {
        image.close()
      }
      val frame = checkNotNull(bitmap)
      accepted = synchronized(current.frameGate) {
        if (!current.streaming.get()) return@synchronized false
        analyzer.analyze(frame, rotation) { result ->
          current.busy.set(false)
          post {
            if (binding === current && current.streaming.get()) {
              result.fold(
                onSuccess = { onBusResult(mapOf("json" to it)) },
                onFailure = { fail((it as? LiveBusFrameFailure)?.code ?: "E_BUS_ANALYSIS") },
              )
            }
          }
        }
      }
    } catch (_: Exception) {
      post { if (binding === current) fail("E_CAMERA_FRAME") }
    } finally {
      if (!accepted) {
        bitmap?.recycle()
        current.busy.set(false)
      }
    }
  }

  private fun viewportBitmap(image: ImageProxy): Bitmap {
    val crop = Rect(image.cropRect)
    val bitmap = image.toBitmap()
    try {
      check(bitmap.config == Bitmap.Config.ARGB_8888)
      if (crop.left == 0 && crop.top == 0 && crop.right == bitmap.width && crop.bottom == bitmap.height) return bitmap
      check(crop.intersect(0, 0, bitmap.width, bitmap.height))
      val cropped = Bitmap.createBitmap(bitmap, crop.left, crop.top, crop.width(), crop.height())
      if (cropped !== bitmap) bitmap.recycle()
      return cropped
    } catch (error: Exception) {
      bitmap.recycle()
      throw error
    }
  }

  private fun stopBinding() {
    generation += 1
    layoutForBinding = null
    val current = binding ?: return
    binding = null
    // Linearize late frame admission against the engine release on session exit.
    synchronized(current.frameGate) { current.streaming.set(false) }
    current.streamObserver?.let(previewView.previewStreamState::removeObserver)
    current.cameraObserver?.let { current.cameraState?.removeObserver(it) }
    try {
      current.analysis.clearAnalyzer()
      current.provider.unbind(current.preview, current.analysis)
    } finally {
      current.executor.shutdown()
    }
  }

  private fun stopSession() {
    val wasBound = binding != null
    stopBinding()
    if (wasBound) onStopped?.invoke()
  }

  private fun fail(code: String) {
    failed = true
    stopSession()
    onCameraError(mapOf("code" to code))
  }

  private companion object {
    const val FRAME_INTERVAL_MS = 250L
  }
}
