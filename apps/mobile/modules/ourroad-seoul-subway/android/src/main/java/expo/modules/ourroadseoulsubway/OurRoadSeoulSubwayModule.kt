package expo.modules.ourroadseoulsubway

import android.content.Context
import android.content.pm.PackageManager
import android.os.Build
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition

private const val SUBWAY_API_KEY_METADATA = "life.ourroad.SEOUL_SUBWAY_API_KEY"

class OurRoadSeoulSubwayModule : Module() {
  override fun definition() = ModuleDefinition {
    Name("OurRoadSeoulSubway")

    Function("getApiKey") {
      appContext.reactContext?.applicationContext?.let(::readApiKey)
    }
  }
}

@Suppress("DEPRECATION")
private fun readApiKey(context: Context): String? = try {
  val manager = context.packageManager
  val app = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
    val flags = PackageManager.ApplicationInfoFlags.of(PackageManager.GET_META_DATA.toLong())
    manager.getApplicationInfo(context.packageName, flags)
  } else {
    manager.getApplicationInfo(context.packageName, PackageManager.GET_META_DATA)
  }
  app.metaData?.getString(SUBWAY_API_KEY_METADATA)?.trim()?.takeIf { it.isNotEmpty() }
} catch (_: PackageManager.NameNotFoundException) {
  null
}
