package expo.modules.ourroadplacewhisper

import android.content.Context
import expo.modules.ourroadvision.ModelEnvelope
import org.json.JSONObject
import java.io.File

internal object WhisperModelStore {
  private const val ASSET_ROOT = "ourroad-place-whisper"
  private const val LEGACY_MODEL_NAME = "whisper-tiny-q5_1-f281eb4.bin"
  private const val LEGACY_EXPO_ASSET_NAME = "ExponentAsset-531c3bec8666a67ed7f0c0779c58fd61.bin"

  fun readBundledModel(context: Context, key: ByteArray): ByteArray {
    val metadata = context.assets.open("$ASSET_ROOT/model.json").bufferedReader().use {
      JSONObject(it.readText())
    }
    val bytes = metadata.getInt("modelBytes")
    val hash = metadata.getString("modelSha256")
    return ModelEnvelope.decrypt(context.assets.open("$ASSET_ROOT/whisper.model"), key, bytes, hash)
  }

  fun removeObsoletePlaintext(context: Context) {
    val oldDirectory = File(context.noBackupFilesDir, "whisper")
    listOf(
      File(oldDirectory, LEGACY_MODEL_NAME),
      File(oldDirectory, ".$LEGACY_MODEL_NAME.part"),
      File(context.cacheDir, LEGACY_EXPO_ASSET_NAME),
    ).forEach { file -> runCatching { file.delete() } }
  }
}
