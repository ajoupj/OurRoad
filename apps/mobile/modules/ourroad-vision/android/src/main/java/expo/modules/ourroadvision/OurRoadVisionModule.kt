package expo.modules.ourroadvision

import android.content.Context
import android.content.pm.PackageManager
import android.graphics.Bitmap
import android.net.Uri
import android.os.Build
import expo.modules.kotlin.Promise
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import org.json.JSONArray
import org.json.JSONObject
import java.io.ByteArrayOutputStream
import java.io.DataInputStream
import java.io.File
import java.io.InputStream
import java.security.MessageDigest
import java.util.concurrent.Executors
import java.util.concurrent.CompletableFuture
import java.util.concurrent.RejectedExecutionException
import java.util.concurrent.atomic.AtomicBoolean
import javax.crypto.Cipher
import javax.crypto.spec.GCMParameterSpec
import javax.crypto.spec.SecretKeySpec

private const val ASSET_ROOT = "ourroad-vision"
private const val MAX_MODEL_BYTES = 64 * 1024 * 1024
private const val VULKAN_1_1 = (1 shl 22) or (1 shl 12)
private val ROLES = setOf("detector", "recognizer", "landcover")
private val BUS_ROLES = listOf("detector", "recognizer")
private val HEX = Regex("[0-9a-f]{64}")

private class VisionFailure(val code: String, message: String) : Exception(message)
internal class LiveBusFrameFailure(val code: String) : Exception(code)
private data class ModelFile(val role: String, val manifest: String, val file: String, val sha: String, val bytes: Int)
private data class Pack(val id: String, val roles: Map<String, ModelFile>, val bus: JSONObject)

/** Loads local QA model assets using per-pack test keys from the native library. */
class OurRoadVisionModule : Module() {
  private val worker = Executors.newSingleThreadExecutor { task -> Thread(task, "OurRoadVision") }
  private val busy = AtomicBoolean(false)
  private val closed = AtomicBoolean(false)
  private val lifecycleLock = Any()
  private val shutdownCleanup = CompletableFuture<Boolean>()
  private var nativeHandle = 0L
  private var pack: Pack? = null
  private val loadedRoles = mutableSetOf<String>()

  override fun definition() = ModuleDefinition {
    Name("OurRoadVision")

    Function("isAvailable") { hasPack() }
    Function("isLiveBusCameraAvailable") { hasPack() }
    Function("isBusTextRecognitionAvailable") { PacklessBusOcr.available }
    AsyncFunction("prepare") { promise: Promise -> submit(promise) { prepare(); runtime() } }
    AsyncFunction("runtimeInfo") { promise: Promise -> submit(promise) { runtime() } }
    AsyncFunction("recognizeBusPhoto") { uri: String, promise: Promise ->
      submit(promise) { predict(uri, "bus", BUS_ROLES) }
    }
    AsyncFunction("recognizeBusTextInPhoto") { uri: String, promise: Promise ->
      PacklessBusOcr.recognize(context(), uri, promise)
    }
    AsyncFunction("classifyLandcoverPhoto") { uri: String, promise: Promise ->
      submit(promise) { predict(uri, "landcover", listOf("landcover")) }
    }
    AsyncFunction("release") { promise: Promise ->
      release(promise)
    }
    View(OurRoadBusCameraView::class) {
      Name("OurRoadBusCameraView")
      Events("onCameraReady", "onCameraError", "onBusResult")
      Prop("active") { view: OurRoadBusCameraView, active: Boolean ->
        view.setRunning(active, LiveBusAnalyzer(::analyzeLiveBus)) { release() }
      }
    }
    OnDestroy { destroy() }
  }

  private fun context(): Context = appContext.reactContext?.applicationContext
    ?: throw VisionFailure("E_CONTEXT", "The native Android context is unavailable.")

  private fun hasPack(): Boolean {
    if (!BuildConfig.QA_OFFLINE_PACK_ENABLED || closed.get()) return false
    return try { context().assets.open("$ASSET_ROOT/pack.json").use { true } } catch (_: Exception) { false }
  }

  private fun <T> schedule(operation: () -> T, complete: (Result<T>) -> Unit): Boolean {
    synchronized(lifecycleLock) {
      if (closed.get() || !busy.compareAndSet(false, true)) return false
      return try {
        worker.execute {
          val outcome = try { Result.success(operation()) }
          catch (error: Exception) { Result.failure(error) }
          finally { busy.set(false) }
          complete(outcome)
        }
        true
      } catch (_: RejectedExecutionException) {
        busy.set(false)
        false
      }
    }
  }

  private fun submit(promise: Promise, operation: () -> Any?) {
    val accepted = schedule(operation) { outcome ->
      outcome.onSuccess { promise.resolve(it) }.onFailure { error ->
        if (error is VisionFailure) promise.reject(error.code, error.message, null)
        else promise.reject("E_NATIVE_VISION", "The native vision operation failed.", null)
      }
    }
    if (!accepted) {
      if (closed.get()) promise.reject("E_CLOSED", "The native vision module is closed.", null)
      else promise.reject("E_BUSY", "A native vision operation is already running.", null)
    }
  }

  private fun analyzeLiveBus(bitmap: Bitmap, clockwiseRotation: Int, complete: (Result<String>) -> Unit): Boolean {
    return schedule({
      try {
        prepare()
        BUS_ROLES.forEach(::ensureRole)
        nativePredictBusFrame(nativeHandle, bitmap, clockwiseRotation)
      } catch (error: VisionFailure) {
        throw LiveBusFrameFailure(error.code)
      } catch (_: Exception) {
        throw LiveBusFrameFailure("E_INFERENCE")
      } finally {
        bitmap.recycle()
      }
    }, complete)
  }

  private fun release(promise: Promise? = null) {
    synchronized(lifecycleLock) {
      if (closed.get()) {
        if (promise == null) return
        // The destroy callback has already queued cleanup. Resolve only after it finishes.
        shutdownCleanup.whenComplete { existed, error ->
          if (error == null) promise.resolve(existed)
          else promise.reject("E_RELEASE", "The native vision session could not be released.", null)
        }
        return
      }
      // Cleanup is never rejected as E_BUSY: it waits behind prepare/inference on the same worker.
      worker.execute {
        try {
          val existed = pack != null || nativeHandle != 0L
          clearState()
          promise?.resolve(existed)
        } catch (_: Exception) {
          promise?.reject("E_RELEASE", "The native vision session could not be released.", null)
        }
      }
    }
  }

  private fun destroy() {
    synchronized(lifecycleLock) {
      if (!closed.compareAndSet(false, true)) return
      worker.execute {
        try {
          val existed = pack != null || nativeHandle != 0L
          clearState()
          shutdownCleanup.complete(existed)
        } catch (error: Exception) { shutdownCleanup.completeExceptionally(error) }
      }
      worker.shutdown()
    }
  }

  private fun bounded(input: InputStream, maximum: Int): ByteArray = input.use { stream ->
    val out = ByteArrayOutputStream(minOf(maximum, 64 * 1024))
    val block = ByteArray(16 * 1024)
    var total = 0
    while (true) {
      val count = stream.read(block)
      if (count < 0) break
      if (count == 0) continue
      if (count > maximum - total) throw VisionFailure("E_SIZE", "The local asset exceeds its size limit.")
      out.write(block, 0, count)
      total += count
    }
    out.toByteArray()
  }

  private fun integer(json: JSONObject, name: String, maximum: Int): Int {
    val raw = json.get(name) as? Number ?: throw VisionFailure("E_PACK", "The model pack has invalid numeric metadata.")
    val value = raw.toDouble()
    if (!value.isFinite() || value % 1.0 != 0.0 || value < 1 || value > maximum) {
      throw VisionFailure("E_PACK", "The model pack has invalid numeric metadata.")
    }
    return value.toInt()
  }

  private fun readPack(): Pack {
    val bytes = bounded(context().assets.open("$ASSET_ROOT/pack.json"), 64 * 1024)
    val json = JSONObject(String(bytes, Charsets.UTF_8))
    if (json.get("version") != 1) throw VisionFailure("E_PACK", "The model pack version is unsupported.")
    val id = json.getString("packId")
    if (!HEX.matches(id)) throw VisionFailure("E_PACK", "The model pack identity is invalid.")
    val roles = json.getJSONObject("roles")
    if (roles.keys().asSequence().toSet() != ROLES) {
      throw VisionFailure("E_PACK", "The model pack must contain the three required roles.")
    }
    val files = linkedMapOf<String, ModelFile>()
    for (role in ROLES) {
      val item = roles.getJSONObject(role)
      val manifest = item.getString("manifest")
      val file = item.getString("file")
      val hash = item.getString("modelSha256")
      if (manifest != "$role.json" || file != "$role.model" || !HEX.matches(hash)) {
        throw VisionFailure("E_PACK", "The model asset names or hashes are invalid.")
      }
      files[role] = ModelFile(role, manifest, file, hash, integer(item, "modelBytes", MAX_MODEL_BYTES))
    }
    return Pack(id, files, if (json.has("busOptions")) json.getJSONObject("busOptions") else JSONObject())
  }

  private fun probability(json: JSONObject, name: String, fallback: Double, maximum: Double = 1.0): Double {
    if (!json.has(name)) return fallback
    val value = (json.get(name) as? Number)?.toDouble()
      ?: throw VisionFailure("E_PACK", "The bus operating options are invalid.")
    if (!value.isFinite() || value < 0 || value > maximum) throw VisionFailure("E_PACK", "The bus operating options are invalid.")
    return value
  }

  private fun configureBus(options: JSONObject) {
    val ids = if (options.has("routeClassIds")) options.getJSONArray("routeClassIds") else JSONArray().put(0)
    if (ids.length() !in 1..32) throw VisionFailure("E_PACK", "The route class list is invalid.")
    val classes = IntArray(ids.length()) { index ->
      val value = (ids.get(index) as? Number)?.toDouble() ?: -1.0
      if (!value.isFinite() || value < 0 || value > 65535 || value % 1.0 != 0.0) {
        throw VisionFailure("E_PACK", "The route class list is invalid.")
      }
      value.toInt()
    }
    val count = if (options.has("maxDetections")) integer(options, "maxDetections", 12) else 6
    nativeConfigure(nativeHandle, probability(options, "confidenceThreshold", 0.4738057255744934),
      probability(options, "recognitionThreshold", 0.8), probability(options, "nmsThreshold", 0.6),
      probability(options, "cropPaddingRatio", 0.08, 0.25), count, classes)
  }

  private fun prepare() {
    if (pack != null) return
    if (!hasPack()) throw VisionFailure("E_UNAVAILABLE", "This Android build does not contain a native QA model pack.")
    try {
      val selected = readPack()
      val webGpuEligible = Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q &&
        context().packageManager.hasSystemFeature(PackageManager.FEATURE_VULKAN_HARDWARE_VERSION, VULKAN_1_1)
      nativeHandle = nativeCreate(webGpuEligible)
      if (nativeHandle == 0L) throw VisionFailure("E_PREPARE", "The native engine could not be created.")
      configureBus(selected.bus)
      pack = selected
    } catch (error: Exception) {
      clearState()
      if (error is VisionFailure) throw error
      throw VisionFailure("E_PREPARE", "The native QA model pack could not be prepared.")
    }
  }

  private fun ensureRole(role: String) {
    if (role in loadedRoles) return
    val selected = pack ?: throw VisionFailure("E_NOT_READY", "Prepare the native model pack first.")
    val model = selected.roles[role] ?: throw VisionFailure("E_ROLE_UNAVAILABLE", "This model role is not included in the native pack.")
    var envelope: ByteArray? = null
    var plaintext: ByteArray? = null
    try {
      val manifest = bounded(context().assets.open("$ASSET_ROOT/${model.manifest}"), 2 * 1024 * 1024)
      val metadata = JSONObject(String(manifest, Charsets.UTF_8))
      if (metadata.getString("model_sha256") != model.sha || metadata.getString("model") != "model.onnx") {
        throw VisionFailure("E_MODEL_INTEGRITY", "The native model manifest does not match this pack.")
      }
      val directory = File(context().cacheDir, "$ASSET_ROOT/${selected.id}")
      if (!directory.isDirectory && !directory.mkdirs()) throw VisionFailure("E_CACHE", "The native manifest cache is unavailable.")
      val manifestFile = File(directory, model.manifest)
      manifestFile.writeBytes(manifest) // Metadata only; never write an ONNX or a key.
      envelope = bounded(context().assets.open("$ASSET_ROOT/${model.file}"), model.bytes + 36)
      val key = nativeOfflineModelKey(selected.id, role)
      val decoded = try {
        if (key.size != 32) throw VisionFailure("E_MODEL_INTEGRITY", "The native model key does not match this pack.")
        ModelEnvelope.decrypt(envelope, key, model.bytes, model.sha)
      } finally {
        key.fill(0)
      }
      plaintext = decoded
      nativeLoad(nativeHandle, role, manifestFile.absolutePath, decoded)
      loadedRoles.add(role)
    } catch (error: Exception) {
      clearState()
      if (error is VisionFailure) throw error
      throw VisionFailure("E_MODEL_LOAD", "The native model could not be authenticated or loaded.")
    } finally {
      plaintext?.fill(0)
      envelope?.fill(0)
    }
  }

  private fun readPhoto(uri: String): ByteArray {
    if (uri.length > 8192) throw VisionFailure("E_IMAGE_URI", "The local photo URI is invalid.")
    val parsed = Uri.parse(uri)
    val ctx = context()
    val stream = when (parsed.scheme) {
      "file", null -> {
        if (parsed.scheme == "file" && !parsed.host.isNullOrEmpty()) throw VisionFailure("E_IMAGE_URI", "Only local photos are accepted.")
        val file = File(if (parsed.scheme == null) uri else parsed.path ?: "").canonicalFile
        val allowed = listOf(ctx.cacheDir.canonicalFile, ctx.filesDir.canonicalFile).any { root ->
          file.path.startsWith(root.path + File.separator)
        }
        if (!allowed || !file.isFile || file.length() !in 1..MAX_MODEL_BYTES.toLong()) {
          throw VisionFailure("E_IMAGE_URI", "Choose a local camera photo from this app.")
        }
        file.inputStream()
      }
      "content" -> ctx.contentResolver.openInputStream(parsed)
        ?: throw VisionFailure("E_IMAGE_URI", "The local photo could not be opened.")
      else -> throw VisionFailure("E_IMAGE_URI", "Only local file or content photo URIs are accepted.")
    }
    return bounded(stream, MAX_MODEL_BYTES)
  }

  private fun predict(uri: String, operation: String, roles: List<String>): String {
    prepare()
    roles.forEach { ensureRole(it) }
    val image = try { readPhoto(uri) } catch (error: VisionFailure) { throw error }
      catch (_: Exception) { throw VisionFailure("E_IMAGE_URI", "The local photo could not be read.") }
    return try { nativePredict(nativeHandle, operation, image) }
    catch (_: Exception) { throw VisionFailure("E_INFERENCE", "The native engine could not analyze this photo.") }
    finally { image.fill(0) }
  }

  private fun runtime(): String {
    val info = if (nativeHandle == 0L) JSONObject().put("engine", "opencv").put("provider", "opencv")
      .put("device", "cpu").put("loadedModels", JSONArray()) else JSONObject(nativeRuntimeInfo(nativeHandle))
    info.put("available", hasPack()).put("prepared", pack != null)
      .put("packId", pack?.id ?: JSONObject.NULL).put("keyDelivery", "qa-native-pack")
      .put("modelStorage", "encrypted-apk-assets").put("activationsAndCompute", "float32")
      .put("availableRoles", JSONArray(pack?.roles?.keys?.toList() ?: emptyList<String>()))
    return info.toString()
  }

  private fun clearState() {
    val previous = nativeHandle
    nativeHandle = 0L
    try { if (previous != 0L) nativeDestroy(previous) }
    finally {
      loadedRoles.clear()
      pack = null
    }
  }

  private external fun nativeCreate(webGpuEligible: Boolean): Long
  private external fun nativeDestroy(handle: Long)
  private external fun nativeConfigure(handle: Long, confidence: Double, recognition: Double, nms: Double,
    padding: Double, maxDetections: Int, ids: IntArray): String
  private external fun nativeOfflineModelKey(packId: String, role: String): ByteArray
  private external fun nativeLoad(handle: Long, role: String, manifestPath: String, model: ByteArray): String
  private external fun nativePredict(handle: Long, operation: String, image: ByteArray): String
  private external fun nativePredictBusFrame(handle: Long, bitmap: Bitmap, clockwiseRotation: Int): String
  private external fun nativeRuntimeInfo(handle: Long): String

  companion object { init { System.loadLibrary("ourroadvision") } }
}

object ModelEnvelope {
  private val magic = "ORRMOD01".toByteArray(Charsets.US_ASCII)
  private const val HEADER_BYTES = 36
  private fun sha256(bytes: ByteArray): String = MessageDigest.getInstance("SHA-256")
    .digest(bytes).joinToString("") { "%02x".format(it.toInt() and 255) }

  fun decrypt(envelope: ByteArray, key: ByteArray, expectedBytes: Int, hash: String): ByteArray {
    if (expectedBytes !in 1..MAX_MODEL_BYTES || envelope.size != expectedBytes + HEADER_BYTES) {
      throw VisionFailure("E_MODEL_INTEGRITY", "The encrypted model metadata is invalid.")
    }
    return decrypt(envelope.inputStream(), key, expectedBytes, hash)
  }

  fun decrypt(stream: InputStream, key: ByteArray, expectedBytes: Int, hash: String): ByteArray =
    DataInputStream(stream).use { input ->
      if (key.size != 32 || expectedBytes !in 1..MAX_MODEL_BYTES || !HEX.matches(hash)) {
        throw VisionFailure("E_MODEL_INTEGRITY", "The encrypted model metadata is invalid.")
      }
      // ORRMOD01 stores tag before ciphertext; Java GCM accepts ciphertext then tag.
      val header = ByteArray(HEADER_BYTES)
      val sealed = ByteArray(expectedBytes + 16)
      var plaintext: ByteArray? = null
      try {
        input.readFully(header)
        if (!header.copyOfRange(0, magic.size).contentEquals(magic)) {
          throw VisionFailure("E_MODEL_INTEGRITY", "The encrypted model metadata is invalid.")
        }
        input.readFully(sealed, 0, expectedBytes)
        if (input.read() != -1) {
          throw VisionFailure("E_MODEL_INTEGRITY", "The encrypted model metadata is invalid.")
        }
        header.copyInto(sealed, expectedBytes, 20, HEADER_BYTES)
        val cipher = Cipher.getInstance("AES/GCM/NoPadding")
        cipher.init(Cipher.DECRYPT_MODE, SecretKeySpec(key, "AES"), GCMParameterSpec(128, header, 8, 12))
        cipher.updateAAD(magic)
        plaintext = cipher.doFinal(sealed)
        if (plaintext.size != expectedBytes || sha256(plaintext) != hash) {
          throw VisionFailure("E_MODEL_INTEGRITY", "The decrypted model hash does not match this pack.")
        }
        plaintext.also { plaintext = null }
      } catch (error: VisionFailure) {
        throw error
      } catch (_: Exception) {
        throw VisionFailure("E_MODEL_INTEGRITY", "The encrypted model could not be authenticated.")
      } finally {
        sealed.fill(0)
        plaintext?.fill(0)
      }
    }
}
