#include <ourroad/Engine.hpp>

#include <emscripten/bind.h>
#include <emscripten/version.h>
#include <opencv2/imgcodecs.hpp>

#include <cmath>
#include <cstdint>
#include <filesystem>
#include <limits>
#include <stdexcept>
#include <string>
#include <vector>

namespace {
using emscripten::val;

val failure(const std::exception& error) {
    val result = val::object();
    result.set("ok", false);
    result.set("error", std::string(error.what()));
    return result;
}

std::string base64(const std::vector<unsigned char>& data) {
    constexpr char alphabet[] = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
    std::string result;
    result.reserve((data.size() + 2) / 3 * 4);
    for (std::size_t index = 0; index < data.size(); index += 3) {
        const std::uint32_t a = data[index];
        const std::uint32_t b = index + 1 < data.size() ? data[index + 1] : 0;
        const std::uint32_t c = index + 2 < data.size() ? data[index + 2] : 0;
        const auto value = (a << 16) | (b << 8) | c;
        result += alphabet[(value >> 18) & 63];
        result += alphabet[(value >> 12) & 63];
        result += index + 1 < data.size() ? alphabet[(value >> 6) & 63] : '=';
        result += index + 2 < data.size() ? alphabet[value & 63] : '=';
    }
    return result;
}

val png(const cv::Mat& image) {
    std::vector<unsigned char> encoded;
    if (!cv::imencode(".png", image, encoded)) { throw std::runtime_error("Cannot encode a result mask as PNG."); }
    val result = val::object();
    result.set("mimeType", std::string("image/png"));
    result.set("base64", base64(encoded));
    result.set("width", image.cols);
    result.set("height", image.rows);
    return result;
}

double numericOption(const val& options, const char* key, double fallback) {
    if (options.isNull() || options.isUndefined() || options[key].isUndefined()) { return fallback; }
    const auto value = options[key];
    if (value.typeOf().as<std::string>() != "number") { throw std::invalid_argument(std::string(key) + " must be numeric."); }
    const double number = value.as<double>();
    if (!std::isfinite(number)) { throw std::invalid_argument(std::string(key) + " must be finite."); }
    return number;
}

ourroad::InferenceOptions inferenceOptions(const val& value) {
    ourroad::InferenceOptions result;
    const double confidence = numericOption(value, "confidenceThreshold", result.confidenceThreshold);
    const double nms = numericOption(value, "nmsThreshold", result.nmsThreshold);
    const double maximum = numericOption(value, "maxDetections", result.maxDetections);
    if (confidence < 0 || confidence > 1 || (nms != -1 && (nms < 0 || nms > 1)) ||
        maximum < 1 || maximum > 1000000 || std::floor(maximum) != maximum) {
        throw std::invalid_argument("Invalid detection confidence/NMS/maxDetections options.");
    }
    result.confidenceThreshold = static_cast<float>(confidence);
    result.nmsThreshold = static_cast<float>(nms);
    result.maxDetections = static_cast<int>(maximum);
    return result;
}

class WasmEngine {
public:
    WasmEngine() { cv::setNumThreads(1); }

    val loadModel(const std::string& manifestPath) {
        try {
            const auto info = engine_.load(std::filesystem::path(std::u8string(manifestPath.begin(), manifestPath.end())));
            val result = val::object();
            result.set("ok", true);
            result.set("infoJson", ourroad::serializeEngineModelInfo(info));
            return result;
        } catch (const std::exception& error) { return failure(error); }
    }

    bool loaded() const noexcept { return engine_.loaded(); }

    val info() const {
        try {
            val result = val::object();
            result.set("ok", true);
            result.set("infoJson", ourroad::serializeEngineModelInfo(engine_.info()));
            return result;
        } catch (const std::exception& error) { return failure(error); }
    }

    val predictImageBytes(const val& bytes, const val& options, bool includeMasks) {
        try {
            if (!bytes.instanceof(val::global("Uint8Array"))) { throw std::invalid_argument("Image bytes must be a Uint8Array."); }
            const auto length = bytes["byteLength"].as<std::size_t>();
            if (length == 0 || length > 64U * 1024U * 1024U) { throw std::invalid_argument("Encoded image must contain 1 byte to 64 MiB."); }
            std::vector<unsigned char> encoded(length);
            val(emscripten::typed_memory_view(encoded.size(), encoded.data())).call<void>("set", bytes);
            const cv::Mat image = cv::imdecode(encoded, cv::IMREAD_COLOR_BGR);
            if (image.empty()) { throw std::runtime_error("Cannot decode image bytes as PNG/JPEG."); }
            if (image.total() > 16U * 1024U * 1024U) { throw std::invalid_argument("Decoded image exceeds 16 megapixels."); }
            const auto prediction = engine_.predict(image, inferenceOptions(options));
            val result = val::object();
            result.set("ok", true);
            result.set("resultJson", ourroad::serializeEngineResult(prediction));
            if (includeMasks && prediction.kind == ourroad::EngineModelKind::Segmentation) {
                const auto& segmentation = std::get<ourroad::SegmentationPrediction>(prediction.value);
                val masks = val::object();
                masks.set("classMask", png(segmentation.classMask));
                masks.set("labelMask", png(segmentation.labelMask));
                masks.set("colorMask", png(segmentation.colorMask));
                result.set("masks", masks);
            }
            return result;
        } catch (const std::exception& error) { return failure(error); }
    }

    bool releaseModel() noexcept {
        const bool wasLoaded = engine_.loaded();
        engine_.release();
        return wasLoaded;
    }

private:
    ourroad::Engine engine_;
};

val buildInfo() {
    val result = val::object();
    result.set("apiVersion", 1);
    result.set("emscriptenVersion", std::to_string(__EMSCRIPTEN_MAJOR__) + "." +
        std::to_string(__EMSCRIPTEN_MINOR__) + "." + std::to_string(__EMSCRIPTEN_TINY__));
    result.set("simd", true);
    result.set("pthreads", false);
    result.set("synchronous", true);
    result.set("maximumMemoryBytes", 1073741824);
    result.set("opencvVersion", std::string(CV_VERSION));
    return result;
}
} // namespace

EMSCRIPTEN_BINDINGS(ourroad_engine) {
    emscripten::class_<WasmEngine>("Engine")
        .constructor<>()
        .function("loadModel", &WasmEngine::loadModel)
        .function("loaded", &WasmEngine::loaded)
        .function("info", &WasmEngine::info)
        .function("predictImageBytes", &WasmEngine::predictImageBytes)
        .function("releaseModel", &WasmEngine::releaseModel);
    emscripten::function("buildInfo", &buildInfo);
}
