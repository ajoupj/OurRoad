package expo.modules.ourroadkakaomap

import android.app.Activity
import android.os.Handler
import com.google.android.gms.common.api.ResolvableApiException
import com.google.android.gms.location.LocationRequest
import com.google.android.gms.location.LocationServices
import com.google.android.gms.location.LocationSettingsRequest
import com.google.android.gms.location.Priority
import com.google.android.gms.tasks.Task

internal const val RESOLVE_ACCURACY = 0x4F52

/** Runs on the main thread, and only after an explicit tap. */
internal class AndroidLocationAccuracy(
  private val handler: Handler,
  private val check: (Activity) -> Task<*> = { activity ->
    val walk = LocationRequest.Builder(Priority.PRIORITY_HIGH_ACCURACY, 1_000L).build()
    val request = LocationSettingsRequest.Builder().addLocationRequest(walk).setAlwaysShow(true).build()
    LocationServices.getSettingsClient(activity).checkLocationSettings(request)
  },
  private val launch: (ResolvableApiException, Activity) -> Unit = { resolution, activity ->
    resolution.startResolutionForResult(activity, RESOLVE_ACCURACY)
  },
) {
  private var waiters: MutableList<(String) -> Unit>? = null
  private var awaitingDialog = false
  private val timeout = Runnable { finish("unavailable") }

  fun request(activity: Activity?, resolve: (String) -> Unit) {
    if (activity == null || activity.isFinishing || activity.isDestroyed) {
      resolve("unavailable")
      return
    }
    waiters?.let { it.add(resolve); return }
    val current = mutableListOf(resolve)
    waiters = current
    handler.postDelayed(timeout, 10_000L)
    try {
      check(activity).addOnCompleteListener { result ->
        if (waiters !== current) return@addOnCompleteListener
        handler.removeCallbacks(timeout)
        val error = result.exception
        when {
          result.isSuccessful -> finish("ready")
          error is ResolvableApiException && !activity.isDestroyed && !activity.isFinishing -> {
            try {
              awaitingDialog = true
              launch(error, activity)
            } catch (_: Exception) { finish("unavailable") }
          }
          else -> finish("unavailable")
        }
      }
    } catch (_: RuntimeException) { finish("unavailable") }
  }

  fun onActivityResult(code: Int, result: Int) {
    if (code == RESOLVE_ACCURACY && awaitingDialog) {
      finish(if (result == Activity.RESULT_OK) "ready" else "cancelled")
    }
  }

  fun close() = finish("unavailable")

  private fun finish(outcome: String) {
    val current = waiters ?: return
    waiters = null
    awaitingDialog = false
    handler.removeCallbacks(timeout)
    current.forEach { it(outcome) }
  }
}
