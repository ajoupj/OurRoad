package expo.modules.ourroadplacewhisper

import android.content.Context
import android.util.Base64
import expo.modules.kotlin.Promise
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import java.util.concurrent.Executors
import java.util.concurrent.RejectedExecutionException

class OurRoadPlaceWhisperModule : Module() {
  private class Job(val handle: Long) {
    var cancelled = false
  }

  private class BundledModelUnavailable(cause: Exception? = null) :
    Exception("The bundled Whisper model could not be loaded", cause)

  private val worker = Executors.newSingleThreadExecutor()
  private val jobsLock = Any()
  private val jobs = mutableMapOf<String, Job>()
  private val cancelledBeforeStart = LinkedHashSet<String>()
  private var closed = false

  override fun definition() = ModuleDefinition {
    Name("OurRoadPlaceWhisper")

    Function("hasBundledModel") { BuildConfig.BUNDLED_WHISPER_MODEL }

    AsyncFunction("transcribeAsync") { requestId: String, pcm16Base64: String, promise: Promise ->
      submit(requestId, pcm16Base64, promise)
    }

    Function("cancel") { requestId: String -> cancel(requestId) }

    OnDestroy {
      synchronized(jobsLock) {
        closed = true
        jobs.values.forEach(::abort)
        cancelledBeforeStart.clear()
        worker.shutdown()
      }
    }
  }

  private fun submit(requestId: String, pcm16Base64: String, promise: Promise) {
    if (requestId.length !in 1..MAX_REQUEST_ID_LENGTH || pcm16Base64.length !in 1..MAX_BASE64_LENGTH) {
      promise.reject("E_WHISPER_INPUT", "Invalid local Whisper request", null)
      return
    }

    synchronized(jobsLock) {
      if (closed || cancelledBeforeStart.remove(requestId)) {
        promise.resolve("")
        return
      }
      val context = appContext.reactContext?.applicationContext
      if (!BuildConfig.BUNDLED_WHISPER_MODEL || context == null) {
        promise.reject("E_WHISPER_MODEL_UNAVAILABLE", "The bundled Whisper model is unavailable", null)
        return
      }
      if (requestId in jobs || jobs.size >= MAX_PENDING_JOBS) {
        promise.reject("E_WHISPER_BUSY", "Local Whisper is busy", null)
        return
      }
      val handle = nativeCreateJob()
      if (handle == 0L) {
        promise.reject("E_WHISPER_TRANSCRIBE", "Could not allocate a Whisper request", null)
        return
      }
      val job = Job(handle)
      jobs[requestId] = job
      try {
        worker.execute {
          val result = runCatching {
            if (synchronized(jobsLock) { job.cancelled }) return@runCatching ""
            transcribe(context, job, pcm16Base64)
          }
          val wasCancelled = synchronized(jobsLock) {
            jobs.remove(requestId)
            nativeReleaseJob(handle)
            job.cancelled
          }
          if (wasCancelled) {
            promise.resolve("")
          } else {
            result.fold(
              onSuccess = { promise.resolve(it) },
              onFailure = { error ->
                if (error is BundledModelUnavailable) {
                  promise.reject("E_WHISPER_MODEL_UNAVAILABLE", "The bundled Whisper model is unavailable", null)
                } else {
                  promise.reject("E_WHISPER_TRANSCRIBE", "Local Whisper transcription failed", error)
                }
              },
            )
          }
        }
      } catch (error: RejectedExecutionException) {
        jobs.remove(requestId)
        nativeReleaseJob(handle)
        promise.reject("E_WHISPER_BUSY", "Local Whisper could not accept the request", error)
      }
    }
  }

  private fun transcribe(context: Context, job: Job, pcm16Base64: String): String {
    val pcm = Base64.decode(pcm16Base64, Base64.DEFAULT)
    try {
      require(pcm.size in 2..MAX_PCM_BYTES && pcm.size % 2 == 0)
      val model = loadBundledModel(context, job)
      if (model == 0L) return ""
      try {
        WhisperModelStore.removeObsoletePlaintext(context)
        return nativeTranscribe(job.handle, model, pcm).toString(Charsets.UTF_8).trim()
      } finally {
        nativeReleaseModel(model)
      }
    } finally {
      pcm.fill(0)
    }
  }

  private fun loadBundledModel(context: Context, job: Job): Long {
    try {
      val key = nativeBundledModelKey()
      val model = try {
        WhisperModelStore.readBundledModel(context, key)
      } finally {
        key.fill(0)
      }
      try {
        if (synchronized(jobsLock) { job.cancelled }) return 0L
        val handle = nativeLoadModel(job.handle, model)
        if (handle == 0L) throw BundledModelUnavailable()
        return handle
      } finally {
        model.fill(0)
      }
    } catch (error: BundledModelUnavailable) {
      throw error
    } catch (error: Exception) {
      throw BundledModelUnavailable(error)
    }
  }

  private fun cancel(requestId: String) {
    if (requestId.length !in 1..MAX_REQUEST_ID_LENGTH) return
    synchronized(jobsLock) {
      if (closed) return
      val job = jobs[requestId]
      if (job != null) {
        abort(job)
      } else {
        // A synchronous cancellation can arrive before Expo dispatches the async request.
        if (cancelledBeforeStart.size == MAX_CANCELLED_IDS) {
          cancelledBeforeStart.remove(cancelledBeforeStart.first())
        }
        cancelledBeforeStart.add(requestId)
      }
    }
  }

  private fun abort(job: Job) {
    job.cancelled = true
    nativeCancelJob(job.handle)
  }

  private external fun nativeCreateJob(): Long
  private external fun nativeCancelJob(handle: Long)
  private external fun nativeReleaseJob(handle: Long)
  private external fun nativeBundledModelKey(): ByteArray
  private external fun nativeLoadModel(handle: Long, model: ByteArray): Long
  private external fun nativeReleaseModel(modelHandle: Long)
  private external fun nativeTranscribe(handle: Long, modelHandle: Long, pcm: ByteArray): ByteArray

  companion object {
    private const val MAX_PCM_BYTES = 16000 * 2 * 12
    private const val MAX_BASE64_LENGTH = ((MAX_PCM_BYTES + 2) / 3) * 4
    private const val MAX_REQUEST_ID_LENGTH = 128
    private const val MAX_PENDING_JOBS = 2
    private const val MAX_CANCELLED_IDS = 32

    init {
      System.loadLibrary("ourroadplacewhisper")
    }
  }
}
