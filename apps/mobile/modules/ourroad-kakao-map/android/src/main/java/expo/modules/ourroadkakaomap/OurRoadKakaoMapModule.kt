package expo.modules.ourroadkakaomap

import android.content.Context
import android.content.pm.PackageManager
import android.hardware.SensorManager
import android.os.Build
import android.os.Handler
import android.os.Looper
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition

private const val MAP_KEY_METADATA = "life.ourroad.KAKAO_MAP_NATIVE_APP_KEY"
private const val HEADING_EVENT = "onDeviceHeading"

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
  private val headingHandler = Handler(Looper.getMainLooper())
  private var observingHeading = false
  private var headingSensor: AndroidHeadingSensor? = null

  private fun startHeading() {
    if (!observingHeading) return
    if (headingSensor == null) {
      val manager = appContext.reactContext?.getSystemService(Context.SENSOR_SERVICE) as? SensorManager
        ?: return
      headingSensor = AndroidHeadingSensor(manager, headingHandler) {
        sendEvent(HEADING_EVENT, mapOf("heading" to it))
      }
    }
    headingSensor?.start()
  }

  override fun definition() = ModuleDefinition {
    Name("OurRoadKakaoMap")
    Events(HEADING_EVENT)

    OnStartObserving(HEADING_EVENT) {
      headingHandler.post {
        observingHeading = true
        startHeading()
      }
    }
    OnStopObserving(HEADING_EVENT) {
      headingHandler.post {
        observingHeading = false
        headingSensor?.stop()
      }
    }
    OnActivityEntersForeground { headingHandler.post { startHeading() } }
    OnActivityEntersBackground { headingHandler.post { headingSensor?.stop() } }
    OnDestroy {
      headingHandler.post {
        observingHeading = false
        headingSensor?.stop()
        headingSensor = null
      }
    }

    Function("setHeadingReference") { lat: Double?, lng: Double? ->
      headingHandler.post { headingSensor?.setReference(lat, lng) }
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
