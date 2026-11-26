package expo.modules.ourroadkakaomap

import android.app.Activity
import android.location.LocationManager
import android.os.Handler
import android.os.Looper
import com.google.android.gms.common.api.CommonStatusCodes
import com.google.android.gms.common.api.ResolvableApiException
import com.google.android.gms.common.api.Status
import com.google.android.gms.tasks.TaskCompletionSource
import java.util.concurrent.TimeUnit
import org.junit.Assert.assertEquals
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.Robolectric
import org.robolectric.RobolectricTestRunner
import org.robolectric.Shadows.shadowOf
import org.robolectric.annotation.Config

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [31, 35], manifest = Config.NONE)
class AndroidLocationAccuracyTest {
  private val activity = Robolectric.buildActivity(Activity::class.java).setup().get()
  private val looper = Looper.getMainLooper()
  private val result = TaskCompletionSource<Boolean>()
  private val answers = mutableListOf<String>()
  private var checks = 0
  private var dialogs = 0
  private val settings = AndroidLocationAccuracy(Handler(looper), { checks++; result.task }, { _, _ -> dialogs++ })

  @Test fun checksHighAccuracyOnExplicitRequestEvenWithAnAlreadyEnabledNetworkProvider() {
    shadowOf(activity.getSystemService(LocationManager::class.java)).setProviderEnabled(LocationManager.NETWORK_PROVIDER, true)
    assertEquals(0, checks)
    settings.request(activity, answers::add)
    result.setResult(true)
    shadowOf(looper).idle()
    assertEquals(listOf("ready"), answers)
    assertEquals(0, dialogs)
  }

  @Test fun opensOneResolvableDialogAndPreservesCancellation() {
    settings.request(activity, answers::add)
    settings.request(activity, answers::add)
    result.setException(ResolvableApiException(Status(CommonStatusCodes.RESOLUTION_REQUIRED)))
    shadowOf(looper).idle()
    assertEquals(1, checks)
    assertEquals(1, dialogs)
    shadowOf(looper).idleFor(20, TimeUnit.SECONDS)
    settings.onActivityResult(1, Activity.RESULT_OK)
    assertEquals(emptyList<String>(), answers)
    settings.onActivityResult(RESOLVE_ACCURACY, Activity.RESULT_CANCELED)
    assertEquals(listOf("cancelled", "cancelled"), answers)
  }

  @Test fun acceptedDialogAndUnavailableCheckSettleExactlyOnce() {
    settings.request(activity, answers::add)
    result.setException(ResolvableApiException(Status(CommonStatusCodes.RESOLUTION_REQUIRED)))
    shadowOf(looper).idle()
    settings.onActivityResult(RESOLVE_ACCURACY, Activity.RESULT_OK)
    settings.close()
    assertEquals(listOf("ready"), answers)
    val silent = TaskCompletionSource<Boolean>()
    val unavailable = AndroidLocationAccuracy(Handler(looper), { silent.task })
    unavailable.request(activity, answers::add)
    shadowOf(looper).idleFor(10, TimeUnit.SECONDS)
    silent.setResult(true)
    shadowOf(looper).idle()
    assertEquals(listOf("ready", "unavailable"), answers)
  }
}
