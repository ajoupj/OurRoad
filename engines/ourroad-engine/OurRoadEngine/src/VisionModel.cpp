#include <ourroad/VisionModel.hpp>

#include <algorithm>
#include <chrono>
#include <cmath>
#include <fstream>
#include <iterator>
#include <numeric>
#include <stdexcept>

#include <opencv2/imgproc.hpp>

namespace ourroad {
namespace {
using Clock = std::chrono::steady_clock;

std::string readText(const std::filesystem::path& path) {
    std::ifstream stream(path, std::ios::binary);
    if (!stream) {
        const auto value = path.u8string();
        throw std::runtime_error("Cannot open model manifest: " + std::string(reinterpret_cast<const char*>(value.data()), value.size()));
    }
    return {std::istreambuf_iterator<char>(stream), std::istreambuf_iterator<char>()};
}

std::vector<std::string> strings(const cv::FileNode& node) {
    if (!node.isSeq()) { throw std::runtime_error("Manifest string array is missing."); }
    std::vector<std::string> result;
    for (const auto& value : node) { result.push_back(static_cast<std::string>(value)); }
    return result;
}

void validateOptions(const InferenceOptions& options) {
    if (!std::isfinite(options.confidenceThreshold) || options.confidenceThreshold < 0 ||
        options.confidenceThreshold > 1 || !std::isfinite(options.nmsThreshold) ||
        (options.nmsThreshold != -1.0F && options.nmsThreshold < 0) ||
        options.nmsThreshold > 1 || options.maxDetections <= 0) {
        throw std::invalid_argument("Thresholds must be in [0,1] (NMS may be -1 for the manifest default) and maxDetections must be positive.");
    }
}

InferenceOptions resolvedOptions(const ModelConfig& config, const InferenceOptions& options) {
    validateOptions(options);
    if (!std::isfinite(config.defaultNmsThreshold) || config.defaultNmsThreshold < 0 || config.defaultNmsThreshold > 1) {
        throw std::invalid_argument("The model default NMS threshold must be in [0,1].");
    }
    auto resolved = options;
    if (resolved.nmsThreshold == -1.0F) { resolved.nmsThreshold = config.defaultNmsThreshold; }
    return resolved;
}

void requireTensor(const cv::Mat& tensor, int lastDimension) {
    if (tensor.empty() || tensor.type() != CV_32F || !tensor.isContinuous() ||
        tensor.dims != 3 || tensor.size[0] != 1 || tensor.size[2] != lastDimension) {
        throw std::runtime_error("ONNX output shape/type does not match model.json.");
    }
}

bool clipBox(Detection& detection, cv::Size originalSize) {
    const float x1 = std::clamp(detection.box.x, 0.0F, static_cast<float>(originalSize.width));
    const float y1 = std::clamp(detection.box.y, 0.0F, static_cast<float>(originalSize.height));
    const float x2 = std::clamp(detection.box.x + detection.box.width, 0.0F, static_cast<float>(originalSize.width));
    const float y2 = std::clamp(detection.box.y + detection.box.height, 0.0F, static_cast<float>(originalSize.height));
    detection.box = {x1, y1, x2 - x1, y2 - y1};
    return std::isfinite(x1) && std::isfinite(y1) && std::isfinite(x2) && std::isfinite(y2) &&
           x2 > x1 && y2 > y1;
}

// Older exports use the upstream demo's +1 convention; new exports can match
// torchvision's continuous-coordinate NMS explicitly through the manifest.
float yoloxIou(const cv::Rect2f& a, const cv::Rect2f& b, bool continuous) {
    const float offset = continuous ? 0.0F : 1.0F;
    const float width = std::max(0.0F, std::min(a.x + a.width, b.x + b.width) - std::max(a.x, b.x) + offset);
    const float height = std::max(0.0F, std::min(a.y + a.height, b.y + b.height) - std::max(a.y, b.y) + offset);
    const float intersection = width * height;
    return intersection / ((a.width + offset) * (a.height + offset) + (b.width + offset) * (b.height + offset) - intersection);
}

int detectionLimit(const ModelConfig& config, const InferenceOptions& options) {
    return config.maxDetections > 0 ? std::min(config.maxDetections, options.maxDetections) : options.maxDetections;
}

double elapsed(Clock::time_point start, Clock::time_point end) {
    return std::chrono::duration<double, std::milli>(end - start).count();
}
} // namespace

ModelConfig ModelConfig::load(const std::filesystem::path& manifestPath) {
    const cv::FileStorage file(readText(manifestPath), cv::FileStorage::READ | cv::FileStorage::MEMORY | cv::FileStorage::FORMAT_JSON);
    if (!file.isOpened() || static_cast<int>(file["version"]) != 1) {
        throw std::runtime_error("Unsupported model manifest; expected version 1.");
    }
    ModelConfig config;
    config.id = static_cast<std::string>(file["id"]);
    const std::string kind = static_cast<std::string>(file["kind"]);
    if (kind == "yolox") { config.kind = ModelKind::YoloX; }
    else if (kind == "rtdetr") { config.kind = ModelKind::RtDetr; }
    else if (kind == "ctc") { config.kind = ModelKind::CtcRecognition; }
    else { throw std::runtime_error("Unsupported model kind: " + kind); }
    const std::string modelFile = static_cast<std::string>(file["model"]);
    config.modelPath = manifestPath.parent_path() / std::filesystem::path(std::u8string(modelFile.begin(), modelFile.end()));
    config.inputName = static_cast<std::string>(file["input_name"]);
    const auto inputSize = file["input_size"];
    if (!inputSize.isSeq() || inputSize.size() != 2) {
        throw std::runtime_error("input_size must be [width,height].");
    }
    config.inputSize = {static_cast<int>(inputSize[0]), static_cast<int>(inputSize[1])};
    config.outputNames = strings(file["output_names"]);
    config.labels = strings(file["labels"]);
    config.dynamicWidth = !file["dynamic_width"].empty() && static_cast<int>(file["dynamic_width"]) != 0;
    if (!file["max_input_width"].empty()) { config.maxInputWidth = static_cast<int>(file["max_input_width"]); }
    const auto tileSize = file["inference_tile_size"];
    if (!tileSize.empty()) {
        if (!tileSize.isInt()) { throw std::runtime_error("inference_tile_size must be an integer."); }
        config.inferenceTileSize = static_cast<int>(tileSize);
    }
    const auto postprocessing = file["postprocessing"];
    if (!postprocessing.empty()) {
        const auto conventionNode = postprocessing["nms_iou_convention"];
        if (!conventionNode.empty()) {
            const std::string convention = static_cast<std::string>(conventionNode);
            if (convention == "continuous") { config.continuousNms = true; }
            else if (convention != "legacy_plus_one") { throw std::runtime_error("Unsupported NMS IoU convention."); }
        }
        const auto nmsThreshold = postprocessing["nms_iou_threshold"];
        if (!nmsThreshold.empty()) {
            const double value = static_cast<double>(nmsThreshold);
            if ((!nmsThreshold.isInt() && !nmsThreshold.isReal()) || !std::isfinite(value) || value < 0 || value > 1) {
                throw std::runtime_error("postprocessing.nms_iou_threshold must be a finite number in [0,1].");
            }
            config.defaultNmsThreshold = static_cast<float>(value);
        }
        const auto maxDetections = postprocessing["max_detections"];
        if (!maxDetections.empty()) {
            if (!maxDetections.isInt() || static_cast<int>(maxDetections) <= 0) {
                throw std::runtime_error("postprocessing.max_detections must be a positive integer.");
            }
            config.maxDetections = static_cast<int>(maxDetections);
        }
    }
    if (config.id.empty() || modelFile.empty() || config.inputName.empty() || config.outputNames.empty() ||
        config.labels.empty() || config.inputSize.width <= 0 || config.inputSize.height <= 0 ||
        config.inputSize.width > 8192 || config.inputSize.height > 8192 ||
        config.maxInputWidth < config.inputSize.width || config.maxInputWidth > 8192) {
        throw std::runtime_error("Model manifest has missing or invalid fields.");
    }
    const std::size_t expectedOutputs = config.kind == ModelKind::RtDetr ? 2 : 1;
    if (config.outputNames.size() != expectedOutputs) { throw std::runtime_error("Wrong output_names count for this model kind."); }
    if (config.inferenceTileSize != 0 &&
        (config.kind != ModelKind::YoloX || config.inferenceTileSize < 32 || config.inferenceTileSize > 8192)) {
        throw std::runtime_error("Tiled inference requires a YOLOX detector and tile size in [32,8192].");
    }
    return config;
}

std::vector<ModelStatus> inspectModels(const std::filesystem::path& modelsRoot) {
    std::vector<ModelStatus> models;
    for (const auto& entry : std::vector<std::pair<std::string, std::string>>{
             {"yolox-tiny", "pretrained/bus_route/yolox/yolox_tiny.pth"},
             {"yolox-nano-buildings", "../outputs/runs/detection/aihub019-buildings-mobile/best.pt"},
             {"unet-resnet18-mobile256-aihub304", "../outputs/runs/segmentation/aihub304-unet-resnet18-mobile256-20261115/best.pt"},
             {"unet-resnet18-mobile384-pretrained-aihub304", "../outputs/runs/segmentation/aihub304-unet-resnet18-mobile384-pretrained-20261115/best.pt"},
             {"rtdetr-v2-r18vd", "pretrained/rtdetr-v2-r18vd/model.safetensors"},
             {"ppocrv6-tiny-rec", "pretrained/bus_route/ppocrv6-tiny-rec/inference.pdiparams"}}) {
        ModelStatus status;
        status.id = entry.first;
        status.sourcePath = (modelsRoot / entry.second).lexically_normal();
        status.manifestPath = modelsRoot / "onnx" / entry.first / "model.json";
        status.sourceExists = std::filesystem::is_regular_file(status.sourcePath);
        status.exported = std::filesystem::is_regular_file(status.manifestPath) &&
                          std::filesystem::is_regular_file(status.manifestPath.parent_path() / "model.onnx");
        models.push_back(std::move(status));
    }
    return models;
}

cv::Mat prepareImage(const ModelConfig& config, const cv::Mat& image) {
    if (image.empty() || image.type() != CV_8UC3) {
        throw std::invalid_argument("Input image must be a non-empty BGR uint8 image with three channels.");
    }
    if (config.kind == ModelKind::YoloX) {
        const double ratio = std::min(static_cast<double>(config.inputSize.width) / image.cols,
                                      static_cast<double>(config.inputSize.height) / image.rows);
        const cv::Size resized(std::max(1, static_cast<int>(image.cols * ratio)),
                               std::max(1, static_cast<int>(image.rows * ratio)));
        cv::Mat canvas(config.inputSize, CV_8UC3, cv::Scalar(114, 114, 114));
        cv::Mat scaled;
        cv::resize(image, scaled, resized, 0, 0, cv::INTER_LINEAR);
        scaled.copyTo(canvas(cv::Rect(0, 0, resized.width, resized.height)));
        return cv::dnn::blobFromImage(canvas, 1.0, config.inputSize, {}, false, false, CV_32F);
    }
    if (config.kind == ModelKind::RtDetr) {
        return cv::dnn::blobFromImage(image, 1.0 / 255.0, config.inputSize, {}, true, false, CV_32F);
    }
    int width = config.inputSize.width;
    const double proportionalWidth = static_cast<double>(config.inputSize.height) * image.cols / image.rows;
    if (config.dynamicWidth) {
        width = std::max(width, static_cast<int>(std::min<double>(config.maxInputWidth, std::ceil(proportionalWidth))));
    }
    const int resizedWidth = std::max(1, static_cast<int>(std::min<double>(width, std::ceil(proportionalWidth))));
    cv::Mat resized;
    cv::resize(image, resized, cv::Size(resizedWidth, config.inputSize.height), 0, 0, cv::INTER_LINEAR);
    cv::Mat normalized;
    resized.convertTo(normalized, CV_32F, 1.0 / 127.5, -1.0);
    cv::Mat canvas(config.inputSize.height, width, CV_32FC3, cv::Scalar(0, 0, 0));
    normalized.copyTo(canvas(cv::Rect(0, 0, resizedWidth, config.inputSize.height)));
    return cv::dnn::blobFromImage(canvas, 1.0, canvas.size(), {}, false, false, CV_32F);
}

Prediction decodeOutputs(const ModelConfig& config, const std::vector<cv::Mat>& outputs,
                         cv::Size size, const InferenceOptions& requestedOptions) {
    const auto options = resolvedOptions(config, requestedOptions);
    if (config.labels.empty()) { throw std::invalid_argument("Model labels must not be empty."); }
    if (size.width <= 0 || size.height <= 0 || outputs.size() != (config.kind == ModelKind::RtDetr ? 2 : 1)) {
        throw std::invalid_argument("Invalid source size or ONNX output count.");
    }
    Prediction result;
    const int classes = static_cast<int>(config.labels.size());
    if (config.kind == ModelKind::CtcRecognition) {
        requireTensor(outputs[0], classes);
        int previous = -1;
        double confidence = 0;
        int count = 0;
        for (int t = 0; t < outputs[0].size[1]; ++t) {
            const float* row = outputs[0].ptr<float>() + t * classes;
            if (!std::all_of(row, row + classes, [](float value) { return std::isfinite(value); })) {
                throw std::runtime_error("OCR output contains a non-finite score.");
            }
            const int index = static_cast<int>(std::max_element(row, row + classes) - row);
            if (!std::isfinite(row[index])) { throw std::runtime_error("OCR output contains a non-finite score."); }
            if (index != 0 && index != previous) {
                result.text += config.labels[index];
                confidence += row[index];
                ++count;
            }
            previous = index;
        }
        result.textConfidence = count ? static_cast<float>(confidence / count) : 0;
        return result;
    }
    if (config.kind == ModelKind::YoloX) {
        requireTensor(outputs[0], classes + 5);
        const float ratio = std::min(static_cast<float>(config.inputSize.width) / size.width,
                                     static_cast<float>(config.inputSize.height) / size.height);
        std::vector<Detection> candidates;
        for (int index = 0; index < outputs[0].size[1]; ++index) {
            const float* row = outputs[0].ptr<float>() + index * (classes + 5);
            if (!std::all_of(row, row + classes + 5, [](float value) { return std::isfinite(value); })) { continue; }
            const int classId = static_cast<int>(std::max_element(row + 5, row + 5 + classes) - row - 5);
            const float confidence = row[4] * row[5 + classId];
            if (confidence < options.confidenceThreshold || row[2] <= 0 || row[3] <= 0) { continue; }
            candidates.push_back({classId, config.labels[classId], confidence,
                {(row[0] - row[2] / 2) / ratio, (row[1] - row[3] / 2) / ratio, row[2] / ratio, row[3] / ratio}});
        }
        std::stable_sort(candidates.begin(), candidates.end(), [](const auto& a, const auto& b) { return a.confidence > b.confidence; });
        std::vector<Detection> selected;
        for (const auto& candidate : candidates) {
            if (std::any_of(selected.begin(), selected.end(), [&](const auto& kept) {
                    return yoloxIou(candidate.box, kept.box, config.continuousNms) > options.nmsThreshold;
                })) { continue; }
            selected.push_back(candidate);
            // Keep NMS geometry unclipped, but only visible boxes consume the output limit.
            // A high-scoring box entirely in letterbox padding must not hide a valid result.
            auto visible = candidate;
            if (clipBox(visible, size)) { result.detections.push_back(std::move(visible)); }
            if (result.detections.size() == static_cast<std::size_t>(detectionLimit(config, options))) { break; }
        }
        return result;
    }
    requireTensor(outputs[0], classes);
    requireTensor(outputs[1], 4);
    if (outputs[0].size[1] != outputs[1].size[1]) { throw std::runtime_error("RT-DETR logits/boxes query counts differ."); }
    struct Score { float value; int index; };
    std::vector<Score> scores;
    const int count = outputs[0].size[1] * classes;
    const float* logits = outputs[0].ptr<float>();
    for (int index = 0; index < count; ++index) {
        const float value = logits[index];
        if (!std::isfinite(value)) { continue; }
        const float score = value >= 0 ? 1 / (1 + std::exp(-value)) : std::exp(value) / (1 + std::exp(value));
        scores.push_back({score, index});
    }
    const std::size_t limit = std::min<std::size_t>({scores.size(), 300, static_cast<std::size_t>(options.maxDetections)});
    std::partial_sort(scores.begin(), scores.begin() + limit, scores.end(), [](const auto& a, const auto& b) { return a.value > b.value; });
    for (std::size_t index = 0; index < limit; ++index) {
        const auto& score = scores[index];
        if (score.value < options.confidenceThreshold) { break; }
        const int classId = score.index % classes;
        const float* box = outputs[1].ptr<float>() + (score.index / classes) * 4;
        if (!std::all_of(box, box + 4, [](float value) { return std::isfinite(value); }) || box[2] <= 0 || box[3] <= 0) { continue; }
        Detection detection{classId, config.labels[classId], score.value,
            {(box[0] - box[2] / 2) * size.width, (box[1] - box[3] / 2) * size.height, box[2] * size.width, box[3] * size.height}};
        if (clipBox(detection, size)) { result.detections.push_back(std::move(detection)); }
    }
    return result;
}

VisionModel::VisionModel(const std::filesystem::path& manifestPath)
    : config_(ModelConfig::load(manifestPath)), model_(config_.modelPath) {}

std::vector<cv::Rect> inferenceRegions(cv::Size size, int tileSize) {
    if (size.width <= 0 || size.height <= 0 || tileSize < 0 || tileSize > 8192 || (tileSize > 0 && tileSize < 32)) {
        throw std::invalid_argument("Source size must be positive and tile size must be zero or in [32,8192].");
    }
    if (tileSize == 0) { return {{0, 0, size.width, size.height}}; }
    std::vector<cv::Rect> regions;
    // Advance by each actual region size to avoid integer overflow at an edge.
    for (int y = 0; y < size.height;) {
        const int height = std::min(tileSize, size.height - y);
        for (int x = 0; x < size.width;) {
            const int width = std::min(tileSize, size.width - x);
            regions.emplace_back(x, y, width, height);
            x += width;
        }
        y += height;
    }
    return regions;
}

Prediction mergeTilePredictions(const ModelConfig& config, const std::vector<cv::Rect>& regions,
                               const std::vector<Prediction>& predictions, cv::Size size,
                               const InferenceOptions& requestedOptions) {
    const auto options = resolvedOptions(config, requestedOptions);
    if (config.kind != ModelKind::YoloX || regions.empty() || regions.size() != predictions.size() ||
        size.width <= 0 || size.height <= 0) {
        throw std::invalid_argument("YOLOX tile regions and predictions must match a positive source size.");
    }
    Prediction result;
    result.inputSize = config.inputSize;
    result.tileCount = regions.size();
    std::vector<Detection> candidates;
    for (std::size_t index = 0; index < regions.size(); ++index) {
        const auto& region = regions[index];
        if (region.x < 0 || region.y < 0 || region.width <= 0 || region.height <= 0 ||
            region.x > size.width - region.width || region.y > size.height - region.height) {
            throw std::invalid_argument("Tile region lies outside the source image.");
        }
        const auto& prediction = predictions[index];
        result.preprocessMs += prediction.preprocessMs;
        result.inferenceMs += prediction.inferenceMs;
        result.postprocessMs += prediction.postprocessMs;
        for (auto detection : prediction.detections) {
            if (!std::isfinite(detection.confidence) || detection.confidence < options.confidenceThreshold ||
                !clipBox(detection, region.size())) { continue; }
            detection.box.x += region.x;
            detection.box.y += region.y;
            if (clipBox(detection, size)) { candidates.push_back(std::move(detection)); }
        }
    }
    std::stable_sort(candidates.begin(), candidates.end(), [](const auto& a, const auto& b) { return a.confidence > b.confidence; });
    for (auto& candidate : candidates) {
        if (std::any_of(result.detections.begin(), result.detections.end(), [&](const auto& kept) {
                return yoloxIou(candidate.box, kept.box, config.continuousNms) > options.nmsThreshold;
            })) { continue; }
        result.detections.push_back(std::move(candidate));
        if (result.detections.size() == static_cast<std::size_t>(detectionLimit(config, options))) { break; }
    }
    return result;
}

Prediction VisionModel::predict(const cv::Mat& image, const InferenceOptions& options) {
    validateOptions(options);
    if (config_.inferenceTileSize > 0) {
        const auto regions = inferenceRegions(image.size(), config_.inferenceTileSize);
        std::vector<Prediction> predictions;
        predictions.reserve(regions.size());
        for (const auto& region : regions) {
            const auto start = Clock::now();
            const cv::Mat input = prepareImage(config_, image(region));
            const auto prepared = Clock::now();
            const auto outputs = model_.inferAll(input, config_.inputName, config_.outputNames);
            const auto inferred = Clock::now();
            auto prediction = decodeOutputs(config_, outputs, region.size(), options);
            const auto decoded = Clock::now();
            prediction.preprocessMs = elapsed(start, prepared);
            prediction.inferenceMs = elapsed(prepared, inferred);
            prediction.postprocessMs = elapsed(inferred, decoded);
            predictions.push_back(std::move(prediction));
        }
        const auto mergeStart = Clock::now();
        auto result = mergeTilePredictions(config_, regions, predictions, image.size(), options);
        result.postprocessMs += elapsed(mergeStart, Clock::now());
        return result;
    }
    const auto start = Clock::now();
    const cv::Mat input = prepareImage(config_, image);
    const auto prepared = Clock::now();
    const auto outputs = model_.inferAll(input, config_.inputName, config_.outputNames);
    const auto inferred = Clock::now();
    auto prediction = decodeOutputs(config_, outputs, image.size(), options);
    const auto decoded = Clock::now();
    prediction.inputSize = {input.size[3], input.size[2]};
    prediction.preprocessMs = elapsed(start, prepared);
    prediction.inferenceMs = elapsed(prepared, inferred);
    prediction.postprocessMs = elapsed(inferred, decoded);
    return prediction;
}

} // namespace ourroad
