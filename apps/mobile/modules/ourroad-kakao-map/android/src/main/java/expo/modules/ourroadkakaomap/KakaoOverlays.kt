package expo.modules.ourroadkakaomap

import android.animation.ValueAnimator
import android.content.res.Resources
import android.graphics.Bitmap
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.DashPathEffect
import android.graphics.Paint
import android.graphics.Path
import android.graphics.RadialGradient
import android.graphics.RectF
import android.graphics.Shader
import android.graphics.Typeface
import android.os.Build
import android.text.TextPaint
import android.text.TextUtils
import android.util.LruCache
import androidx.core.graphics.PathParser
import com.kakao.vectormap.KakaoMap
import com.kakao.vectormap.LatLng
import com.kakao.vectormap.label.CompetitionType
import com.kakao.vectormap.label.Label
import com.kakao.vectormap.label.LabelLayer
import com.kakao.vectormap.label.LabelLayerOptions
import com.kakao.vectormap.label.LabelOptions
import com.kakao.vectormap.label.LabelStyle
import com.kakao.vectormap.label.LabelStyles
import com.kakao.vectormap.label.TransformMethod
import org.json.JSONObject
import kotlin.math.ceil
import kotlin.math.cos
import kotlin.math.hypot
import kotlin.math.pow
import kotlin.math.roundToInt

internal data class OverlayPress(val type: String, val id: String)

private val ALTERNATIVE_LABEL_FRACTIONS = doubleArrayOf(0.3, 0.7, 0.4, 0.6)
private val GEOMETRY_KEYS = listOf("routes", "routeConditions", "unverified", "blocked", "hot", "segments", "envLines", "areas")
private val SCENE_LABEL_KEYS = listOf("markers", "dots")
private val SCENE_KEYS = (GEOMETRY_KEYS + SCENE_LABEL_KEYS).distinct()
private const val MAP_LEVEL_OFFSET = 20
private const val LIVE_BUS_MOVE_MS = 700
// Match the vehicle prediction interval so the label keeps moving between estimates.
private const val ESTIMATED_BUS_MOVE_MS = 1_000
private const val LIVE_BUS_TOUCH_DP = 48f
// Native zoom grows as the camera gets closer. The SDK switches bitmaps without replacing the label.
private val LIVE_BUS_ZOOM_SCALES = listOf(0 to 0.42f, 14 to 0.52f, 16 to 0.64f, 18 to 0.72f)
private val BUS_PAINT = Regex("^#[0-9a-fA-F]{6}$")

internal class KakaoOverlays(private val map: KakaoMap, private var style: JSONObject?) {
  private val geometry = KakaoGeometry(map)
  private val layers = mutableMapOf<Int, LabelLayer>()
  private val icons = LruCache<String, LabelStyle>(128)
  private val liveBusIcons = LruCache<LiveBusAppearance, LabelStyles>(24)
  private var scene = JSONObject()
  private var sceneKeys = emptyMap<String, String>()
  private val sceneLabels = mutableListOf<Label>()
  private val sceneBeams = mutableListOf<Label>()
  private val liveBusLabels = mutableMapOf<String, LiveBusLabel>()
  private val hazardLabels = mutableMapOf<Hazard, Label>()
  private var routeLabelsPresent = false
  private var hazardZoom = -1
  private var hazards = emptyList<Hazard>()
  private var tracked: LocationLabels? = null
  private var trackedPoint: LatLng? = null
  private var heading: Double? = null

  private data class LocationLabels(val dot: Label?, val beam: Label?) {
    fun remove() {
      dot?.remove()
      beam?.remove()
    }
  }

  private data class Hazard(val position: LatLng, val kind: String, val onRoute: Boolean)
  private data class LiveBusAppearance(val text: String, val color: Int?, val estimated: Boolean)
  private data class LiveBusLabel(
    val label: Label,
    var appearance: LiveBusAppearance,
    var interactive: Boolean,
    var position: LatLng,
  )

  fun setStyle(next: JSONObject?) {
    style = next
    icons.evictAll()
    liveBusIcons.evictAll()
    geometry.render(scene, style)
    renderSceneLabels()
    liveBusLabels.values.forEach { it.label.changeStyles(liveBusStyles(it.appearance), false) }
    hazardLabels.values.forEach(Label::remove)
    hazardLabels.clear()
    hazardZoom = -1
    refreshHazards(map.zoomLevel)
    tracked?.remove()
    tracked = trackedPoint?.let(::location)
  }

  fun setScene(next: JSONObject) {
    scene = next
    val previous = sceneKeys
    val (liveBusMarkers, otherMarkers) = next.optJSONArray("markers").objects().partition(::isLiveBus)
    sceneKeys = SCENE_KEYS.associateWith {
      if (it == "markers") otherMarkers.joinToString("\u001f") else next.optJSONArray(it)?.toString().orEmpty()
    }
    if (GEOMETRY_KEYS.any { previous[it] != sceneKeys[it] }) geometry.render(next, style)
    val hadRouteLabels = routeLabelsPresent
    val routesChanged = previous["routes"] != sceneKeys["routes"]
    if (routesChanged) {
      routeLabelsPresent = next.optJSONArray("routes").objects().any { it.optString("label").isNotEmpty() }
    }
    if (SCENE_LABEL_KEYS.any { previous[it] != sceneKeys[it] } ||
      (routesChanged && (hadRouteLabels || routeLabelsPresent))
    ) renderSceneLabels()
    renderLiveBuses(liveBusMarkers)
    if (previous["blocked"] != sceneKeys["blocked"]) updateHazards()
  }

  fun setTracked(marker: JSONObject?) {
    val position = marker?.takeIf { it.optString("kind") == "ME" }?.optJSONObject("position")?.coordinate()
    if (position == trackedPoint) return
    trackedPoint = position
    val current = tracked
    when {
      position == null -> {
        current?.remove()
        tracked = null
      }
      current == null -> tracked = location(position)
      else -> {
        current.dot?.moveTo(position)
        current.beam?.moveTo(position)
      }
    }
  }

  fun setHeading(next: Double?) {
    heading = next?.takeIf(Double::isFinite)
    sceneBeams.forEach(::updateBeam)
    tracked?.beam?.let(::updateBeam)
  }

  fun routeNear(point: LatLng, radiusMetres: Double): String? =
    findRouteNear(scene.optJSONArray("routes"), point, radiusMetres)

  private fun layer(rank: Int): LabelLayer? =
    layers[rank] ?: map.labelManager?.addLayer(LabelLayerOptions.from("ourroad-overlays-$rank")
      .setZOrder(5000 + rank)
      .setCompetitionType(CompetitionType.None)
      .setClickable(true))?.also { layers[rank] = it }

  private fun label(
    position: LatLng,
    icon: LabelStyle,
    rank: Int,
    press: OverlayPress? = null,
    transform: TransformMethod = TransformMethod.Default,
  ): Label? =
    layer(rank)?.addLabel(LabelOptions.from(position).setStyles(icon)
      .setClickable(press != null).setTag(press).setTransform(transform))

  private fun renderSceneLabels() {
    sceneLabels.forEach(Label::remove)
    sceneLabels.clear()
    sceneBeams.clear()
    var alternative = 0
    val routes = if (routeLabelsPresent) scene.optJSONArray("routes").objects() else emptyList()
    for (route in routes) {
      val path = route.optJSONArray("path").coordinates()
      if (path.size < 2) continue
      val selected = route.optBoolean("selected")
      val index = if (selected) path.size / 2 else {
        val fraction = ALTERNATIVE_LABEL_FRACTIONS[alternative++ % ALTERNATIVE_LABEL_FRACTIONS.size]
        ((path.size - 1) * fraction).roundToInt()
      }
      val text = route.optString("label")
      if (text.isEmpty()) continue
      val tone = if (selected) "accent" else "plain"
      val rank = if (selected) 7 else 6
      val anchor = route.optJSONObject("labelAt")?.coordinate() ?: path[index]
      label(anchor, chip(text, tone, false, style.routeColor(route)), rank,
        OverlayPress("route", route.optString("id")))
        ?.let(sceneLabels::add)
    }

    for (dot in scene.optJSONArray("dots").objects()) {
      val position = dot.optJSONObject("position")?.coordinate() ?: continue
      label(position, dotIcon(dot.optString("kind")), 6)?.let(sceneLabels::add)
    }
    for (marker in scene.optJSONArray("markers").objects()) {
      if (!isLiveBus(marker)) renderMarker(marker)
    }
  }

  private fun isLiveBus(marker: JSONObject): Boolean =
    marker.optString("kind") == "BUS" && marker.optJSONObject("liveBus") != null

  private fun renderLiveBuses(markers: List<JSONObject>) {
    if (markers.isEmpty()) {
      clearLiveBusLabels()
      return
    }
    val visible = mutableSetOf<String>()
    val animate = Build.VERSION.SDK_INT < Build.VERSION_CODES.O || ValueAnimator.areAnimatorsEnabled()
    for (marker in markers) {
      val position = marker.optJSONObject("position")?.coordinate() ?: continue
      val id = marker.optString("id")
      if (id.isEmpty() || !visible.add(id)) continue
      val bus = marker.optJSONObject("liveBus") ?: continue
      val text = (bus.opt("routeNumber") as? String)?.trim().orEmpty().ifEmpty { marker.optString("label") }
      val color = bus.optString("color").takeIf(BUS_PAINT::matches)?.let(Color::parseColor)
      val appearance = LiveBusAppearance(text, color, bus.optBoolean("estimated"))
      val interactive = marker.optBoolean("interactive")
      val previous = liveBusLabels[id]
      if (previous == null) {
        val press = if (interactive) OverlayPress("marker", id) else null
        val options = LabelOptions.from(position).setStyles(liveBusStyles(appearance))
          .setClickable(interactive).setTag(press).setTransform(TransformMethod.Default)
        layer(10)?.addLabel(options)?.let {
          liveBusLabels[id] = LiveBusLabel(it, appearance, interactive, position)
        }
        continue
      }

      if (previous.appearance != appearance) {
        previous.label.changeStyles(liveBusStyles(appearance), false)
        previous.appearance = appearance
      }
      if (previous.interactive != interactive) {
        previous.label.setClickable(interactive)
        previous.label.setTag(if (interactive) OverlayPress("marker", id) else null)
        previous.interactive = interactive
      }
      if (previous.position != position) {
        val duration = if (appearance.estimated) ESTIMATED_BUS_MOVE_MS else LIVE_BUS_MOVE_MS
        if (animate) previous.label.moveTo(position, duration)
        else previous.label.moveTo(position)
        previous.position = position
      }
    }
    for (id in liveBusLabels.keys - visible) liveBusLabels.remove(id)?.label?.remove()
  }

  fun clearLiveBusLabels() {
    liveBusLabels.values.forEach { it.label.remove() }
    liveBusLabels.clear()
  }

  private fun updateHazards() {
    hazards = scene.optJSONArray("blocked").objects().mapNotNull { line ->
      val path = line.optJSONArray("path").coordinates()
      path.getOrNull(path.size / 2)?.let { Hazard(it, line.optString("kind"), line.optBoolean("onRoute")) }
    }.sortedByDescending(Hazard::onRoute)
    hazardZoom = -1
    refreshHazards(map.zoomLevel)
  }

  private fun renderMarker(marker: JSONObject) {
    val position = marker.optJSONObject("position")?.coordinate() ?: return
    val kind = marker.optString("kind")
    if (kind == "ME") {
      val location = location(position)
      location.dot?.let(sceneLabels::add)
      location.beam?.let {
        sceneLabels.add(it)
        sceneBeams.add(it)
      }
      return
    }
    val press = marker.takeIf { it.optBoolean("interactive") }?.let { OverlayPress("marker", it.optString("id")) }
    val text = marker.optString("label")
    val (rank, icon) = when (kind) {
      "FAVORITE" -> 8 to favoriteIcon()
      "BUS" -> 10 to chip(text, "bus", press != null)
      "POINT" -> {
        val feature = marker.optString("routeFeature")
        if (feature in setOf("GREEN", "SHADE") && style?.has("routeFeatureGlyphs") == true) {
          5 to routeFeatureIcon(feature)
        } else {
          9 to if (press != null) searchIcon() else chip(text, if (marker.optBoolean("muted")) "muted" else "plain", false)
        }
      }
      else -> (if (kind == "END" && press != null) 10 else 9) to chip(text, "accent", press != null)
    }
    label(position, icon, rank, press)?.let(sceneLabels::add)
  }

  internal fun refreshHazards(nativeZoom: Int) {
    if (hazardZoom == nativeZoom) return
    hazardZoom = nativeZoom
    val hazardStyle = style?.optJSONObject("hazard")
    val level = (MAP_LEVEL_OFFSET - nativeZoom).coerceIn(1, 14)
    val merge = maxOf(hazardStyle?.optDouble("mergeM", 20.0) ?: 20.0,
      ((hazardStyle?.optInt("onRoute", 24) ?: 24) + 4) * 2.0.pow(level - 3))
    val visible = mutableSetOf<Hazard>()
    for (hazard in hazards) {
      if (visible.any { distance(it.position, hazard.position) <= merge }) continue
      visible.add(hazard)
    }
    for (hazard in hazardLabels.keys - visible) hazardLabels.remove(hazard)?.remove()
    for (hazard in visible) {
      if (hazard in hazardLabels) continue
      val rank = if (hazard.onRoute) 8 else 5
      label(hazard.position, hazardIcon(hazard), rank)?.let { hazardLabels[hazard] = it }
    }
  }

  private fun distance(a: LatLng, b: LatLng): Double = hypot(
    (a.latitude - b.latitude) * 110574.0,
    (a.longitude - b.longitude) * 111320.0 * cos(Math.toRadians((a.latitude + b.latitude) / 2)),
  )

  private fun location(position: LatLng): LocationLabels {
    val dot = label(position, icon("location") {
      val colors = style?.optJSONObject("me")
      drawBadge(this, 14f, 14f, colors.color("fill", 0xff086950.toInt()), colors.color("ring", Color.WHITE), border = 2.5f)
    }, 12)
    val beam = label(position, beamIcon(), 11, transform = TransformMethod.AbsoluteRotation)
    beam?.let(::updateBeam)
    return LocationLabels(dot, beam)
  }

  private fun updateBeam(beam: Label) {
    val angle = heading
    if (angle == null) {
      beam.hide()
    } else {
      beam.rotateTo(Math.toRadians(Math.IEEEremainder(angle, 360.0)).toFloat())
      beam.show()
    }
  }

  private fun beamIcon(): LabelStyle = icon("heading") {
    val colors = style?.optJSONObject("me")
    val size = (colors?.optInt("beamSize", 112) ?: 112).coerceIn(28, 240).toFloat()
    val half = size / 2
    val fill = rgba(colors?.optString("beam"))
      ?: withAlpha(colors.color("fill", 0xff086950.toInt()), 58)
    val fade = rgba(colors?.optString("beamFade")) ?: withAlpha(fill, 0)
    bitmap(size, size) { canvas, paint ->
      paint.shader = RadialGradient(half, half, half, intArrayOf(fill, fill, fade),
        floatArrayOf(0f, 0.25f, 1f), Shader.TileMode.CLAMP)
      canvas.drawPath(Path().apply {
        moveTo(half, half)
        lineTo(size * 0.15f, 0f)
        lineTo(size * 0.85f, 0f)
        close()
      }, paint)
    }
  }

  private fun chip(text: String, tone: String, interactive: Boolean, profileColor: Int? = null): LabelStyle =
    icon("chip:$tone:$interactive:$profileColor:$text", anchor = 1f) {
      val colors = style?.optJSONObject("label")
      val ink = colors.color("ink", 0xff1a2230.toInt())
      val surface = colors.color("surface", Color.WHITE)
      val accent = profileColor ?: colors.color("accent", 0xff086950.toInt())
      val accentInk = colors.color("accentInk", Color.WHITE)
      val fill = when (tone) {
        "accent" -> accent
        "bus" -> ink
        else -> surface
      }
      val edge = when (tone) {
        "accent" -> accent
        "bus" -> surface
        else -> profileColor ?: colors.color("border", 0xff727884.toInt())
      }
      val foreground = if (tone == "accent" || tone == "bus") accentInk else profileColor ?: ink
      val textPaint = TextPaint(Paint.ANTI_ALIAS_FLAG).apply {
        color = foreground
        textSize = (colors?.optDouble("fontSize", 15.0) ?: 15.0).toFloat().coerceIn(10f, 34f)
        typeface = Typeface.create("sans-serif-medium", Typeface.NORMAL)
        textAlign = Paint.Align.CENTER
      }
      val display = TextUtils.ellipsize(text, textPaint, 220f, TextUtils.TruncateAt.END).toString()
      val width = maxOf(if (interactive) 44f else 24f, textPaint.measureText(display) + 24f)
      val height = maxOf(if (interactive) 44f else 30f, textPaint.textSize * 1.3f + 10f)
      bitmap(width, height + 6f) { canvas, paint ->
        val rect = RectF(1f, 1f, width - 1, height - 1)
        val radius = height / 2
        paint.color = if (tone == "muted") withAlpha(fill, 204) else fill
        canvas.drawRoundRect(rect, radius, radius, paint)
        paint.style = Paint.Style.STROKE
        paint.strokeWidth = 2f
        paint.color = edge
        if (tone == "muted") paint.pathEffect = DashPathEffect(floatArrayOf(4f, 3f), 0f)
        canvas.drawRoundRect(rect, radius, radius, paint)
        canvas.drawText(display, width / 2, textBaseline(textPaint, height / 2), textPaint)
      }
    }

  private fun liveBusStyles(appearance: LiveBusAppearance): LabelStyles {
    liveBusIcons.get(appearance)?.let { return it }
    val styles = LIVE_BUS_ZOOM_SCALES.map { (zoom, scale) ->
      LabelStyle.from(liveBusBitmap(appearance, scale))
        .setApplyDpScale(false).setAnchorPoint(0.5f, 0.5f).setZoomLevel(zoom)
    }
    return LabelStyles.from(styles).also { liveBusIcons.put(appearance, it) }
  }

  private fun liveBusBitmap(appearance: LiveBusAppearance, scale: Float): Bitmap {
    val colors = style?.optJSONObject("label")
    val ink = colors.color("ink", 0xff1a2230.toInt())
    val surface = colors.color("surface", Color.WHITE)
    val busColor = appearance.color ?: colors.color("accent", 0xff086950.toInt())
    val numberPaint = TextPaint(Paint.ANTI_ALIAS_FLAG).apply {
      color = ink
      val requestedSize = (colors?.optDouble("fontSize", 15.0) ?: 15.0).toFloat().coerceIn(13f, 28f)
      textSize = maxOf(requestedSize, 8f / scale)
      typeface = Typeface.create("sans-serif", Typeface.BOLD)
      textAlign = Paint.Align.CENTER
    }
    val display = TextUtils.ellipsize(appearance.text, numberPaint, 120f, TextUtils.TruncateAt.END).toString()
    val numberWidth = numberPaint.measureText(display) + 10f
    val width = maxOf(68f, numberWidth + 26f)
    val height = 34f + numberPaint.textSize
    val bitmapWidth = maxOf(LIVE_BUS_TOUCH_DP, width * scale)
    val bitmapHeight = maxOf(LIVE_BUS_TOUCH_DP, height * scale)
    return BitmapRenderer.bitmap(bitmapWidth, bitmapHeight) { canvas, paint ->
      // Keep the clickable label full-size while centering the smaller bus on its coordinate.
      canvas.translate(
        (bitmapWidth - width * scale) / 2f,
        (bitmapHeight - height * scale) / 2f,
      )
      canvas.scale(scale, scale)
      val left = 3f
      val right = width - 3f
      val roof = 4f
      val base = height - 9f
      val front = right - 10f
      val body = Path().apply {
        moveTo(left + 3f, roof)
        lineTo(front, roof)
        quadTo(right - 4f, roof, right, roof + 10f)
        lineTo(right, base - 2f)
        quadTo(right, base, right - 2f, base)
        lineTo(left + 2f, base)
        quadTo(left, base, left, base - 2f)
        lineTo(left, roof + 3f)
        quadTo(left, roof, left + 3f, roof)
        close()
      }
      paint.color = if (appearance.estimated) withAlpha(busColor, 145) else busColor
      canvas.drawPath(body, paint)
      paint.style = Paint.Style.STROKE
      paint.strokeWidth = 1.5f
      paint.color = ink
      if (appearance.estimated) paint.pathEffect = DashPathEffect(floatArrayOf(5f, 3f), 0f)
      canvas.drawPath(body, paint)
      paint.pathEffect = null
      paint.style = Paint.Style.FILL
      paint.color = surface

      val windowPitch = (front - left - 5f) / 3f
      for (window in 0..2) {
        val start = left + 4f + window * windowPitch
        canvas.drawRoundRect(start, roof + 4f, start + windowPitch - 2f, roof + 13f, 1.5f, 1.5f, paint)
      }
      canvas.drawRoundRect(front + 1f, roof + 7f, right - 2f, roof + 20f, 1.5f, 1.5f, paint)
      val numberY = (roof + 15f + base - 4f) / 2f
      val numberLeft = (width - numberWidth) / 2f
      canvas.drawRoundRect(numberLeft, roof + 15f, numberLeft + numberWidth, base - 4f, 2f, 2f, paint)
      canvas.drawText(display, width / 2, textBaseline(numberPaint, numberY), numberPaint)

      for (wheel in listOf(left + 13f, right - 13f)) {
        paint.color = ink
        canvas.drawCircle(wheel, base, 5.5f, paint)
        paint.color = surface
        canvas.drawCircle(wheel, base, 2f, paint)
      }
    }
  }

  private fun searchIcon(): LabelStyle = icon("search") {
    val fill = style?.optJSONObject("dot").color("facility", 0xff086950.toInt())
    val border = style?.optJSONObject("label").color("surface", Color.WHITE)
    drawBadge(this, 44f, 14f, fill, border)
  }

  private fun favoriteIcon(): LabelStyle = icon("favorite") {
    val colors = style?.optJSONObject("favorite")
    val foreground = colors.color("starInk", Color.WHITE)
    drawBadge(this, 24f, 24f, colors.color("star", 0xffd65e4e.toInt()), foreground, "★")
  }

  private fun dotIcon(kind: String): LabelStyle = icon("dot:$kind") {
    val colors = style?.optJSONObject("dot")
    val ring = colors.color("ring", Color.WHITE)
    val glyph = colors.color("glyph", Color.WHITE)
    when (kind) {
      "REPORT" -> drawBadge(this, 20f, 20f, colors.color("report", 0xffd65e4e.toInt()), ring, "!", glyph)
      "REPORT_REVIEW" -> drawBadge(this, 20f, 20f, colors.color("review", 0xff1a2230.toInt()), ring, "?", glyph)
      "FACILITY" -> drawBadge(this, 18f, 18f, colors.color("facility", 0xff086950.toInt()), ring, "+", glyph, corner = 5f)
      else -> drawBadge(this, 19f, 13f, colors.color("busStop", 0xff515a68.toInt()), ring, corner = 1f, rotation = 45f)
    }
  }

  private fun routeFeatureIcon(kind: String): LabelStyle = icon("feature:$kind") {
    val ink = style?.optJSONObject("label").color("surface", Color.WHITE)
    val fill = style?.optJSONObject("routeConditions")?.optJSONObject(kind).color("color", Color.DKGRAY)
    bitmap(26f, 26f) { canvas, paint ->
      badgeShape(canvas, paint, 26f, 26f, fill, ink, 2f, 13f)
      drawRouteGlyph(canvas, paint, kind, ink, 26f, 20f)
    }
  }

  private fun drawRouteGlyph(canvas: Canvas, paint: Paint, kind: String, ink: Int, badge: Float, size: Float): Boolean {
    val glyphs = style?.optJSONObject("routeFeatureGlyphs") ?: return false
    val path = PathParser.createPathFromPathData(glyphs.optString(if (kind == "STAIRS") "stairs" else "tree")) ?: return false
    canvas.save()
    canvas.translate((badge - size) / 2, (badge - size) / 2)
    canvas.scale(size / 24f, size / 24f)
    paint.color = ink
    if (kind == "SHADE") {
      paint.style = Paint.Style.FILL
      PathParser.createPathFromPathData(glyphs.optString("shadeGround"))?.let { canvas.drawPath(it, paint) }
      canvas.translate(0f, -2f)
    }
    paint.style = Paint.Style.STROKE
    paint.strokeWidth = 2.6f
    paint.strokeCap = Paint.Cap.ROUND
    paint.strokeJoin = Paint.Join.ROUND
    canvas.drawPath(path, paint)
    canvas.restore()
    return true
  }

  private fun hazardIcon(hazard: Hazard): LabelStyle = icon("hazard:${hazard.kind}:${hazard.onRoute}") {
    val colors = style?.optJSONObject("label")
    val sizes = style?.optJSONObject("hazard")
    val size = (if (hazard.onRoute) sizes?.optInt("onRoute", 24) ?: 24 else sizes?.optInt("nearby", 20) ?: 20)
      .coerceIn(12, 64).toFloat()
    val surface = colors.color("surface", Color.WHITE)
    val danger = colors.color("danger", 0xffcf2929.toInt())
    val fill = if (hazard.onRoute) danger else surface
    val foreground = if (hazard.onRoute) surface else danger
    bitmap(size, size) { canvas, paint ->
      badgeShape(canvas, paint, size, size, fill, foreground, 2f, size / 2)
      if (hazard.kind == "STAIRS" && drawRouteGlyph(canvas, paint, "STAIRS", foreground, size, size * 0.77f)) return@bitmap
      paint.color = foreground
      canvas.translate(size * 0.225f, size * 0.225f)
      canvas.scale(size * 0.55f / 16, size * 0.55f / 16)
      when (hazard.kind) {
        "STAIRS" -> canvas.drawPath(Path().apply {
          moveTo(0f, 11f)
          lineTo(5.5f, 11f)
          lineTo(5.5f, 5.5f)
          lineTo(11f, 5.5f)
          lineTo(11f, 0f)
          lineTo(16f, 0f)
          lineTo(16f, 16f)
          lineTo(0f, 16f)
          close()
        }, paint)
        "STEEP_SLOPE" -> triangle(canvas, paint, 0f, 16f, 16f, 3f, 16f, 16f)
        "KERB" -> {
          canvas.drawRect(0f, 11f, 8f, 16f, paint)
          canvas.drawRect(8f, 4f, 16f, 16f, paint)
        }
        "NARROW" -> {
          canvas.drawRect(1.5f, 0f, 5f, 16f, paint)
          canvas.drawRect(11f, 0f, 14.5f, 16f, paint)
        }
        "DISCONTINUITY" -> {
          canvas.drawRect(0f, 6f, 6f, 10f, paint)
          canvas.drawRect(10f, 6f, 16f, 10f, paint)
        }
        "CONSTRUCTION" -> {
          triangle(canvas, paint, 2.5f, 12f, 8f, 0f, 13.5f, 12f)
          canvas.drawRect(1f, 13f, 15f, 16f, paint)
        }
        else -> canvas.drawRect(1f, 6f, 15f, 10f, paint)
      }
    }
  }

  private fun triangle(canvas: Canvas, paint: Paint, x1: Float, y1: Float, x2: Float, y2: Float, x3: Float, y3: Float) {
    canvas.drawPath(Path().apply {
      moveTo(x1, y1)
      lineTo(x2, y2)
      lineTo(x3, y3)
      close()
    }, paint)
  }

  private fun drawBadge(
    renderer: BitmapRenderer, size: Float, diameter: Float, fill: Int, edge: Int,
    glyph: String = "", foreground: Int = edge, corner: Float = diameter / 2, border: Float = 2f, rotation: Float = 0f,
  ): Bitmap = renderer.bitmap(size, size) { canvas, paint ->
    val center = size / 2
    canvas.rotate(rotation, center, center)
    badgeShape(canvas, paint, size, diameter, fill, edge, border, corner)
    if (glyph.isNotEmpty()) {
      paint.color = foreground
      paint.typeface = Typeface.DEFAULT_BOLD
      paint.textSize = 13f
      paint.textAlign = Paint.Align.CENTER
      canvas.drawText(glyph, center, textBaseline(paint, center), paint)
    }
  }

  private fun badgeShape(canvas: Canvas, paint: Paint, size: Float, diameter: Float, fill: Int, edge: Int, border: Float, corner: Float) {
    val inset = (size - diameter + border) / 2
    val bounds = RectF(inset, inset, size - inset, size - inset)
    paint.color = fill
    canvas.drawRoundRect(bounds, corner, corner, paint)
    paint.style = Paint.Style.STROKE
    paint.strokeWidth = border
    paint.color = edge
    canvas.drawRoundRect(bounds, corner, corner, paint)
    paint.style = Paint.Style.FILL
  }

  private fun textBaseline(paint: Paint, center: Float): Float =
    center - (paint.ascent() + paint.descent()) / 2

  private fun icon(key: String, anchor: Float = 0.5f, draw: BitmapRenderer.() -> Bitmap): LabelStyle {
    icons.get(key)?.let { return it }
    val image = BitmapRenderer.draw()
    return LabelStyle.from(image).setApplyDpScale(false).setAnchorPoint(0.5f, anchor).also { icons.put(key, it) }
  }

  private object BitmapRenderer {
    fun bitmap(width: Float, height: Float, draw: (Canvas, Paint) -> Unit): Bitmap {
      val density = Resources.getSystem().displayMetrics.density
      val image = Bitmap.createBitmap(ceil(width * density).toInt(), ceil(height * density).toInt(), Bitmap.Config.ARGB_8888)
      val canvas = Canvas(image)
      canvas.scale(density, density)
      draw(canvas, Paint(Paint.ANTI_ALIAS_FLAG))
      return image
    }
  }

  private fun withAlpha(color: Int, alpha: Int): Int = (color and 0x00ffffff) or (alpha shl 24)

  private fun rgba(value: String?): Int? {
    val channels = value?.takeIf { it.startsWith("rgba(") && it.endsWith(")") }
      ?.substring(5, value.length - 1)?.split(",") ?: return null
    if (channels.size != 4) return null
    val red = channels[0].trim().toIntOrNull()?.coerceIn(0, 255) ?: return null
    val green = channels[1].trim().toIntOrNull()?.coerceIn(0, 255) ?: return null
    val blue = channels[2].trim().toIntOrNull()?.coerceIn(0, 255) ?: return null
    val alpha = channels[3].trim().toDoubleOrNull()?.takeIf(Double::isFinite)?.coerceIn(0.0, 1.0) ?: return null
    return Color.argb((alpha * 255).roundToInt(), red, green, blue)
  }
}
