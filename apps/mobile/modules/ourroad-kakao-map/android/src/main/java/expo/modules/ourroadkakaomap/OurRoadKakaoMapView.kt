package expo.modules.ourroadkakaomap

import android.annotation.SuppressLint
import android.content.Context
import android.graphics.PointF
import android.os.SystemClock
import android.util.Log
import android.view.MotionEvent
import android.view.View
import com.facebook.react.bridge.LifecycleEventListener
import com.facebook.react.bridge.ReactContext
import com.facebook.react.common.LifecycleState
import com.kakao.vectormap.GestureType
import com.kakao.vectormap.KakaoMap
import com.kakao.vectormap.KakaoMapReadyCallback
import com.kakao.vectormap.KakaoMapSdk
import com.kakao.vectormap.LatLng
import com.kakao.vectormap.MapAuthException
import com.kakao.vectormap.MapGravity
import com.kakao.vectormap.MapLifeCycleCallback
import com.kakao.vectormap.MapType
import com.kakao.vectormap.MapView
import com.kakao.vectormap.camera.CameraPosition
import com.kakao.vectormap.camera.CameraUpdateFactory
import expo.modules.kotlin.AppContext
import expo.modules.kotlin.viewevent.EventDispatcher
import expo.modules.kotlin.views.ExpoView
import org.json.JSONObject
import kotlin.math.cos
import kotlin.math.hypot
import kotlin.math.pow
import kotlin.math.roundToInt

private const val NATIVE_ZOOM_OFFSET = 20
private const val MAP_LOG_TAG = "OurRoadKakaoMap"
private const val DRAG_END_TIMEOUT_MS = 600L
private const val DRAG_HEARTBEAT_MS = 500L
private const val MAP_ATTRIBUTION_MARGIN = 12f

@SuppressLint("ViewConstructor")
class OurRoadKakaoMapView(context: Context, appContext: AppContext) : ExpoView(context, appContext), LifecycleEventListener {
  override val shouldUseAndroidLayout = true
  private val onMapEvent by EventDispatcher<Map<String, String>>()
  private var boot: JSONObject? = null
  private var sdkView: MapView? = null
  private var map: KakaoMap? = null
  private var pendingMap: KakaoMap? = null
  private var overlays: KakaoOverlays? = null
  private val pendingCommands = linkedMapOf<String, JSONObject>()
  private var reactContext: ReactContext? = null
  private var resumed = false
  private var screenActive = true
  private var mapRunning = false
  private var stylePending = false
  private var attributionPending = false
  private var disposed = false
  private var failed = false
  private var dragging = false
  private var touchInProgress = false
  private var lastDragSignalAt = 0L
  private var lastKnownCenter: LatLng? = null
  private var detachedViewport: Viewport? = null
  private var lastLevel = 0
  private var follow: FollowCamera? = null
  private var suspendedFollowKey: Int? = null
  private var cameraRotation = 0.0
  private var paddedCenter: PaddedCenter? = null
  private var scene: JSONObject? = null
  private var tracked: JSONObject? = null
  private var heading: Double? = null
  private var satellite = false
  private var padding = Insets()
  private var bottomOverlayInset: Double? = null
  private val dragEndWatchdog = Runnable { endActiveDrag() }

  private data class Insets(val left: Int = 0, val top: Int = 0, val right: Int = 0, val bottom: Int = 0)
  private data class FollowCamera(
    val position: LatLng,
    val insetTop: Int,
    val insetBottom: Int,
    val recenterKey: Int,
    val allowPan: Boolean,
    val rotation: Double,
  )
  private data class PaddedCenter(val position: LatLng, val padding: Insets)
  private data class Viewport(val position: LatLng, val zoom: Int, val rotation: Double)

  internal fun configure(json: String) {
    val value = JSONObject(json)
    val styleChanged = boot?.optJSONObject("style")?.toString() != value.optJSONObject("style")?.toString()
    boot = value
    if (styleChanged) {
      if (mapRunning) overlays?.setStyle(value.optJSONObject("style")) else stylePending = true
    }
    post { startIfNeeded() }
  }

  internal fun setBottomOverlayInset(inset: Double?) {
    val next = inset?.takeIf { it.isFinite() }?.coerceIn(0.0, 2400.0)
    if (bottomOverlayInset == next) return
    bottomOverlayInset = next
    if (mapRunning) map?.let { moveAttribution(it, next ?: 0.0) }
    else attributionPending = true
  }

  internal fun setActive(active: Boolean) {
    if (screenActive == active) return
    screenActive = active
    syncMapLifecycle()
  }

  internal fun dispose() {
    disposed = true
    detachedViewport = null
    detachReactContext()
    finishMap()
  }

  override fun onAttachedToWindow() {
    super.onAttachedToWindow()
    if (disposed) return
    failed = false
    reactContext = appContext.reactContext as? ReactContext
    resumed = reactContext?.lifecycleState == LifecycleState.RESUMED
    reactContext?.addLifecycleEventListener(this)
    post { startIfNeeded() }
  }

  override fun onDetachedFromWindow() {
    if (!disposed) captureViewport()?.let { detachedViewport = it }
    detachReactContext()
    finishMap()
    super.onDetachedFromWindow()
  }

  override fun onHostResume() {
    resumed = true
    syncMapLifecycle(forwardHostResume = true)
  }

  override fun onHostPause() {
    resumed = false
    syncMapLifecycle()
  }

  override fun onHostDestroy() {
    resumed = false
    if (!disposed) captureViewport()?.let { detachedViewport = it }
    finishMap()
  }

  private fun detachReactContext() {
    reactContext?.removeLifecycleEventListener(this)
    reactContext = null
    resumed = false
  }

  private fun syncMapLifecycle(forwardHostResume: Boolean = false) {
    val view = sdkView
    val shouldRun = isAttachedToWindow && resumed && screenActive && !disposed && !failed
    if (!shouldRun) {
      touchInProgress = false
      if (view != null && mapRunning) {
        endActiveDrag()
        mapRunning = false
        view.visibility = View.INVISIBLE
        try { view.pause() } catch (_: RuntimeException) { fail("MAP_ERROR") }
      }
      return
    }
    if (width <= 0 || height <= 0) return
    if (view == null) {
      startIfNeeded()
      return
    }
    if (mapRunning && !forwardHostResume) return
    try {
      mapRunning = true
      view.visibility = View.VISIBLE
      view.resume()
      val pending = pendingMap
      pendingMap = null
      if (pending != null) completeMapReady(pending)
      else map?.let { current ->
        if (stylePending) overlays?.setStyle(boot?.optJSONObject("style"))
        if (attributionPending) moveAttribution(current, bottomOverlayInset ?: 0.0)
        stylePending = false
        attributionPending = false
        flushCommands()
      }
    } catch (_: RuntimeException) {
      fail("MAP_ERROR")
    }
  }

  private fun startIfNeeded() {
    val options = boot ?: return
    if (!isAttachedToWindow || !resumed || !screenActive || disposed || failed || sdkView != null) return
    if (width <= 0 || height <= 0) return
    if (!supportsKakaoMaps()) return fail("SDK_UNSUPPORTED")
    val key = kakaoMapsKey(context) ?: return fail("NO_KEY")
    val viewport = detachedViewport
    try {
      if (!KakaoMapSdk.isInitialized()) KakaoMapSdk.init(context.applicationContext, key)
      val view = MapView(context)
      sdkView = view
      mapRunning = true
      addView(view, LayoutParams(LayoutParams.MATCH_PARENT, LayoutParams.MATCH_PARENT))
      view.start(object : MapLifeCycleCallback() {
        override fun onMapDestroy() {
          post { if (sdkView === view) fail("MAP_ERROR") }
        }

        override fun onMapError(error: Exception) {
          val code = (error as? MapAuthException)?.errorCode
          post { if (sdkView === view) fail(if (code == null) "MAP_ERROR" else "MAP_AUTH_$code") }
        }
      }, object : KakaoMapReadyCallback() {
        override fun getPosition(): LatLng =
          viewport?.position ?: initialCenter(options)

        override fun getZoomLevel(): Int = viewport?.zoom ?: nativeLevel(options.optInt("level", 3))

        override fun onMapReady(ready: KakaoMap) {
          post {
            if (sdkView !== view) return@post
            if (mapRunning) completeMapReady(ready) else pendingMap = ready
          }
        }
      })
    } catch (_: Exception) {
      fail("SDK_LOAD_FAILED")
    } catch (_: LinkageError) {
      fail("SDK_LOAD_FAILED")
    }
  }

  private fun completeMapReady(ready: KakaoMap) {
    try { mapReady(ready) } catch (_: RuntimeException) { fail("MAP_ERROR") }
  }

  private fun mapReady(ready: KakaoMap) {
    map = ready
    val options = boot ?: return
    val viewport = detachedViewport
    lastKnownCenter = ready.cameraPosition?.position ?: viewport?.position ?: initialCenter(options)
    detachedViewport = null
    ready.cameraMaxLevel = nativeLevel(options.optInt("minLevel", 1)).coerceIn(ready.minZoomLevel, ready.maxZoomLevel)
    ready.cameraMinLevel = nativeLevel(options.optInt("maxLevel", 14)).coerceIn(ready.minZoomLevel, ready.cameraMaxLevel)
    ready.setGestureEnable(GestureType.Rotate, false)
    ready.setGestureEnable(GestureType.Tilt, false)

    val renderer = KakaoOverlays(ready, options.optJSONObject("style"))
    overlays = renderer
    stylePending = false
    attributionPending = false
    scene?.let(renderer::setScene)
    renderer.setTracked(tracked)
    renderer.setHeading(heading)
    renderer.refreshHazards(ready.zoomLevel)
    bottomOverlayInset?.let { moveAttribution(ready, it) }
    if (satellite) ready.changeMapType(MapType.SKYVIEW)
    val following = follow
    if (following != null) {
      setPanEnabled(ready, following.allowPan)
      applyFollow(ready, following, recenter = true)
    } else if (viewport != null && viewport.rotation != 0.0) {
      moveCamera(ready, viewport.position, viewport.zoom, viewport.rotation)
    }

    ready.setOnLabelClickListener { current, _, label ->
      val press = label.tag as? OverlayPress ?: return@setOnLabelClickListener false
      post { if (mapRunning && map === current) emit(press.type, "id" to press.id) }
      true
    }
    ready.setOnMapClickListener { current, point, screen, _ ->
      post { if (mapRunning && map === current) onMapClicked(current, point, screen) }
    }
    ready.setOnCameraMoveStartListener { current, gesture ->
      val pan = gesture == GestureType.Pan || gesture == GestureType.LongTapAndDrag
      val rotation = gesture == GestureType.Rotate || gesture == GestureType.RotateZoom
      if (!pan && !rotation) return@setOnCameraMoveStartListener
      post {
        val manualRotation = rotation && follow?.allowPan == true
        if (mapRunning && map === current && !dragging && (pan || manualRotation)) {
          paddedCenter = null
          dragging = true
          follow?.takeIf { it.allowPan }?.let {
            suspendedFollowKey = it.recenterKey
            stopFollow(current)
          }
          if (boot?.optBoolean("reportDragStart") == true) {
            lastDragSignalAt = SystemClock.uptimeMillis()
            emit("dragStart")
          }
        }
      }
    }
    ready.setOnCameraMoveEndListener { current, position, gesture ->
      post {
        if (mapRunning && map === current) onCameraIdle(position, gesture)
      }
    }
    flushCommands()
    lastLevel = webLevel(ready.zoomLevel)
    emit("ready", "level" to lastLevel)
  }

  private fun onCameraIdle(position: CameraPosition, gesture: GestureType) {
    val center = position.position
    val nativeZoom = position.zoomLevel
    if (follow == null && gesture != GestureType.Unknown && position.rotationAngle.isFinite()) {
      cameraRotation = Math.IEEEremainder(position.rotationAngle, Math.PI * 2)
    }
    if (center != null) lastKnownCenter = center
    val level = webLevel(nativeZoom)
    if (level != lastLevel) {
      lastLevel = level
      overlays?.refreshHazards(nativeZoom)
      emit("level", "level" to level)
    }
    if (gesture != GestureType.Unknown && !touchInProgress) {
      removeCallbacks(dragEndWatchdog)
      endDrag(center)
    }
  }

  override fun dispatchTouchEvent(event: MotionEvent): Boolean {
    if (!mapRunning) return false
    val action = event.actionMasked
    if (action == MotionEvent.ACTION_DOWN) removeCallbacks(dragEndWatchdog)
    val handled = super.dispatchTouchEvent(event)
    if (action == MotionEvent.ACTION_DOWN) touchInProgress = handled
    if (action == MotionEvent.ACTION_UP || action == MotionEvent.ACTION_CANCEL) {
      touchInProgress = false
      removeCallbacks(dragEndWatchdog)
      if (map != null) postDelayed(dragEndWatchdog, DRAG_END_TIMEOUT_MS)
    }
    if (action == MotionEvent.ACTION_MOVE && handled && dragging && touchInProgress &&
      event.eventTime - lastDragSignalAt >= DRAG_HEARTBEAT_MS &&
      boot?.optBoolean("reportDragStart") == true && boot?.optBoolean("reportDragEnd") == true
    ) {
      lastDragSignalAt = event.eventTime
      emit("dragStart")
    }
    return handled
  }

  private fun endActiveDrag() {
    removeCallbacks(dragEndWatchdog)
    if (!dragging) return
    val center = runCatching { map?.cameraPosition?.position }.getOrNull()
    endDrag(center)
  }

  private fun endDrag(center: LatLng?) {
    if (!dragging) return
    dragging = false
    if (boot?.optBoolean("reportDragEnd") == true) {
      val position = center ?: lastKnownCenter ?: initialCenter(boot)
      lastKnownCenter = position
      emit("dragEnd", "lat" to position.latitude, "lng" to position.longitude)
    }
  }

  private fun initialCenter(options: JSONObject?): LatLng =
    options?.optJSONObject("center")?.coordinate() ?: LatLng.from(37.2658, 127.0)

  private fun moveAttribution(current: KakaoMap, inset: Double) {
    val margin = MAP_ATTRIBUTION_MARGIN
    val density = resources.displayMetrics.density
    val maxOffset = ((height - padding.bottom) / density - margin * 2).coerceAtLeast(margin)
    val bottom = ((inset.toFloat() - padding.bottom / density).coerceAtLeast(0f) + margin).coerceAtMost(maxOffset)
    current.logo?.setPosition(MapGravity.BOTTOM or MapGravity.RIGHT, margin, bottom)
    current.scaleBar?.setPosition(MapGravity.BOTTOM or MapGravity.LEFT, margin, bottom)
  }

  internal fun command(json: String) {
    if (disposed || failed) return
    val command = JSONObject(json)
    if (!mapRunning || map == null) {
      val key = when (val type = command.optString("type")) {
        "setCenter", "setFollowCamera", "fitTo" -> "camera"
        "setScene", "setTrackedMarker", "setHeading", "setSatellite" -> type
        else -> return
      }
      pendingCommands.remove(key)
      pendingCommands[key] = command
      return
    }
    execute(command)
  }

  private fun flushCommands() {
    val commands = pendingCommands.values.toList()
    pendingCommands.clear()
    commands.forEach(::execute)
  }

  private fun execute(command: JSONObject) {
    val current = map
    when (command.optString("type")) {
      "setScene" -> command.optJSONObject("scene")?.let {
        scene = it
        overlays?.setScene(it)
      }
      "setTrackedMarker" -> {
        tracked = command.optJSONObject("marker")
        overlays?.setTracked(tracked)
      }
      "setHeading" -> updateHeading(command.optDouble("heading").takeIf(Double::isFinite))
      "setSatellite" -> {
        val next = command.optBoolean("on")
        if (next != satellite) {
          satellite = next
          current?.changeMapType(if (satellite) MapType.SKYVIEW else MapType.NORMAL)
        }
      }
      "setCenter" -> if (current != null) command.optJSONObject("center")?.coordinate()?.let {
        stopFollow(current)
        paddedCenter = command.optJSONObject("padding")?.let { padding -> PaddedCenter(it, readPadding(padding)) }
        moveCenter(current, it, paddedCenter?.padding ?: Insets())
      }
      "setFollowCamera" -> command.optJSONObject("camera")?.let { setFollow(current, it) }
      "fitTo" -> if (current != null) fit(current, command)
      "zoomIn" -> if (current != null) zoom(current, 1)
      "zoomOut" -> if (current != null) zoom(current, -1)
    }
  }

  private fun fit(current: KakaoMap, command: JSONObject) {
    val points = command.optJSONArray("points").coordinates()
    if (points.isEmpty()) return
    paddedCenter = null
    stopFollow(current)
    if (points.size == 1) {
      moveCenter(current, points[0], Insets())
      return
    }
    if (cameraRotation != 0.0) {
      current.moveCamera(CameraUpdateFactory.rotateTo(0.0))
      cameraRotation = 0.0
    }
    setPadding(current, readPadding(command.optJSONObject("padding")))
    current.moveCamera(CameraUpdateFactory.fitMapPoints(points.toTypedArray(), 0, current.cameraMaxLevel))
  }

  private fun readPadding(options: JSONObject?): Insets =
    Insets(dp(options, "left"), dp(options, "top"), dp(options, "right"), dp(options, "bottom"))

  private fun moveCenter(current: KakaoMap, position: LatLng, padding: Insets) {
    setPadding(current, padding)
    moveCamera(current, position, zoom = null, rotation = 0.0)
  }

  private fun zoom(current: KakaoMap, delta: Int) {
    val zoom = (current.zoomLevel + delta).coerceIn(current.cameraMinLevel, current.cameraMaxLevel)
    val target = follow?.position
    current.moveCamera(if (target == null) CameraUpdateFactory.zoomTo(zoom) else CameraUpdateFactory.newCenterPosition(target, zoom))
  }

  private fun applyFollow(current: KakaoMap, request: FollowCamera, recenter: Boolean) {
    val top = dp(request.insetTop)
    val bottom = dp(request.insetBottom)
    val visible = (height - top - bottom).coerceAtLeast(0)
    setPadding(current, Insets(top = top + visible / 3, bottom = bottom))
    val zoom = if (recenter) nativeLevel(boot?.optInt("level", 3) ?: 3)
      .coerceIn(current.cameraMinLevel, current.cameraMaxLevel) else null
    moveCamera(current, request.position, zoom, request.rotation)
  }

  private fun moveCamera(current: KakaoMap, position: LatLng, zoom: Int?, rotation: Double) {
    val update = when {
      cameraRotation != rotation -> CameraUpdateFactory.newCameraPosition(CameraPosition.from(CameraPosition.Builder()
        .setPosition(position).setZoomLevel(zoom ?: current.zoomLevel).setRotationAngle(rotation)))
      zoom != null -> CameraUpdateFactory.newCenterPosition(position, zoom)
      else -> CameraUpdateFactory.newCenterPosition(position)
    }
    current.moveCamera(update)
    cameraRotation = rotation
  }

  private fun setFollow(current: KakaoMap?, options: JSONObject) {
    val position = options.optJSONObject("center")?.coordinate() ?: return
    // CameraPosition uses the camera's bearing clockwise from north, in radians.
    val bearing = options.optDouble("cameraHeading").takeIf(Double::isFinite)
    val rotation = bearing?.let { Math.toRadians(Math.IEEEremainder(it, 360.0)) } ?: 0.0
    val next = FollowCamera(position, options.optInt("insetTop"), options.optInt("insetBottom"),
      options.optInt("recenterKey"), options.optBoolean("allowPan"), rotation)
    // Ignore tracking updates still in flight when the user moved the map.
    if (next.allowPan && next.recenterKey == suspendedFollowKey) return
    // Walking guidance updates the location beam and camera in one bridge command.
    if (tracked != null) updateHeading(bearing)
    suspendedFollowKey = null
    val previous = follow
    paddedCenter = null
    follow = next
    if (current != null) {
      if (previous?.allowPan != next.allowPan) setPanEnabled(current, next.allowPan)
      applyFollow(current, next, recenter = previous?.recenterKey != next.recenterKey)
    }
  }

  private fun updateHeading(next: Double?) {
    if (heading == next) return
    heading = next
    overlays?.setHeading(next)
  }

  private fun stopFollow(current: KakaoMap) {
    val previous = follow ?: return
    follow = null
    if (!previous.allowPan) setPanEnabled(current, true)
  }

  private fun setPanEnabled(current: KakaoMap, enabled: Boolean) {
    current.setGestureEnable(GestureType.Pan, enabled)
    current.setGestureEnable(GestureType.LongTapAndDrag, enabled)
  }

  private fun setPadding(current: KakaoMap, requested: Insets) {
    val xScale = minOf(1.0, (width - 2).coerceAtLeast(0).toDouble() / (requested.left + requested.right).coerceAtLeast(1))
    val yScale = minOf(1.0, (height - 2).coerceAtLeast(0).toDouble() / (requested.top + requested.bottom).coerceAtLeast(1))
    val next = Insets((requested.left * xScale).toInt(), (requested.top * yScale).toInt(),
      (requested.right * xScale).toInt(), (requested.bottom * yScale).toInt())
    if (next == padding) return
    padding = next
    current.setPadding(next.left, next.top, next.right, next.bottom)
    bottomOverlayInset?.let { moveAttribution(current, it) }
  }

  override fun onSizeChanged(w: Int, h: Int, oldw: Int, oldh: Int) {
    super.onSizeChanged(w, h, oldw, oldh)
    if (w == 0 || h == 0) return
    val current = map
    if (current == null || !mapRunning) {
      post { syncMapLifecycle() }
      return
    }
    bottomOverlayInset?.let { moveAttribution(current, it) }
    if (dragging) return
    val following = follow
    val focused = paddedCenter
    if (following != null) {
      post { if (mapRunning && map === current && follow === following) applyFollow(current, following, recenter = false) }
    } else if (focused != null) {
      post {
        if (mapRunning && map === current && paddedCenter === focused && !dragging) moveCenter(current, focused.position, focused.padding)
      }
    } else if (oldw > 0 && oldh > 0 && boot?.optBoolean("keepScreenPositionOnResize") == true) {
      val center = current.cameraPosition?.position ?: return
      post {
        if (mapRunning && map === current && follow == null && paddedCenter == null && !dragging) {
          val point = current.toScreenPoint(center) ?: return@post
          val shifted = current.fromScreenPoint(point.x + (w - oldw) / 2, point.y + (h - oldh) / 2) ?: return@post
          current.moveCamera(CameraUpdateFactory.newCenterPosition(shifted))
        }
      }
    }
  }

  private fun onMapClicked(current: KakaoMap, point: LatLng, screen: PointF) {
    val density = resources.displayMetrics.density
    val sampleWidth = (32 * density).roundToInt().coerceAtLeast(1)
    val sampleOffset = if (screen.x + sampleWidth < width) sampleWidth else -sampleWidth
    val sample = current.fromScreenPoint(screen.x.roundToInt() + sampleOffset, screen.y.roundToInt())
    val latRadians = Math.toRadians(point.latitude)
    val measured = sample?.let {
      hypot((it.latitude - point.latitude) * 110574.0, (it.longitude - point.longitude) * 111320.0 * cos(latRadians)) / 32.0
    }
    val metersPerPixel = measured?.takeIf { it.isFinite() && it > 0 } ?: 2.0.pow(webLevel(current.zoomLevel) - 3)
    val route = overlays?.routeNear(point, metersPerPixel * 12.0)
    if (route != null) emit("route", "id" to route)
    else if (boot?.optBoolean("reportMapPress") == true) {
      emit("mapPress", "lat" to point.latitude, "lng" to point.longitude, "metersPerPixel" to metersPerPixel)
    }
  }

  private fun dp(value: Int): Int = (value.coerceIn(0, 2400) * resources.displayMetrics.density).roundToInt()
  private fun dp(options: JSONObject?, key: String): Int = dp(options?.optInt(key, 48) ?: 48)
  private fun nativeLevel(level: Int): Int = NATIVE_ZOOM_OFFSET - level.coerceIn(1, 14)
  private fun webLevel(level: Int): Int = (NATIVE_ZOOM_OFFSET - level).coerceIn(1, 14)

  private fun emit(type: String, vararg fields: Pair<String, Any>) = onMapEvent(mapOf("data" to eventJson(type, *fields)))

  private fun captureViewport(): Viewport? {
    val current = map ?: return null
    val camera = runCatching { current.cameraPosition }.getOrNull()
    camera?.position?.let {
      val rotation = camera.rotationAngle.takeIf(Double::isFinite)
        ?.let { angle -> Math.IEEEremainder(angle, Math.PI * 2) } ?: cameraRotation
      return Viewport(it, camera.zoomLevel, rotation)
    }
    val center = lastKnownCenter ?: return null
    return Viewport(center, nativeLevel(lastLevel), cameraRotation)
  }

  private fun fail(reason: String) {
    Log.w(MAP_LOG_TAG, "Kakao map failed: $reason")
    val viewport = captureViewport() ?: detachedViewport
    detachedViewport = null
    failed = true
    finishMap()
    if (viewport == null) emit("error", "reason" to reason)
    else emit("error", "reason" to reason, "lat" to viewport.position.latitude,
      "lng" to viewport.position.longitude, "level" to webLevel(viewport.zoom))
  }

  private fun finishMap() {
    endActiveDrag()
    touchInProgress = false
    mapRunning = false
    pendingMap = null
    pendingCommands.clear()
    val view = sdkView ?: return
    sdkView = null
    map = null
    overlays?.clearLiveBusLabels()
    overlays = null
    lastKnownCenter = null
    padding = Insets()
    paddedCenter = null
    cameraRotation = 0.0
    try {
      view.finish()
    } catch (_: RuntimeException) {
      // The SDK can already be stopped when initialization fails or the activity closes.
    } finally {
      removeView(view)
    }
  }
}
