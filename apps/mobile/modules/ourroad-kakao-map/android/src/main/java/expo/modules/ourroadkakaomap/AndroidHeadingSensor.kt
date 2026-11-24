package expo.modules.ourroadkakaomap

import android.hardware.GeomagneticField
import android.hardware.Sensor
import android.hardware.SensorEvent
import android.hardware.SensorEventListener
import android.hardware.SensorManager
import android.os.Handler
import android.os.SystemClock
import kotlin.math.abs
import kotlin.math.atan2
import kotlin.math.hypot

internal class AndroidHeadingSensor(
  private val manager: SensorManager,
  private val handler: Handler,
  private val emit: (Double?) -> Unit,
) : SensorEventListener {
  private val matrix = FloatArray(9)
  private var running = false
  private var lastHeading: Double? = null
  private var lastSentAt = 0L
  private var declination = 0.0

  fun start() {
    if (running) return
    val sensor = manager.getDefaultSensor(Sensor.TYPE_ROTATION_VECTOR)
      ?: manager.getDefaultSensor(Sensor.TYPE_GEOMAGNETIC_ROTATION_VECTOR) ?: return
    running = manager.registerListener(this, sensor, 80_000, handler)
  }

  fun stop() {
    if (running) manager.unregisterListener(this)
    running = false
    lastHeading = null
    lastSentAt = 0L
  }

  fun setReference(lat: Double?, lng: Double?) {
    declination = if (lat != null && lng != null && lat in -90.0..90.0 && lng in -180.0..180.0) {
      GeomagneticField(lat.toFloat(), lng.toFloat(), 0f, System.currentTimeMillis()).declination.toDouble()
    } else 0.0
  }

  override fun onAccuracyChanged(sensor: Sensor, accuracy: Int) {
    if (running && accuracy <= SensorManager.SENSOR_STATUS_UNRELIABLE) invalidate()
  }

  override fun onSensorChanged(event: SensorEvent) {
    if (!running) return
    if (event.accuracy <= SensorManager.SENSOR_STATUS_UNRELIABLE || event.values.size < 3) {
      invalidate()
      return
    }
    SensorManager.getRotationMatrixFromVector(matrix, event.values)
    // In portrait, world up crossed with the phone's right axis points forward even when upright.
    val east = -matrix[3].toDouble()
    val north = matrix[0].toDouble()
    if (!(hypot(east, north) >= 0.1)) {
      invalidate()
      return
    }
    val heading = Math.IEEEremainder(Math.toDegrees(atan2(east, north)) + declination, 360.0)
    val previous = lastHeading
    val now = SystemClock.elapsedRealtime()
    if (previous != null && now - lastSentAt < 1_000 &&
      abs(Math.IEEEremainder(heading - previous, 360.0)) < 3
    ) return
    lastHeading = heading
    lastSentAt = now
    emit(heading)
  }

  private fun invalidate() {
    if (lastHeading == null) return
    lastHeading = null
    emit(null)
  }
}
