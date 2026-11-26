package expo.modules.ourroadkakaomap

import android.Manifest
import android.annotation.SuppressLint
import android.content.Context
import android.content.pm.PackageManager
import android.location.Location
import android.location.LocationListener
import android.location.LocationManager
import android.os.Bundle
import android.os.Handler
import android.os.SystemClock
import expo.modules.kotlin.Promise

/** Measure freshness against Android's monotonic clock even when GNSS and the phone's clocks disagree. */
internal fun Location.validMeasurement() =
  elapsedRealtimeNanos > 0 && latitude in -90.0..90.0 && longitude in -180.0..180.0

internal fun Location.measurementAgeNanos() = SystemClock.elapsedRealtimeNanos() - elapsedRealtimeNanos

internal fun Location.liveTimestamp(age: Long = measurementAgeNanos()): Long? {
  if (!validMeasurement() || age !in 0L..10_000_000_000L) return null
  return System.currentTimeMillis() - age / 1_000_000
}

/** All entry points and provider callbacks run on the main looper. */
internal class AndroidLocationRequests(private val handler: Handler) {
  enum class Source(val provider: String) {
    GPS(LocationManager.GPS_PROVIDER), NETWORK(LocationManager.NETWORK_PROVIDER);

    fun code(reason: String) = "E_${name}_$reason"

    fun permitted(context: Context): Boolean {
      val fine = context.checkSelfPermission(Manifest.permission.ACCESS_FINE_LOCATION)
      if (fine == PackageManager.PERMISSION_GRANTED) return true
      return this == NETWORK &&
        context.checkSelfPermission(Manifest.permission.ACCESS_COARSE_LOCATION) == PackageManager.PERMISSION_GRANTED
    }
  }

  private val pending = mutableMapOf<Int, Request>()

  private inner class Request(val id: Int, val manager: LocationManager, val source: Source, val promise: Promise) :
    LocationListener {
    val timeout = Runnable { fail("TIMEOUT", "The location provider did not deliver a current fix in time.") }

    private fun finish(): Boolean {
      if (pending[id] !== this) return false
      pending.remove(id)
      handler.removeCallbacks(timeout)
      try {
        manager.removeUpdates(this)
      } catch (_: RuntimeException) {
        // Permission can be revoked, or the system location service can stop mid-request.
      }
      return true
    }

    fun fail(reason: String, message: String) {
      if (finish()) promise.reject(source.code(reason), message, null)
    }

    override fun onLocationChanged(location: Location) {
      val timestamp = location.liveTimestamp() ?: return
      if (!finish()) return
      promise.resolve(mapOf(
        "coordinates" to mapOf("latitude" to location.latitude, "longitude" to location.longitude),
        "horizontalAccuracy" to if (location.hasAccuracy()) location.accuracy.toDouble() else null,
        "timestamp" to timestamp.toDouble(),
      ))
    }

    override fun onProviderDisabled(provider: String) {
      if (provider == source.provider) fail("DISABLED", "The location provider is disabled.")
    }
    override fun onProviderEnabled(provider: String) = Unit
    @Deprecated("Legacy Android callback")
    override fun onStatusChanged(provider: String?, status: Int, extras: Bundle?) = Unit
  }

  @SuppressLint("MissingPermission")
  fun start(context: Context?, id: Int, timeoutMs: Int, source: Source, promise: Promise) {
    val manager = context?.getSystemService(Context.LOCATION_SERVICE) as? LocationManager
    if (manager == null) {
      promise.reject(source.code("UNAVAILABLE"), "The system location service is unavailable.", null)
      return
    }
    if (!source.permitted(context)) {
      promise.reject(source.code("PERMISSION"), "The required foreground location permission is missing.", null)
      return
    }
    cancel(id)
    val request = Request(id, manager, source, promise)
    pending[id] = request
    try {
      if (source.provider !in manager.allProviders) {
        request.fail("UNAVAILABLE", "This device does not have the requested location provider.")
      } else if (!manager.isProviderEnabled(source.provider)) {
        request.fail("DISABLED", "The location provider is disabled.")
      } else {
        manager.requestLocationUpdates(source.provider, 0L, 0f, request, handler.looper)
        handler.postDelayed(request.timeout, timeoutMs.coerceIn(1, 120_000).toLong())
      }
    } catch (_: SecurityException) {
      request.fail("PERMISSION", "Android denied access to the location provider.")
    } catch (_: RuntimeException) {
      request.fail("UNAVAILABLE", "The location provider could not start on this device.")
    }
  }

  fun cancel(id: Int) {
    pending[id]?.fail("CANCELLED", "The location request was cancelled.")
  }

  fun cancelAll() {
    pending.keys.toList().forEach(::cancel)
  }
}
