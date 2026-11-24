package expo.modules.ourroadkakaomap

import android.content.Context
import android.content.pm.PackageManager
import android.os.Build
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition

private const val MAP_KEY_METADATA = "life.ourroad.KAKAO_MAP_NATIVE_APP_KEY"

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
  override fun definition() = ModuleDefinition {
    Name("OurRoadKakaoMap")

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
