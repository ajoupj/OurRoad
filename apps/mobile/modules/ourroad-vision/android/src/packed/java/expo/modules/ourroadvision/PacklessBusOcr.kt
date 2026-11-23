package expo.modules.ourroadvision

import android.content.Context
import expo.modules.kotlin.Promise

internal object PacklessBusOcr {
  const val available = false

  @Suppress("UNUSED_PARAMETER")
  fun recognize(context: Context, uri: String, promise: Promise) {
    promise.reject("E_TEXT_RECOGNITION", "The bundled bus models provide text recognition.", null)
  }
}
