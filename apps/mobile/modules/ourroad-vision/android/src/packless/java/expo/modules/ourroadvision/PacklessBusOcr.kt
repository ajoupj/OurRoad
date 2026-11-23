package expo.modules.ourroadvision

import android.content.Context
import android.net.Uri
import com.google.mlkit.vision.common.InputImage
import com.google.mlkit.vision.text.TextRecognition
import com.google.mlkit.vision.text.korean.KoreanTextRecognizerOptions
import expo.modules.kotlin.Promise

internal object PacklessBusOcr {
  const val available = true

  fun recognize(context: Context, uri: String, promise: Promise) {
    val image = try {
      InputImage.fromFilePath(context, Uri.parse(uri))
    } catch (error: Exception) {
      reject(promise, error)
      return
    }
    val recognizer = TextRecognition.getClient(KoreanTextRecognizerOptions.Builder().build())
    try {
      recognizer.process(image).addOnCompleteListener { task ->
        recognizer.close()
        if (task.isSuccessful) promise.resolve(task.result.text)
        else reject(promise, task.exception)
      }
    } catch (error: Exception) {
      recognizer.close()
      reject(promise, error)
    }
  }

  private fun reject(promise: Promise, error: Exception?) {
    promise.reject("E_TEXT_RECOGNITION", "The bus photo could not be read.", error)
  }
}
