#include "VisionSession.hpp"

#include <ourroad/ImageInput.hpp>
#if defined(OURROADENGINE_ANDROID_ACCELERATOR)
#include <ourroad/AndroidOnnxAccelerator.hpp>
#endif
#include <android/bitmap.h>
#include <jni.h>
#include <opencv2/imgproc.hpp>

#if defined(OURROAD_OFFLINE_MODEL_KEYS)
#include "OurRoadOfflineModelKeys.hpp"
#include <algorithm>
#endif

#include <cstdint>
#include <stdexcept>
#include <string>
#include <vector>

namespace {
using ourroad::expo::VisionSession;
VisionSession& session(jlong handle) {
    if (!handle) throw std::logic_error("Native session is not prepared.");
    return *reinterpret_cast<VisionSession*>(static_cast<std::uintptr_t>(handle));
}
std::string string(JNIEnv* env, jstring value) {
    if (!value) throw std::invalid_argument("A native string argument is missing.");
    const char* raw = env->GetStringUTFChars(value, nullptr);
    if (!raw) throw std::runtime_error("Cannot read native string argument.");
    std::string result(raw);
    env->ReleaseStringUTFChars(value, raw);
    return result;
}
struct WipedBytes {
    std::vector<unsigned char> value;
    ~WipedBytes() { for (volatile unsigned char& c : value) c = 0; }
};
void bytes(JNIEnv* env, jbyteArray input, WipedBytes& output) {
    if (!input) throw std::invalid_argument("Native byte input is missing.");
    const auto size = env->GetArrayLength(input);
    ourroad::validateEncodedImageSize(static_cast<std::uint64_t>(size));
    output.value.resize(static_cast<std::size_t>(size));
    env->GetByteArrayRegion(input, 0, size, reinterpret_cast<jbyte*>(output.value.data()));
    if (env->ExceptionCheck()) throw std::runtime_error("Cannot copy native byte input.");
}

class BitmapPixels final {
public:
    BitmapPixels(JNIEnv* env, jobject bitmap) : env_(env), bitmap_(bitmap) {
        if (AndroidBitmap_lockPixels(env_, bitmap_, &pixels_) != ANDROID_BITMAP_RESULT_SUCCESS) {
            throw std::invalid_argument("Cannot read camera frame pixels.");
        }
    }
    ~BitmapPixels() { AndroidBitmap_unlockPixels(env_, bitmap_); }
    BitmapPixels(const BitmapPixels&) = delete;
    BitmapPixels& operator=(const BitmapPixels&) = delete;
    void* data() const { return pixels_; }

private:
    JNIEnv* env_;
    jobject bitmap_;
    void* pixels_ = nullptr;
};

cv::Mat decodeCameraFrame(JNIEnv* env, jobject bitmap, jint rotation) {
    AndroidBitmapInfo info{};
    if (!bitmap || AndroidBitmap_getInfo(env, bitmap, &info) != ANDROID_BITMAP_RESULT_SUCCESS ||
        info.format != ANDROID_BITMAP_FORMAT_RGBA_8888 || info.stride < static_cast<std::uint64_t>(info.width) * 4) {
        throw std::invalid_argument("Expected an RGBA camera frame.");
    }
    const auto size = ourroad::validateInputImageGeometry(info.width, info.height);
    cv::Mat bgr;
    {
        BitmapPixels pixels(env, bitmap);
        const cv::Mat rgba(size, CV_8UC4, pixels.data(), info.stride);
        cv::cvtColor(rgba, bgr, cv::COLOR_RGBA2BGR);
    }
    if (rotation == 0) return bgr;

    cv::Mat upright;
    switch (rotation) {
        case 90: cv::rotate(bgr, upright, cv::ROTATE_90_CLOCKWISE); break;
        case 180: cv::rotate(bgr, upright, cv::ROTATE_180); break;
        case 270: cv::rotate(bgr, upright, cv::ROTATE_90_COUNTERCLOCKWISE); break;
        default: throw std::invalid_argument("Invalid camera rotation.");
    }
    return upright;
}

template <typename Work>
jstring result(JNIEnv* env, Work work) {
    try {
        // Model dictionaries may contain Unicode outside the BMP; NewStringUTF expects modified UTF-8.
        const auto json = work();
        const auto data = env->NewByteArray(static_cast<jsize>(json.size()));
        if (!data) return nullptr;
        env->SetByteArrayRegion(data, 0, static_cast<jsize>(json.size()), reinterpret_cast<const jbyte*>(json.data()));
        const auto stringClass = env->FindClass("java/lang/String");
        const auto constructor = env->GetMethodID(stringClass, "<init>", "([BLjava/lang/String;)V");
        const auto encoding = env->NewStringUTF("UTF-8");
        const auto value = static_cast<jstring>(env->NewObject(stringClass, constructor, data, encoding));
        env->DeleteLocalRef(encoding); env->DeleteLocalRef(stringClass); env->DeleteLocalRef(data);
        return value;
    }
    catch (const std::exception& error) {
        if (!env->ExceptionCheck()) env->ThrowNew(env->FindClass("java/lang/IllegalStateException"), error.what());
    } catch (...) {
        if (!env->ExceptionCheck()) env->ThrowNew(env->FindClass("java/lang/IllegalStateException"), "Native inference failed.");
    }
    return nullptr;
}
} // namespace

extern "C" JNIEXPORT jlong JNICALL
Java_expo_modules_ourroadvision_OurRoadVisionModule_nativeCreate(JNIEnv* env, jobject, jboolean webGpuEligible) {
#if defined(OURROADENGINE_ANDROID_ACCELERATOR)
    ourroad::setAndroidOnnxWebGpuEligible(webGpuEligible == JNI_TRUE);
#else
    (void)webGpuEligible;
#endif
    try { return static_cast<jlong>(reinterpret_cast<std::uintptr_t>(new VisionSession())); }
    catch (const std::exception& error) { env->ThrowNew(env->FindClass("java/lang/IllegalStateException"), error.what()); return 0; }
}

extern "C" JNIEXPORT void JNICALL
Java_expo_modules_ourroadvision_OurRoadVisionModule_nativeDestroy(JNIEnv*, jobject, jlong handle) {
    delete reinterpret_cast<VisionSession*>(static_cast<std::uintptr_t>(handle));
}

extern "C" JNIEXPORT jstring JNICALL
Java_expo_modules_ourroadvision_OurRoadVisionModule_nativeConfigure(JNIEnv* env, jobject, jlong handle,
    jdouble confidence, jdouble recognition, jdouble nms, jdouble padding, jint maxDetections, jintArray ids) {
    return result(env, [&] {
        ourroad::expo::BusOptions options;
        options.confidence = static_cast<float>(confidence); options.recognition = static_cast<float>(recognition);
        options.nms = static_cast<float>(nms); options.cropPadding = static_cast<float>(padding); options.maxDetections = maxDetections;
        const auto count = ids ? env->GetArrayLength(ids) : 0;
        if (count < 1 || count > 32) throw std::invalid_argument("Invalid route class ids.");
        std::vector<jint> values(static_cast<std::size_t>(count));
        env->GetIntArrayRegion(ids, 0, count, values.data());
        if (env->ExceptionCheck()) throw std::runtime_error("Cannot read route class ids.");
        options.classIds.assign(values.begin(), values.end()); session(handle).configure(std::move(options));
        return std::string("{}");
    });
}

extern "C" JNIEXPORT jstring JNICALL
Java_expo_modules_ourroadvision_OurRoadVisionModule_nativeLoad(JNIEnv* env, jobject, jlong handle,
    jstring role, jstring manifestPath, jbyteArray model) {
    return result(env, [&] {
        WipedBytes input; bytes(env, model, input);
        return session(handle).load(string(env, role), std::filesystem::path(string(env, manifestPath)), input.value);
    });
}

extern "C" JNIEXPORT jstring JNICALL
Java_expo_modules_ourroadvision_OurRoadVisionModule_nativePredict(JNIEnv* env, jobject, jlong handle,
    jstring operation, jbyteArray imageBytes) {
    return result(env, [&] {
        WipedBytes input; bytes(env, imageBytes, input);
        const auto image = ourroad::decodeInputImage(input.value);
        const auto method = string(env, operation);
        if (method == "bus") return session(handle).recognizeBus(image);
        if (method == "landcover") return session(handle).classifyLandcover(image);
        throw std::invalid_argument("Unknown native inference operation.");
    });
}

extern "C" JNIEXPORT jstring JNICALL
Java_expo_modules_ourroadvision_OurRoadVisionModule_nativePredictBusFrame(JNIEnv* env, jobject, jlong handle,
    jobject bitmap, jint rotation) {
    return result(env, [&] { return session(handle).recognizeBus(decodeCameraFrame(env, bitmap, rotation)); });
}

extern "C" JNIEXPORT jbyteArray JNICALL
Java_expo_modules_ourroadvision_OurRoadVisionModule_nativeOfflineModelKey(JNIEnv* env, jobject,
    jstring packId, jstring role) {
#if defined(OURROAD_OFFLINE_MODEL_KEYS)
    try {
        namespace offline = ourroad::expo::offline;
        if (string(env, packId) != offline::packId) return env->NewByteArray(0);
        const auto selectedRole = string(env, role);
        const auto material = std::find_if(offline::materials.begin(), offline::materials.end(),
            [&](const auto& entry) { return entry.role == selectedRole; });
        if (material == offline::materials.end()) return env->NewByteArray(0);

        std::array<jbyte, 32> key{};
        const auto output = env->NewByteArray(static_cast<jsize>(key.size()));
        if (!output) return nullptr;
        // Prevent constant folding from producing a contiguous plaintext key in the binary.
        const volatile std::uint8_t* mask = material->mask.data();
        const volatile std::uint8_t* masked = material->masked.data();
        for (std::size_t i = 0; i < key.size(); i++) key[i] = static_cast<jbyte>(mask[i] ^ masked[i]);
        env->SetByteArrayRegion(output, 0, static_cast<jsize>(key.size()), key.data());
        for (volatile jbyte& value : key) value = 0;
        return output;
    } catch (const std::exception&) {
        if (!env->ExceptionCheck()) {
            env->ThrowNew(env->FindClass("java/lang/IllegalStateException"), "The offline model key is unavailable.");
        }
        return nullptr;
    }
#else
    return env->NewByteArray(0);
#endif
}

extern "C" JNIEXPORT jstring JNICALL
Java_expo_modules_ourroadvision_OurRoadVisionModule_nativeRuntimeInfo(JNIEnv* env, jobject, jlong handle) {
    return result(env, [&] { return session(handle).runtimeInfo(); });
}
