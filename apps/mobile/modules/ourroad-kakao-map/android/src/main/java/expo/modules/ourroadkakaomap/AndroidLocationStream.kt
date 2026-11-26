package expo.modules.ourroadkakaomap

import android.annotation.SuppressLint
import android.content.Context
import android.location.Location
import android.location.LocationListener
import android.location.LocationManager
import android.os.Build
import android.os.Bundle
import android.os.Handler

/** One foreground listener per provider, shared by all visible map and guidance consumers. */
internal class AndroidLocationStream(
  private val handler: Handler,
  private val emit: (Map<String, Any?>) -> Unit,
) {
  private data class Options(val intervalMs: Long, val distanceM: Float)
  private val watches = mutableMapOf<Int, Options>()
  private var options: Options? = null
  private var manager: LocationManager? = null
  private var foreground = true
  private var listeners = emptyMap<String, LocationListener>()
  private data class ProviderStatus(
    var state: String = "missing", var callbacks: Int = 0, var stale: Int = 0,
    var invalid: Int = 0, var emitted: Int = 0, var lastAgeMs: Long? = null,
    var enabled: Boolean? = null, var attempts: Int = 0, var rejections: Int = 0,
  )
  private val providers = mutableMapOf<String, ProviderStatus>()

  fun status(): Map<String, Any?> = mapOf(
    "foreground" to foreground,
    "watches" to watches.size,
    "providers" to providers.mapValues { (source, p) ->
      mapOf("state" to p.state, "enabled" to p.enabled, "registered" to (source in listeners),
        "attempts" to p.attempts, "rejections" to p.rejections, "callbacks" to p.callbacks,
        "stale" to p.stale, "invalid" to p.invalid, "emitted" to p.emitted, "lastAgeMs" to p.lastAgeMs)
    },
  )

  private fun clearListener() {
    for ((source, active) in listeners) {
      try { manager?.removeUpdates(active) } catch (_: RuntimeException) { /* Permission revoked. */ }
      providers[source]?.state = if (foreground) "stopped" else "paused"
    }
    listeners = emptyMap()
    options = null
  }

  @SuppressLint("MissingPermission")
  private fun configure(context: Context?) {
    if (watches.isEmpty() || !foreground) {
      clearListener()
      return
    }
    val wanted = Options(watches.values.minOf { it.intervalMs }, watches.values.minOf { it.distanceM })
    if (wanted == options) return
    checkNotNull(context) { "Android location context is unavailable." }
    val system = checkNotNull(context.getSystemService(Context.LOCATION_SERVICE) as? LocationManager)
    val allowed = AndroidLocationRequests.Source.NETWORK.permitted(context)
    val sources = buildList {
      add(LocationManager.GPS_PROVIDER)
      add(LocationManager.NETWORK_PROVIDER)
      if (Build.VERSION.SDK_INT >= 31) add(LocationManager.FUSED_PROVIDER)
    }
    val replacements = mutableMapOf<String, LocationListener>()
    val states = mutableMapOf<String, String>()
    for (source in sources) {
      val stats = providers.getOrPut(source) { ProviderStatus() }
      val available = source in system.allProviders
      stats.enabled = if (available) runCatching { system.isProviderEnabled(source) }.getOrNull() else null
      states[source] = when {
        !allowed || (source == LocationManager.GPS_PROVIDER && !AndroidLocationRequests.Source.GPS.permitted(context)) -> "denied"
        !available -> "missing"
        else -> try {
          val replacement = listenerFor(source)
          stats.attempts++
          system.requestLocationUpdates(source, wanted.intervalMs, wanted.distanceM, replacement, handler.looper)
          replacements[source] = replacement
          if (stats.enabled == false) "disabled" else "listening"
        } catch (_: SecurityException) {
          stats.rejections++
          "denied"
        } catch (_: RuntimeException) {
          stats.rejections++
          "rejected"
        }
      }
    }
    // Keep listeners registered on temporarily disabled sources to receive their enable events.
    if (replacements.isNotEmpty()) clearListener()
    for ((source, state) in states) {
      val stats = providers.getOrPut(source) { ProviderStatus() }
      if (source !in listeners) stats.state = state
    }
    check(replacements.isNotEmpty()) { "No Android location provider could register." }
    manager = system
    listeners = replacements
    options = wanted
  }

  private fun listenerFor(source: String): LocationListener = object : LocationListener {
    override fun onLocationChanged(location: Location) {
      if (listeners[source] !== this) return
      val stats = providers.getValue(source)
      val age = location.measurementAgeNanos()
      stats.callbacks++
      stats.lastAgeMs = if (location.elapsedRealtimeNanos > 0) age / 1_000_000 else null
      val timestamp = location.liveTimestamp(age)
      if (timestamp == null) {
        if (location.validMeasurement()) stats.stale++ else stats.invalid++
        return
      }
      stats.emitted++
      emit(mapOf(
        "timestamp" to timestamp.toDouble(),
        "coords" to mapOf(
          "latitude" to location.latitude,
          "longitude" to location.longitude,
          "accuracy" to if (location.hasAccuracy()) location.accuracy.toDouble() else null,
          "altitude" to if (location.hasAltitude()) location.altitude else null,
          "altitudeAccuracy" to if (Build.VERSION.SDK_INT >= 26 && location.hasVerticalAccuracy()) location.verticalAccuracyMeters.toDouble() else null,
          "heading" to if (location.hasBearing()) location.bearing.toDouble() else null,
          "speed" to if (location.hasSpeed()) location.speed.toDouble() else null,
        ),
      ))
    }
    override fun onProviderDisabled(provider: String) {
      if (listeners[source] === this) providers.getValue(source).apply { state = "disabled"; enabled = false }
    }
    override fun onProviderEnabled(provider: String) {
      if (listeners[source] === this) providers.getValue(source).apply { state = "listening"; enabled = true }
    }
    @Deprecated("Legacy Android callback")
    override fun onStatusChanged(provider: String?, status: Int, extras: Bundle?) = Unit
  }

  fun start(context: Context?, id: Int, intervalMs: Int, distanceM: Double) {
    if (watches.isEmpty()) providers.clear()
    watches[id] = Options(intervalMs.toLong().coerceAtLeast(1_000), distanceM.toFloat().coerceAtLeast(0f))
    try {
      configure(context)
    } catch (e: RuntimeException) {
      watches.remove(id)
      throw e
    }
  }

  fun stop(context: Context?, id: Int) {
    watches.remove(id)
    // If providers changed while reconfiguring, the earlier successful registration can still deliver.
    runCatching { configure(context) }
  }

  fun setForeground(context: Context?, active: Boolean) {
    foreground = active
    runCatching { configure(context) }
  }

  fun close() {
    watches.clear()
    clearListener()
    manager = null
  }
}
