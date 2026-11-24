#include <jni.h>
#include <whisper.h>

#include <algorithm>
#include <array>
#include <atomic>
#include <cstdint>
#include <mutex>
#include <new>
#include <string>
#include <thread>
#include <vector>

#ifdef OURROAD_WHISPER_KEY_HEADER
#include OURROAD_WHISPER_KEY_HEADER
#endif

namespace {
using Job = std::atomic_bool;

constexpr int kMaxPcmBytes = WHISPER_SAMPLE_RATE * 2 * 12;
constexpr int kMaxModelBytes = 64 * 1024 * 1024;
std::mutex inferenceMutex;

template <typename T>
struct WipedBuffer {
  explicit WipedBuffer(std::size_t size) : values(size) {}
  ~WipedBuffer() {
    for (volatile T& value : values) value = T{};
  }
  std::vector<T> values;
};

Job* jobFrom(jlong handle) {
  return reinterpret_cast<Job*>(static_cast<std::uintptr_t>(handle));
}

whisper_context* modelFrom(jlong handle) {
  return reinterpret_cast<whisper_context*>(static_cast<std::uintptr_t>(handle));
}

bool cancelled(void* userData) {
  return static_cast<Job*>(userData)->load(std::memory_order_relaxed);
}

jbyteArray asJavaBytes(JNIEnv* env, const std::string& text) {
  const auto length = static_cast<jsize>(text.size());
  auto result = env->NewByteArray(length);
  if (result && length > 0) {
    env->SetByteArrayRegion(result, 0, length, reinterpret_cast<const jbyte*>(text.data()));
  }
  return result;
}

jbyteArray fail(JNIEnv* env, const char* message) {
  if (env->ExceptionCheck()) return nullptr;
  if (const auto exception = env->FindClass("java/lang/IllegalStateException")) {
    env->ThrowNew(exception, message);
  }
  return nullptr;
}

whisper_context* loadModel(JNIEnv* env, Job* job, jbyteArray model) {
  if (!job || !model) return nullptr;
  const auto size = env->GetArrayLength(model);
  if (size <= 0 || size > kMaxModelBytes) return nullptr;

  const std::lock_guard<std::mutex> lock(inferenceMutex);
  if (cancelled(job)) return nullptr;
  WipedBuffer<std::uint8_t> rawModel(static_cast<std::size_t>(size));
  env->GetByteArrayRegion(model, 0, size, reinterpret_cast<jbyte*>(rawModel.values.data()));
  if (env->ExceptionCheck()) return nullptr;

  whisper_log_set([](ggml_log_level, const char*, void*) {}, nullptr);
  auto contextParams = whisper_context_default_params();
  contextParams.use_gpu = false;
  return whisper_init_from_buffer_with_params(rawModel.values.data(), rawModel.values.size(), contextParams);
}

jbyteArray transcribe(JNIEnv* env, Job* job, whisper_context* context, jbyteArray pcm) {
  if (!job || !context || !pcm) return fail(env, "Invalid Whisper input");
  if (cancelled(job)) return asJavaBytes(env, {});
  const int pcmLength = env->GetArrayLength(pcm);
  if (pcmLength < 2 || pcmLength > kMaxPcmBytes || pcmLength % 2 != 0) {
    return fail(env, "Invalid Whisper input size");
  }

  WipedBuffer<std::uint8_t> bytes(static_cast<std::size_t>(pcmLength));
  env->GetByteArrayRegion(pcm, 0, pcmLength, reinterpret_cast<jbyte*>(bytes.values.data()));
  if (env->ExceptionCheck()) return nullptr;

  WipedBuffer<float> samples(bytes.values.size() / 2);
  for (std::size_t i = 0; i < samples.values.size(); ++i) {
    const int value = bytes.values[i * 2] | (static_cast<int>(bytes.values[i * 2 + 1]) << 8);
    samples.values[i] = static_cast<float>(value < 32768 ? value : value - 65536) / 32768.0f;
  }

  const std::lock_guard<std::mutex> lock(inferenceMutex);
  if (cancelled(job)) return asJavaBytes(env, {});

  auto params = whisper_full_default_params(WHISPER_SAMPLING_BEAM_SEARCH);
  params.beam_search.beam_size = 5;
  params.language = "ko";
  params.translate = false;
  params.no_context = true;
  params.no_timestamps = true;
  params.print_special = false;
  params.print_progress = false;
  params.print_realtime = false;
  params.print_timestamps = false;
  params.n_threads = static_cast<int>(std::clamp(std::thread::hardware_concurrency(), 1u, 4u));
  params.abort_callback = cancelled;
  params.abort_callback_user_data = job;
  const int status = whisper_full(context, params, samples.values.data(), static_cast<int>(samples.values.size()));
  if (cancelled(job)) return asJavaBytes(env, {});
  if (status != 0) return fail(env, "Local Whisper transcription failed");

  std::string text;
  const int segmentCount = whisper_full_n_segments(context);
  for (int i = 0; i < segmentCount; ++i) {
    if (const auto segment = whisper_full_get_segment_text(context, i)) text += segment;
  }
  return asJavaBytes(env, text);
}
}  // namespace

extern "C" JNIEXPORT jlong JNICALL
Java_expo_modules_ourroadplacewhisper_OurRoadPlaceWhisperModule_nativeCreateJob(JNIEnv*, jobject) {
  return static_cast<jlong>(reinterpret_cast<std::uintptr_t>(new (std::nothrow) Job(false)));
}

extern "C" JNIEXPORT void JNICALL
Java_expo_modules_ourroadplacewhisper_OurRoadPlaceWhisperModule_nativeCancelJob(
    JNIEnv*, jobject, jlong handle) {
  if (auto job = jobFrom(handle)) job->store(true, std::memory_order_relaxed);
}

extern "C" JNIEXPORT void JNICALL
Java_expo_modules_ourroadplacewhisper_OurRoadPlaceWhisperModule_nativeReleaseJob(
    JNIEnv*, jobject, jlong handle) {
  delete jobFrom(handle);
}

extern "C" JNIEXPORT jbyteArray JNICALL
Java_expo_modules_ourroadplacewhisper_OurRoadPlaceWhisperModule_nativeBundledModelKey(
    JNIEnv* env, jobject) {
#ifdef OURROAD_WHISPER_KEY_HEADER
  const volatile std::uint8_t* mask = ourroad::whisper_bundle::mask.data();
  const volatile std::uint8_t* masked = ourroad::whisper_bundle::masked.data();
  std::array<jbyte, 32> key{};
  const auto output = env->NewByteArray(static_cast<jsize>(key.size()));
  if (!output) return nullptr;
  for (std::size_t i = 0; i < key.size(); ++i) key[i] = static_cast<jbyte>(mask[i] ^ masked[i]);
  env->SetByteArrayRegion(output, 0, static_cast<jsize>(key.size()), key.data());
  for (volatile jbyte& value : key) value = 0;
  return output;
#else
  return env->NewByteArray(0);
#endif
}

extern "C" JNIEXPORT jlong JNICALL
Java_expo_modules_ourroadplacewhisper_OurRoadPlaceWhisperModule_nativeLoadModel(
    JNIEnv* env, jobject, jlong handle, jbyteArray model) {
  try {
    return static_cast<jlong>(reinterpret_cast<std::uintptr_t>(loadModel(env, jobFrom(handle), model)));
  } catch (...) {
    return 0;
  }
}

extern "C" JNIEXPORT void JNICALL
Java_expo_modules_ourroadplacewhisper_OurRoadPlaceWhisperModule_nativeReleaseModel(
    JNIEnv*, jobject, jlong handle) {
  if (auto context = modelFrom(handle)) whisper_free(context);
}

extern "C" JNIEXPORT jbyteArray JNICALL
Java_expo_modules_ourroadplacewhisper_OurRoadPlaceWhisperModule_nativeTranscribe(
    JNIEnv* env, jobject, jlong handle, jlong modelHandle, jbyteArray pcm) {
  try {
    return transcribe(env, jobFrom(handle), modelFrom(modelHandle), pcm);
  } catch (...) {
    return fail(env, "Local Whisper transcription failed");
  }
}
