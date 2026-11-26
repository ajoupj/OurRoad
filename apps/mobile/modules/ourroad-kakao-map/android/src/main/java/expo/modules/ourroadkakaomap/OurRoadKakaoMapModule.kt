package expo.modules.ourroadkakaomap

import android.content.Context
import android.content.pm.PackageManager
import android.hardware.SensorManager
import android.os.Build
import android.os.Handler
import android.os.Looper
import expo.modules.kotlin.Promise
import expo.modules.kotlin.functions.Queues
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition

private const val MAP_KEY_METADATA = "life.ourroad.KAKAO_MAP_NATIVE_APP_KEY"
private const val HEADING_EVENT = "onDeviceHeading"
private const val POSITION_EVENT = "onForegroundPosition"

internal fun supportsKakaoMaps(): Boolean = Build.SUPPORTED_ABIS.any {
  it == "arm64-v8a" || it == "armeabi-v7a"
}

@Suppress("DEPRECATION")
internal fun kakaoMapsKey(context: Context): String? = try {
  context.packageManager.getApplicationInfo(context.packageName, PackageManager.GET_META_DATA)
    .metaData?.getString(MAP_KEY_METADATA)?.trim()?.takeIf { it.isNotEmpty() }
} catch (_: PackageManager.NameNotFoundException) {
  null
}

class OurRoadKakaoMapModule : Module() {
  private val mainHandler = Handler(Looper.getMainLooper())
  private val locationRequests = AndroidLocationRequests(mainHandler)
  private val locationAccuracy = AndroidLocationAccuracy(mainHandler)
  private val locationStream = AndroidLocationStream(mainHandler) { sendEvent(POSITION_EVENT, it) }
  private var observingHeading = false
  private var headingSensor: AndroidHeadingSensor? = null

  private fun startHeading() {
    if (!observingHeading) return
    if (headingSensor == null) {
      val manager = appContext.reactContext?.getSystemService(Context.SENSOR_SERVICE) as? SensorManager
        ?: return
      headingSensor = AndroidHeadingSensor(manager, mainHandler) {
        sendEvent(HEADING_EVENT, mapOf("heading" to it))
      }
    }
    headingSensor?.start()
  }

  override fun definition() = ModuleDefinition {
    Name("OurRoadKakaoMap")
    Events(HEADING_EVENT, POSITION_EVENT)

    OnStartObserving(HEADING_EVENT) {
      mainHandler.post {
        observingHeading = true
        startHeading()
      }
    }
    OnStopObserving(HEADING_EVENT) {
      mainHandler.post {
        observingHeading = false
        headingSensor?.stop()
      }
    }
    OnActivityEntersForeground {
      mainHandler.post {
        locationStream.setForeground(appContext.reactContext, true)
        startHeading()
      }
    }
    OnActivityEntersBackground {
      mainHandler.post {
        headingSensor?.stop()
        locationStream.setForeground(appContext.reactContext, false)
        locationRequests.cancelAll()
      }
    }
    OnDestroy {
      mainHandler.post {
        observingHeading = false
        headingSensor?.stop()
        headingSensor = null
        locationStream.close()
        locationAccuracy.close()
        locationRequests.cancelAll()
      }
    }

    AsyncFunction("getGpsPosition") { id: Int, timeoutMs: Int, promise: Promise ->
      locationRequests.start(appContext.reactContext, id, timeoutMs, AndroidLocationRequests.Source.GPS, promise)
    }.runOnQueue(Queues.MAIN)
    AsyncFunction("getNetworkPosition") { id: Int, timeoutMs: Int, promise: Promise ->
      locationRequests.start(appContext.reactContext, id, timeoutMs, AndroidLocationRequests.Source.NETWORK, promise)
    }.runOnQueue(Queues.MAIN)
    AsyncFunction("cancelGpsPosition") { id: Int -> locationRequests.cancel(id) }.runOnQueue(Queues.MAIN)

    AsyncFunction("startForegroundPositionWatch") { id: Int, intervalMs: Int, distanceM: Double ->
      locationStream.start(appContext.reactContext, id, intervalMs, distanceM)
    }.runOnQueue(Queues.MAIN)
    AsyncFunction("stopForegroundPositionWatch") { id: Int ->
      locationStream.stop(appContext.reactContext, id)
    }.runOnQueue(Queues.MAIN)
    AsyncFunction("getForegroundPositionStatus") { locationStream.status() }.runOnQueue(Queues.MAIN)
    AsyncFunction("resolveLocationAccuracy") { promise: Promise ->
      locationAccuracy.request(appContext.currentActivity) { promise.resolve(it) }
    }.runOnQueue(Queues.MAIN)
    OnActivityResult { _, result ->
      mainHandler.post { locationAccuracy.onActivityResult(result.requestCode, result.resultCode) }
    }

    Function("setHeadingReference") { lat: Double?, lng: Double? ->
      mainHandler.post { headingSensor?.setReference(lat, lng) }
      Unit
    }

    Function("isConfigured") {
      val context = appContext.reactContext
      supportsKakaoMaps() && context != null && kakaoMapsKey(context) != null
    }

    View(OurRoadKakaoMapView::class) {
      Name("OurRoadKakaoMapView")
      Events("onMapEvent")
      Prop("active") { view: OurRoadKakaoMapView, active: Boolean? -> view.setActive(active != false) }
      Prop("bootConfigJson") { view: OurRoadKakaoMapView, json: String -> view.configure(json) }
      Prop("bottomOverlayInset") { view: OurRoadKakaoMapView, inset: Double? -> view.setBottomOverlayInset(inset) }
      OnViewDestroys { view: OurRoadKakaoMapView -> view.dispose() }
      AsyncFunction("command") { view: OurRoadKakaoMapView, json: String -> view.command(json) }
    }
  }
}
