package expo.modules.ourroadkakaomap

import android.graphics.Bitmap
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.Paint
import com.kakao.vectormap.KakaoMap
import com.kakao.vectormap.LatLng
import com.kakao.vectormap.route.RouteLine
import com.kakao.vectormap.route.RouteLineOptions
import com.kakao.vectormap.route.RouteLinePattern
import com.kakao.vectormap.route.RouteLineSegment
import com.kakao.vectormap.route.RouteLineStyle
import com.kakao.vectormap.shape.LatLngVertex
import com.kakao.vectormap.shape.MapPoints
import com.kakao.vectormap.shape.Polygon
import com.kakao.vectormap.shape.PolygonOptions
import com.kakao.vectormap.shape.PolygonStyle
import com.kakao.vectormap.shape.ShapeLayerOptions
import org.json.JSONObject
import kotlin.math.roundToInt

internal class KakaoGeometry(map: KakaoMap) {
  private data class LineKey(val group: String, val id: String)
  private enum class Pattern { DASH, DOT }
  private data class Stroke(
    val width: Float,
    val color: Int,
    val outlineWidth: Float,
    val outlineColor: Int,
    val pattern: Pattern? = null,
  )
  private data class Line(val paths: List<List<LatLng>>, val stroke: Stroke, val order: Int)
  private data class RenderedLine(val value: Line, val handle: RouteLine)
  private data class Area(val rings: List<List<LatLng>>, val fill: Int, val outline: Int, val outlineWidth: Float)
  private data class RenderedArea(val value: Area, val handle: Polygon)

  private val lineLayer = map.routeLineManager?.addLayer("ourroad-lines")
  private val areaLayer = map.shapeManager?.addLayer(ShapeLayerOptions.from("ourroad-areas", 0))
  private val lines = mutableMapOf<LineKey, RenderedLine>()
  private val areas = mutableMapOf<String, RenderedArea>()
  private val linePatterns = mutableMapOf<Stroke, RouteLinePattern>()

  fun render(scene: JSONObject, style: JSONObject?) {
    val nextAreas = buildMap {
      for (area in scene.optJSONArray("areas").objects()) {
        val rings = area.optJSONArray("rings").mapElements { optJSONArray(it).coordinates().takeIf { ring -> ring.size >= 3 } }
        if (rings.isEmpty()) continue
        val theme = style?.optJSONObject("area")?.optJSONObject(area.optString("kind"))
        val defaultColor = if (area.optString("kind") == "ACCIDENT") 0xffb42318.toInt() else 0xff007c73.toInt()
        val fill = theme.color("fill", defaultColor)
        val alpha = (255.0 * (theme?.optDouble("fillOpacity", 0.12) ?: 0.12)).roundToInt().coerceIn(0, 255)
        put(area.optString("id"), Area(rings, (fill and 0x00ffffff) or (alpha shl 24), theme.color("stroke", defaultColor), width(theme, "weight", 2f)))
      }
    }
    for (id in areas.keys - nextAreas.keys) areas.remove(id)?.handle?.remove()
    for ((id, area) in nextAreas) {
      if (areas[id]?.value == area) continue
      areas.remove(id)?.handle?.remove()
      val points = MapPoints.fromLatLng(area.rings[0])
      if (area.rings.size > 1) {
        points.setHolePoints(*area.rings.drop(1).map { LatLngVertex.from(it) }.toTypedArray())
      }
      val polygon = areaLayer?.addPolygon(PolygonOptions.from(points, PolygonStyle.from(area.fill, area.outlineWidth, area.outline)))
      if (polygon != null) areas[id] = RenderedArea(area, polygon)
    }

    val next = sceneLines(scene, style)
    for (key in lines.keys - next.keys) lines.remove(key)?.handle?.remove()
    for ((key, line) in next) {
      val previous = lines[key]
      if (previous?.value == line) continue
      val stroke = nativeStroke(line.stroke)
      val segments = line.paths.map { RouteLineSegment.from(it, stroke) }
      if (previous == null) {
        val handle = lineLayer?.addRouteLine(RouteLineOptions.from(segments).setZOrder(line.order))
        if (handle != null) lines[key] = RenderedLine(line, handle)
      } else {
        if (previous.value.order != line.order) previous.handle.setZOrder(line.order)
        previous.handle.changeSegments(segments)
        lines[key] = RenderedLine(line, previous.handle)
      }
    }
  }

  private fun sceneLines(scene: JSONObject, style: JSONObject?): Map<LineKey, Line> = buildMap {
    for (item in scene.optJSONArray("envLines").objects()) {
      val path = item.optJSONArray("path").coordinates()
      if (path.size < 2) continue
      val env = style?.optJSONObject("env")
      val ramp = env?.optJSONArray(item.optString("ramp"))
      val step = item.optInt("step").coerceIn(0, 4)
      val color = ramp?.optString(step)?.let { runCatching { Color.parseColor(it) }.getOrNull() } ?: 0xff4e805f.toInt()
      val stroke = Stroke(width(env, "weight", 6f), color, 0f, Color.TRANSPARENT)
      put(LineKey("env", item.optString("id")), Line(listOf(path), stroke, 1))
    }
    for (item in scene.optJSONArray("segments").objects()) {
      val paths = item.optJSONArray("paths").mapElements { optJSONArray(it).coordinates().takeIf { path -> path.size >= 2 } }
      if (paths.isEmpty()) continue
      val theme = style?.optJSONObject("vuln")?.optJSONObject(item.optString("level"))
      put(LineKey("segments", item.optString("id")), Line(paths, stroke(theme, 0xff718096.toInt()), 2))
    }
    for (item in scene.optJSONArray("routes").objects()) {
      val path = item.optJSONArray("path").coordinates()
      if (path.size < 2) continue
      val selected = item.optBoolean("selected")
      val theme = style?.optJSONObject(if (selected) "route" else "alternative")
      val fallback = if (selected) 0xff2563eb.toInt() else 0xff607eae.toInt()
      val routeStroke = stroke(theme, fallback, style.routeColor(item))
      put(LineKey("routes", item.optString("id")), Line(listOf(path), routeStroke, if (selected) 4 else 3))
    }
    for ((group, order) in listOf("unverified" to 5, "hot" to 9, "blocked" to 10)) {
      val fallback = if (group == "unverified") 0xff2563eb.toInt() else 0xffb42318.toInt()
      val stroke = stroke(style?.optJSONObject(group), fallback)
      for (item in scene.optJSONArray(group).objects()) {
        val path = item.optJSONArray("path").coordinates()
        if (path.size < 2) continue
        val profileColor = if (group == "unverified") style.routeColor(item) else null
        val spanStroke = if (profileColor == null) stroke else stroke.copy(color = profileColor)
        put(LineKey(group, item.optString("id")), Line(listOf(path), spanStroke, order))
      }
    }
    val conditions = style?.optJSONObject("routeConditions")
    for (item in scene.optJSONArray("routeConditions").objects()) {
      val path = item.optJSONArray("path").coordinates()
      if (path.size < 2) continue
      val kind = item.optString("kind")
      val theme = conditions?.optJSONObject(kind) ?: continue
      val order = when (kind) {
        "GREEN" -> 6
        "SHADE" -> 7
        "CROSSING" -> 8
        else -> continue
      }
      val pattern = when (theme.optString("dash")) {
        "shortdash" -> Pattern.DASH
        "shortdot" -> Pattern.DOT
        else -> null
      }
      val stroke = stroke(theme, Color.TRANSPARENT).copy(pattern = pattern)
      put(LineKey("routeConditions", item.optString("id")), Line(listOf(path), stroke, order))
    }
  }

  private fun nativeStroke(stroke: Stroke): RouteLineStyle {
    val kind = stroke.pattern
      ?: return RouteLineStyle.from(stroke.width, stroke.color, stroke.outlineWidth, stroke.outlineColor)
    val pattern = linePatterns.getOrPut(stroke) {
      val diameter = stroke.width.roundToInt().coerceAtLeast(1)
      val bitmap = Bitmap.createBitmap(if (kind == Pattern.DOT) diameter else 6, diameter, Bitmap.Config.ARGB_8888)
      when (kind) {
        Pattern.DASH -> bitmap.eraseColor(stroke.color)
        Pattern.DOT -> {
          val radius = diameter / 2f
          val paint = Paint(Paint.ANTI_ALIAS_FLAG).apply { color = stroke.color }
          Canvas(bitmap).drawCircle(radius, radius, radius, paint)
        }
      }
      RouteLinePattern.from(bitmap, 4f).setPinStart(true)
    }
    val casing = if (stroke.outlineWidth > 0f) stroke.outlineColor else Color.TRANSPARENT
    return RouteLineStyle.from(stroke.width + stroke.outlineWidth * 2f, casing, pattern)
  }

  private fun width(style: JSONObject?, key: String, fallback: Float): Float =
    (style?.optDouble(key, fallback.toDouble()) ?: fallback.toDouble()).toFloat().coerceIn(0f, 32f)

  private fun stroke(style: JSONObject?, fallback: Int, profileColor: Int? = null): Stroke {
    val width = width(style, "weight", 6f)
    val casing = width(style, "casingWeight", width + 4f)
    return Stroke(width, profileColor ?: style.color("color", fallback), ((casing - width) / 2).coerceAtLeast(0f), style.color("casingColor", Color.WHITE))
  }
}
