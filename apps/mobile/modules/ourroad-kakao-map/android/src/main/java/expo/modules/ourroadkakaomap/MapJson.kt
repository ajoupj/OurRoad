package expo.modules.ourroadkakaomap

import android.graphics.Color
import com.kakao.vectormap.LatLng
import org.json.JSONArray
import org.json.JSONObject

internal fun JSONObject.coordinate(): LatLng? {
  val lat = optDouble("lat")
  val lng = optDouble("lng")
  return if (lat in -90.0..90.0 && lng in -180.0..180.0) LatLng.from(lat, lng) else null
}

internal fun JSONArray?.coordinates(): List<LatLng> = mapElements { optJSONObject(it)?.coordinate() }

internal fun JSONArray?.objects(): List<JSONObject> = mapElements { optJSONObject(it) }

internal inline fun <T : Any> JSONArray?.mapElements(transform: JSONArray.(Int) -> T?): List<T> =
  if (this == null) emptyList() else (0 until length()).mapNotNull { transform(it) }

internal fun JSONObject?.color(key: String, fallback: Int): Int = try {
  if (this == null) fallback else Color.parseColor(optString(key))
} catch (_: IllegalArgumentException) {
  fallback
}

internal fun JSONObject?.routeColor(item: JSONObject): Int? {
  val candidate = item.optInt("candidateRank") - 1
  val color = this?.optJSONArray("routeCandidateColors")?.optString(candidate)?.takeIf(String::isNotEmpty)
    ?: this?.optJSONObject("routeProfileColors")?.optString(item.optString("profile"))?.takeIf(String::isNotEmpty)
  return color?.let { runCatching { Color.parseColor(it) }.getOrNull() }
}

internal fun eventJson(type: String, vararg fields: Pair<String, Any>): String =
  JSONObject().put("type", type).apply { fields.forEach { (key, value) -> put(key, value) } }.toString()
