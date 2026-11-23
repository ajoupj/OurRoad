#include <ourroad/Engine.hpp>

#include <cmath>
#include <fstream>
#include <iomanip>
#include <iterator>
#include <limits>
#include <locale>
#include <sstream>
#include <stdexcept>
#include <utility>

namespace ourroad {
namespace {
constexpr ModelHandle maxJsonInteger = 9007199254740991ULL;

std::string utf8(const std::filesystem::path& path) {
    const auto bytes = path.u8string();
    return {reinterpret_cast<const char*>(bytes.data()), bytes.size()};
}

// Preserve UTF-8 and escape every JSON control byte. Unlike FileStorage numeric
// writes this also preserves uint64 counts/handles without a double conversion.
std::string quote(const std::string& value) {
    constexpr char hex[] = "0123456789abcdef";
    std::string result = "\"";
    for (const unsigned char byte : value) {
        if (byte == '"') { result += "\\\""; }
        else if (byte == '\\') { result += "\\\\"; }
        else if (byte < 0x20) {
            result += "\\u00";
            result += hex[byte >> 4];
            result += hex[byte & 15];
        } else { result += static_cast<char>(byte); }
    }
    return result + '"';
}

void finite(double value) {
    if (!std::isfinite(value)) { throw std::invalid_argument("Engine JSON cannot contain NaN or infinity."); }
}

void geometry(cv::Size size) {
    if (size.width <= 0 || size.height <= 0) { throw std::invalid_argument("Engine result dimensions must be positive."); }
}

void identity(ModelHandle handle, const std::string& id) {
    if (handle == 0 || handle > maxJsonInteger || id.empty()) {
        throw std::invalid_argument("Engine model identity or handle is invalid.");
    }
}

void timing(std::ostream& json, double preprocess, double inference, double postprocess) {
    for (const auto value : {preprocess, inference, postprocess}) {
        finite(value);
        if (value < 0) { throw std::invalid_argument("Engine timings cannot be negative."); }
    }
    json << ",\"timing\":{\"preprocessMs\":" << preprocess
         << ",\"inferenceMs\":" << inference << ",\"postprocessMs\":" << postprocess << '}';
}

void common(std::ostream& json, const EngineResult& result, cv::Size inputSize, std::size_t tiles) {
    identity(result.handle, result.modelId);
    geometry(result.originalSize);
    geometry(inputSize);
    if (tiles == 0 || tiles > maxJsonInteger) { throw std::invalid_argument("Engine tile count is invalid."); }
    json << "{\"modelHandle\":" << result.handle << ",\"modelId\":" << quote(result.modelId)
         << ",\"kind\":" << quote(modelKindName(result.kind))
         << ",\"width\":" << result.originalSize.width << ",\"height\":" << result.originalSize.height
         << ",\"size\":[" << result.originalSize.width << ',' << result.originalSize.height << ']'
         << ",\"inputSize\":[" << inputSize.width << ',' << inputSize.height << ']'
         << ",\"tileCount\":" << tiles;
}

EngineModelKind manifestKind(const std::filesystem::path& manifestPath) {
    std::ifstream stream(manifestPath, std::ios::binary);
    if (!stream) { throw std::runtime_error("Cannot open model manifest: " + utf8(manifestPath)); }
    const std::string text{std::istreambuf_iterator<char>(stream), std::istreambuf_iterator<char>()};
    if (stream.bad()) { throw std::runtime_error("Cannot read model manifest: " + utf8(manifestPath)); }
    const cv::FileStorage file(text, cv::FileStorage::READ | cv::FileStorage::MEMORY | cv::FileStorage::FORMAT_JSON);
    if (!file.isOpened() || !file["version"].isInt() || static_cast<int>(file["version"]) != 1 || !file["kind"].isString()) {
        throw std::invalid_argument("Engine requires a version 1 model manifest with a kind string.");
    }
    const auto kind = static_cast<std::string>(file["kind"]);
    if (kind == "nanodet") { return EngineModelKind::NanoDet; }
    if (kind == "rtdetr") { return EngineModelKind::RtDetr; }
    if (kind == "ctc") { return EngineModelKind::CtcRecognition; }
    if (kind == "segmentation") { return EngineModelKind::Segmentation; }
    throw std::invalid_argument("Unsupported engine model kind: " + kind);
}

EngineModelKind visionKind(ModelKind kind) {
    switch (kind) {
    case ModelKind::NanoDet: return EngineModelKind::NanoDet;
    case ModelKind::RtDetr: return EngineModelKind::RtDetr;
    case ModelKind::CtcRecognition: return EngineModelKind::CtcRecognition;
    }
    throw std::invalid_argument("Unsupported vision model kind.");
}

void validateSegmentation(const EngineResult& result, const SegmentationPrediction& prediction) {
    if (prediction.modelId != result.modelId || prediction.classMask.dims != 2 || prediction.classMask.type() != CV_8UC1 ||
        prediction.classMask.size() != result.originalSize || prediction.labelMask.type() != CV_8UC1 ||
        prediction.labelMask.dims != 2 || prediction.labelMask.size() != result.originalSize ||
        prediction.colorMask.type() != CV_8UC3 || prediction.colorMask.dims != 2 ||
        prediction.colorMask.size() != result.originalSize || prediction.areas.empty() || prediction.areas.size() > 256) {
        throw std::invalid_argument("Engine segmentation masks or identity do not match the result.");
    }
    const auto total = static_cast<std::uint64_t>(result.originalSize.width) * result.originalSize.height;
    if (total > maxJsonInteger) { throw std::invalid_argument("Segmentation image exceeds exact JSON pixel-count range."); }
    std::vector<std::uint64_t> observed(prediction.areas.size());
    for (int y = 0; y < prediction.classMask.rows; ++y) {
        const auto* indices = prediction.classMask.ptr<unsigned char>(y);
        const auto* codes = prediction.labelMask.ptr<unsigned char>(y);
        for (int x = 0; x < prediction.classMask.cols; ++x) {
            if (indices[x] >= prediction.areas.size() || codes[x] != prediction.areas[indices[x]].labelCode) {
                throw std::invalid_argument("Engine segmentation class and label masks disagree.");
            }
            ++observed[indices[x]];
        }
    }
    for (std::size_t index = 0; index < prediction.areas.size(); ++index) {
        const auto& area = prediction.areas[index];
        finite(area.pixelRatio);
        if (area.classIndex != static_cast<int>(index) || area.label.empty() || area.koreanName.empty() ||
            area.labelCode < 0 || area.labelCode > 255 || area.pixelCount != observed[index] ||
            area.pixelRatio < 0 || area.pixelRatio > 1 ||
            std::abs(area.pixelRatio - static_cast<double>(observed[index]) / static_cast<double>(total)) > 1e-12) {
            throw std::invalid_argument("Engine segmentation class statistics disagree with the masks.");
        }
    }
}
} // namespace

const char* modelKindName(EngineModelKind kind) {
    switch (kind) {
    case EngineModelKind::NanoDet: return "nanodet";
    case EngineModelKind::RtDetr: return "rtdetr";
    case EngineModelKind::CtcRecognition: return "ctc";
    case EngineModelKind::Segmentation: return "segmentation";
    }
    throw std::invalid_argument("Unsupported engine model kind.");
}

EngineModelInfo Engine::load(const std::filesystem::path& manifestPath) {
    return loadImpl(manifestPath, {}, false);
}

EngineModelInfo Engine::load(const std::filesystem::path& manifestPath, std::span<const unsigned char> modelBytes) {
    return loadImpl(manifestPath, modelBytes, true);
}

EngineModelInfo Engine::loadImpl(const std::filesystem::path& manifestPath,
                                std::span<const unsigned char> modelBytes, bool fromMemory) {
    // Callers may pass engine.info().manifestPath, which release() clears.
    const auto requestedPath = manifestPath;
    release();
    try {
        if (fromMemory && modelBytes.empty()) { throw std::invalid_argument("ONNX model bytes must not be empty."); }
        if (nextHandle_ > maxJsonInteger) { throw std::overflow_error("Engine model handle range exhausted."); }
        const auto path = std::filesystem::absolute(requestedPath).lexically_normal();
        EngineModelInfo loadedInfo;
        loadedInfo.kind = manifestKind(path);
        loadedInfo.manifestPath = path;
        if (loadedInfo.kind == EngineModelKind::Segmentation) {
            segmentation_ = fromMemory ? std::make_unique<SegmentationModel>(path, modelBytes)
                                       : std::make_unique<SegmentationModel>(path);
            const auto& config = segmentation_->config();
            loadedInfo.id = config.id;
            loadedInfo.inputSize = config.inputSize;
            loadedInfo.labels = config.labels;
        } else {
            vision_ = fromMemory ? std::make_unique<VisionModel>(path, modelBytes)
                                 : std::make_unique<VisionModel>(path);
            const auto& config = vision_->config();
            if (visionKind(config.kind) != loadedInfo.kind) { throw std::runtime_error("Model manifest kind changed during loading."); }
            loadedInfo.id = config.id;
            loadedInfo.inputSize = config.inputSize;
            loadedInfo.labels = config.labels;
        }
        loadedInfo.handle = nextHandle_++;
        info_ = std::move(loadedInfo);
        return info_;
    } catch (...) {
        release();
        throw;
    }
}

bool Engine::loaded() const noexcept { return static_cast<bool>(vision_) || static_cast<bool>(segmentation_); }

const char* Engine::inferenceProvider() const noexcept {
    if (vision_) return vision_->inferenceProvider();
    if (segmentation_) return segmentation_->inferenceProvider();
    return "unloaded";
}

const EngineModelInfo& Engine::info() const {
    if (!loaded()) { throw std::logic_error("No model is loaded in this Engine."); }
    return info_;
}

EngineResult Engine::predict(const cv::Mat& image, const InferenceOptions& options) {
    const auto& active = info();
    if (active.kind == EngineModelKind::Segmentation || active.kind == EngineModelKind::CtcRecognition) {
        validateNoDetectionOptions(options);
    }
    EngineResult result;
    result.handle = active.handle;
    result.modelId = active.id;
    result.kind = active.kind;
    result.originalSize = image.size();
    if (segmentation_) { result.value = segmentation_->predict(image); }
    else { result.value = vision_->predict(image, options); }
    return result;
}

EngineResult Engine::predict(ModelHandle handle, const cv::Mat& image, const InferenceOptions& options) {
    if (info().handle != handle) { throw std::invalid_argument("Model handle is stale or belongs to another Engine."); }
    return predict(image, options);
}

void Engine::release() noexcept {
    vision_.reset();
    segmentation_.reset();
    info_ = EngineModelInfo{};
}

bool Engine::release(ModelHandle handle) noexcept {
    if (!loaded() || handle != info_.handle) { return false; }
    release();
    return true;
}

std::string serializeEngineModelInfo(const EngineModelInfo& info) {
    identity(info.handle, info.id);
    geometry(info.inputSize);
    std::ostringstream json;
    json.imbue(std::locale::classic());
    json << "{\"modelHandle\":" << info.handle << ",\"modelId\":" << quote(info.id)
         << ",\"kind\":" << quote(modelKindName(info.kind)) << ",\"manifestPath\":" << quote(utf8(info.manifestPath))
         << ",\"inputSize\":[" << info.inputSize.width << ',' << info.inputSize.height << "],\"labels\":[";
    for (std::size_t index = 0; index < info.labels.size(); ++index) {
        json << (index ? "," : "") << quote(info.labels[index]);
    }
    json << ']';
    if (info.kind == EngineModelKind::CtcRecognition) { json << ",\"recognitionScope\":\"cropped_text_image\""; }
    return json.str() + '}';
}

std::string serializeEngineResult(const EngineResult& result) {
    std::ostringstream json;
    json.imbue(std::locale::classic());
    json << std::setprecision(std::numeric_limits<double>::max_digits10);
    if (result.kind == EngineModelKind::Segmentation) {
        const auto* prediction = std::get_if<SegmentationPrediction>(&result.value);
        if (!prediction) { throw std::invalid_argument("Segmentation kind requires a segmentation prediction."); }
        common(json, result, prediction->inputSize, prediction->tileCount);
        validateSegmentation(result, *prediction);
        json << ",\"totalPixels\":" << prediction->classMask.total() << ",\"areaUnits\":\"image_pixels\",\"classStats\":[";
        for (std::size_t index = 0; index < prediction->areas.size(); ++index) {
            const auto& area = prediction->areas[index];
            json << (index ? "," : "") << "{\"classIndex\":" << area.classIndex << ",\"labelCode\":" << area.labelCode
                 << ",\"label\":" << quote(area.label) << ",\"koreanName\":" << quote(area.koreanName)
                 << ",\"pixelCount\":" << area.pixelCount << ",\"pixelRatio\":" << area.pixelRatio << '}';
        }
        json << ']';
        timing(json, prediction->preprocessMs, prediction->inferenceMs, prediction->postprocessMs);
    } else {
        const auto* prediction = std::get_if<Prediction>(&result.value);
        if (!prediction) { throw std::invalid_argument("Vision kind requires a vision prediction."); }
        common(json, result, prediction->inputSize, prediction->tileCount);
        finite(prediction->textConfidence);
        if (prediction->textConfidence < 0 || prediction->textConfidence > 1) {
            throw std::invalid_argument("Text confidence must be in [0,1].");
        }
        json << ",\"detections\":[";
        for (std::size_t index = 0; index < prediction->detections.size(); ++index) {
            const auto& detection = prediction->detections[index];
            for (const auto value : {detection.confidence, detection.box.x, detection.box.y, detection.box.width, detection.box.height}) { finite(value); }
            if (detection.classId < 0 || detection.label.empty() || detection.confidence < 0 || detection.confidence > 1 ||
                detection.box.width <= 0 || detection.box.height <= 0) {
                throw std::invalid_argument("Engine detection class, confidence or geometry is invalid.");
            }
            json << (index ? "," : "") << "{\"classId\":" << detection.classId << ",\"label\":" << quote(detection.label)
                 << ",\"confidence\":" << detection.confidence << ",\"box_xywh\":[" << detection.box.x << ','
                 << detection.box.y << ',' << detection.box.width << ',' << detection.box.height << "]}";
        }
        json << "],\"text\":" << quote(prediction->text) << ",\"textConfidence\":" << prediction->textConfidence;
        if (result.kind == EngineModelKind::CtcRecognition) { json << ",\"recognitionScope\":\"cropped_text_image\""; }
        timing(json, prediction->preprocessMs, prediction->inferenceMs, prediction->postprocessMs);
    }
    return json.str() + '}';
}

} // namespace ourroad
