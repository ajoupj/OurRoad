package expo.modules.ourroadkakaomap

import com.kakao.vectormap.LatLng
import org.json.JSONArray
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [35], manifest = Config.NONE)
class KakaoRouteHitTest {
  private fun route(id: String, selected: Boolean, lat: Double) = JSONObject()
    .put("id", id).put("selected", selected).put("path", JSONArray().apply {
      for (longitude in listOf(128.0, 128.01)) {
        put(JSONObject().put("lat", lat).put("lng", longitude))
      }
    })

  @Test fun tapsKeepTheCurrentRouteOnASharedStreetButCanSelectADistinctAlternativeWithoutALabel() {
    val tap = LatLng.from(35.0, 128.005)
    val routes = JSONArray().put(route("other", false, 35.0)).put(route("selected", true, 35.00001))
    assertEquals("selected", findRouteNear(routes, tap, 12.0))
    val split = JSONArray().put(route("other", false, 35.0)).put(route("selected", true, 35.00007))
    assertEquals("other", findRouteNear(split, tap, 12.0))
    assertNull(findRouteNear(split, LatLng.from(35.001, 128.005), 12.0))
  }
}
