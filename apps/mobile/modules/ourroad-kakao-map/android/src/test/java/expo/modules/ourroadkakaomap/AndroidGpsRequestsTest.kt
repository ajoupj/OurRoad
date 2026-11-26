package expo.modules.ourroadkakaomap

import android.Manifest
import android.app.Application
import android.content.Context
import android.location.Location
import android.location.LocationManager
import android.os.Handler
import android.os.Looper
import android.os.SystemClock
import expo.modules.kotlin.Promise
import java.util.concurrent.TimeUnit
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import org.robolectric.Shadows.shadowOf
import org.robolectric.annotation.Config
import org.robolectric.shadows.ShadowLocationManager

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [31, 33, 35], manifest = Config.NONE)
class AndroidGpsRequestsTest {
  private val gps = LocationManager.GPS_PROVIDER
  private val network = LocationManager.NETWORK_PROVIDER
  private val looper = Looper.getMainLooper()
  private lateinit var app: Application
  private lateinit var providers: ShadowLocationManager
  private lateinit var requests: AndroidLocationRequests

  private class Result : Promise {
    var value: Any? = null
    var error: String? = null
    var completions = 0

    override fun resolve(value: Any?) {
      this.value = value
      completions++
    }

    override fun reject(code: String?, message: String?, cause: Throwable?) {
      error = code
      completions++
    }
  }

  @Before fun setUp() {
    app = RuntimeEnvironment.getApplication()
    shadowOf(app).grantPermissions(Manifest.permission.ACCESS_FINE_LOCATION, Manifest.permission.ACCESS_COARSE_LOCATION)
    providers = shadowOf(app.getSystemService(Context.LOCATION_SERVICE) as LocationManager)
    providers.setLocationEnabled(true)
    listOf(gps, LocationManager.FUSED_PROVIDER, LocationManager.NETWORK_PROVIDER).forEach {
      providers.setProviderEnabled(it, true)
    }
    requests = AndroidLocationRequests(Handler(looper))
  }

  private fun start(id: Int = 1, source: AndroidLocationRequests.Source = AndroidLocationRequests.Source.GPS): Result =
    Result().also { requests.start(app, id, 45_000, source, it) }

  private fun advance(ms: Long) = shadowOf(looper).idleFor(ms, TimeUnit.MILLISECONDS)

  private fun sendFix(ageMs: Long = 0, provider: String = gps) {
    val fix = Location(provider).apply {
      latitude = 35.17
      longitude = 128.08
      accuracy = if (provider == network) 1800f else 3f
      // Android's monotonic fix age remains valid if phone and GNSS wall clocks disagree.
      time = 1234L
      elapsedRealtimeNanos = SystemClock.elapsedRealtimeNanos() - TimeUnit.MILLISECONDS.toNanos(ageMs)
    }
    providers.simulateLocation(provider, fix)
    shadowOf(looper).idle()
  }

  @Test fun obtainsLateGpsFixWhileEnabledFusedAndNetworkProvidersAreSilent() {
    val result = start()
    assertEquals(1, providers.getLocationRequests(gps).size)
    advance(25_000)
    assertEquals(0, result.completions)
    sendFix()

    val position = result.value as Map<*, *>
    val coordinates = position["coordinates"] as Map<*, *>
    assertEquals(35.17, coordinates["latitude"])
    assertEquals(128.08, coordinates["longitude"])
    assertEquals(3.0, position["horizontalAccuracy"])
    assertTrue(kotlin.math.abs((position["timestamp"] as Double) - System.currentTimeMillis()) < 1000)
    assertNull(result.error)
    assertTrue(providers.getLocationRequests(gps).isEmpty())
    advance(45_000)
    assertEquals(1, result.completions)
  }

  @Test fun waitsForAFreshFixAfterAnOldGpsSample() {
    val result = start()
    advance(25_000)
    sendFix(ageMs = 11_000)
    assertEquals(0, result.completions)
    advance(1000)
    sendFix()
    assertNotNull(result.value)
    assertEquals(1, result.completions)
  }

  @Test fun reportsDisabledGpsWhenOtherProvidersAreEnabled() {
    providers.setProviderEnabled(gps, false)
    assertEquals("E_GPS_DISABLED", start().error)
    assertTrue(providers.getLocationRequests(gps).isEmpty())
  }

  @Test fun reportsThatGpsNeedsPrecisePermission() {
    shadowOf(app).denyPermissions(Manifest.permission.ACCESS_FINE_LOCATION)
    assertEquals("E_GPS_PERMISSION", start().error)
    assertTrue(providers.getLocationRequests(gps).isEmpty())
  }

  @Test fun removesExpiredRequestBeforeAnyLaterFix() {
    val result = start()
    advance(45_000)
    assertEquals("E_GPS_TIMEOUT", result.error)
    assertTrue(providers.getLocationRequests(gps).isEmpty())
    sendFix()
    assertEquals(1, result.completions)
  }

  @Test fun cancellingOneCallerKeepsTheOtherCallerListening() {
    val first = start(1)
    val second = start(2)
    requests.cancel(1)
    sendFix()
    assertEquals("E_GPS_CANCELLED", first.error)
    assertNotNull(second.value)
    assertEquals(1, first.completions)
    assertEquals(1, second.completions)
    assertTrue(providers.getLocationRequests(gps).isEmpty())
  }

  @Test fun waitsForFreshNetworkUpdateWithCoarsePermissionOnly() {
    shadowOf(app).denyPermissions(Manifest.permission.ACCESS_FINE_LOCATION)
    val result = start(source = AndroidLocationRequests.Source.NETWORK)
    assertTrue(providers.getLocationRequests(gps).isEmpty())
    assertEquals(1, providers.getLocationRequests(network).size)
    sendFix(ageMs = 240_000, provider = network)
    assertEquals(0, result.completions)

    advance(25_000)
    sendFix(provider = network)
    assertEquals(1, result.completions)
    assertNull(result.error)
    val position = result.value as Map<*, *>
    assertEquals(1800.0, position["horizontalAccuracy"])
    assertTrue(kotlin.math.abs((position["timestamp"] as Double) - System.currentTimeMillis()) < 1000)
    assertTrue(providers.getLocationRequests(network).isEmpty())
    advance(45_000)
    assertEquals(1, result.completions)
  }

  @Test fun cancelsBothProvidersWhenAppLeavesForeground() {
    val fine = start(1)
    val coarse = start(2, AndroidLocationRequests.Source.NETWORK)
    requests.cancelAll()
    assertEquals("E_GPS_CANCELLED", fine.error)
    assertEquals("E_NETWORK_CANCELLED", coarse.error)
    assertTrue(providers.getLocationRequests(gps).isEmpty())
    assertTrue(providers.getLocationRequests(network).isEmpty())
  }

  @Test fun reportsNetworkPermissionAndProviderState() {
    val source = AndroidLocationRequests.Source.NETWORK
    shadowOf(app).denyPermissions(Manifest.permission.ACCESS_FINE_LOCATION)
    providers.setProviderEnabled(network, false)
    assertEquals("E_NETWORK_DISABLED", start(source = source).error)
    shadowOf(app).denyPermissions(Manifest.permission.ACCESS_COARSE_LOCATION)
    providers.setProviderEnabled(network, true)
    assertEquals("E_NETWORK_PERMISSION", start(source = source).error)
    assertTrue(providers.getLocationRequests(network).isEmpty())
  }

  @Test fun continuousWatchSurvivesColdStartAndDeliversSuccessiveGpsAndNetworkMeasurements() {
    val events = mutableListOf<Map<String, Any?>>()
    val stream = AndroidLocationStream(Handler(looper), events::add)
    stream.start(app, 3, 1000, 0.0)
    stream.start(app, 4, 1000, 0.0)
    assertEquals(1, providers.getLocationRequests(gps).size)
    assertEquals(1, providers.getLocationRequests(network).size)
    advance(90_000)
    sendFix(ageMs = 60_000, provider = network)
    assertTrue(events.isEmpty())
    sendFix(provider = network)
    advance(2_000)
    sendFix()
    assertEquals(2, events.size)
    val gpsCoords = events.last()["coords"] as Map<*, *>
    assertEquals(3.0, gpsCoords["accuracy"])
    assertEquals(System.currentTimeMillis().toDouble(), events.last()["timestamp"])
    stream.stop(app, 3)
    advance(2_000)
    sendFix()
    assertEquals(3, events.size)
    stream.stop(app, 4)
    assertTrue(providers.getLocationRequests(gps).isEmpty())
    assertTrue(providers.getLocationRequests(network).isEmpty())
    advance(2_000)
    sendFix()
    assertEquals(3, events.size)
  }

  @Test fun foregroundStreamRestartsWithActualPermissionAndReleasesTheLastSubscriber() {
    val events = mutableListOf<Map<String, Any?>>()
    val stream = AndroidLocationStream(Handler(looper), events::add)
    stream.start(app, 10, 1000, 0.0)
    stream.setForeground(app, false)
    assertTrue(providers.getLocationRequests(gps).isEmpty())
    assertTrue(providers.getLocationRequests(network).isEmpty())
    shadowOf(app).denyPermissions(Manifest.permission.ACCESS_FINE_LOCATION)
    stream.setForeground(app, true)
    assertTrue(providers.getLocationRequests(gps).isEmpty())
    assertEquals(1, providers.getLocationRequests(network).size)
    sendFix(provider = network)
    assertEquals(1, events.size)
    stream.close()
    stream.setForeground(app, true)
    assertTrue(providers.getLocationRequests(network).isEmpty())
  }

  @Test fun diagnosesSilentGpsSeparatelyFromOldNetworkCallbacksAndKeepsCountsAfterStop() {
    val stream = AndroidLocationStream(Handler(looper)) { }
    advance(650_000)
    stream.start(app, 1, 1000, 0.0)
    sendFix(ageMs = 632_000, provider = network)
    fun status(source: String) = (stream.status()["providers"] as Map<*, *>)[source] as Map<*, *>
    assertEquals("listening", status(gps)["state"])
    assertEquals(true, status(gps)["registered"])
    assertEquals(0, status(gps)["callbacks"])
    assertEquals(1, status(network)["callbacks"])
    assertEquals(1, status(network)["stale"])
    assertEquals(0, status(network)["emitted"])
    assertEquals(632_000L, status(network)["lastAgeMs"])
    advance(1_000)
    sendFix()
    assertEquals(1, status(gps)["emitted"])
    stream.stop(app, 1)
    assertEquals(false, status(gps)["registered"])
    assertEquals("stopped", status(gps)["state"])
    assertEquals(1, status(network)["stale"])
  }

  @Test fun registeredProvidersCanBecomeEnabledAfterStartup() {
    val events = mutableListOf<Map<String, Any?>>()
    listOf(gps, network, LocationManager.FUSED_PROVIDER).forEach {
      providers.setProviderEnabled(it, false)
    }
    val stream = AndroidLocationStream(Handler(looper), events::add)
    stream.start(app, 1, 1000, 0.0)
    assertEquals(1, providers.getLocationRequests(gps).size)
    providers.setProviderEnabled(gps, true)
    advance(1_000)
    sendFix()
    assertEquals(1, events.size)
    stream.close()
  }
}
