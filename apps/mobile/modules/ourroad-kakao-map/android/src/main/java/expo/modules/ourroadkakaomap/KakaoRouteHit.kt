package expo.modules.ourroadkakaomap

import com.kakao.vectormap.LatLng
import kotlin.math.cos
import org.json.JSONArray

private const val METRES_PER_DEGREE = 111_195.0

internal fun findRouteNear(routes: JSONArray?, point: LatLng, radiusMetres: Double): String? {
  if (!radiusMetres.isFinite() || radiusMetres < 0.0 ||
    point.latitude !in -90.0..90.0 || point.longitude !in -180.0..180.0
  ) return null

  val metresPerLongitude = METRES_PER_DEGREE * cos(Math.toRadians(point.latitude))
  var nearestId: String? = null
  var nearestSquared = radiusMetres * radiusMetres
  var selectedId: String? = null
  var selectedSquared = Double.POSITIVE_INFINITY

  for (route in routes.objects()) {
    val id = (route.opt("id") as? String)?.takeIf { it.isNotBlank() } ?: continue
    val path = route.optJSONArray("path") ?: continue
    val selected = route.optBoolean("selected")
    var previous: LatLng? = null

    for (index in 0 until path.length()) {
      val current = path.optJSONObject(index)?.coordinate()
      val start = previous
      previous = current
      if (start == null || current == null) continue

      val distance = segmentDistanceSquared(point, start, current, metresPerLongitude)
      if (!distance.isFinite()) continue
      if (selected && distance <= radiusMetres * radiusMetres && distance < selectedSquared) {
        selectedId = id
        selectedSquared = distance
      }
      if (distance < nearestSquared || (nearestId == null && distance == nearestSquared)) {
        nearestId = id
        nearestSquared = distance
      }
    }
  }
  // The caller's hit radius is 12 screen pixels. Keep the selected route on overlapping segments.
  return if (selectedId != null && kotlin.math.sqrt(selectedSquared) <= kotlin.math.sqrt(nearestSquared) + radiusMetres / 6) selectedId else nearestId
}

private fun segmentDistanceSquared(
  point: LatLng,
  start: LatLng,
  end: LatLng,
  metresPerLongitude: Double
): Double {
  val startX = shortestLongitudeDelta(start.longitude - point.longitude) * metresPerLongitude
  val startY = (start.latitude - point.latitude) * METRES_PER_DEGREE
  val segmentX = shortestLongitudeDelta(end.longitude - start.longitude) * metresPerLongitude
  val segmentY = (end.latitude - start.latitude) * METRES_PER_DEGREE
  val lengthSquared = segmentX * segmentX + segmentY * segmentY
  if (lengthSquared == 0.0) return Double.POSITIVE_INFINITY

  val fraction = (-(startX * segmentX + startY * segmentY) / lengthSquared).coerceIn(0.0, 1.0)
  val nearestX = startX + fraction * segmentX
  val nearestY = startY + fraction * segmentY
  return nearestX * nearestX + nearestY * nearestY
}

private fun shortestLongitudeDelta(delta: Double): Double = when {
  delta > 180.0 -> delta - 360.0
  delta < -180.0 -> delta + 360.0
  else -> delta
}
