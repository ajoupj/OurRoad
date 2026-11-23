#include <ourroad/VisionModel.hpp>

#include "ParallelImageRows.hpp"

#include <algorithm>
#include <chrono>
#include <cmath>
#include <fstream>
#include <iterator>
#include <limits>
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
    if (config.kind == ModelKind::CtcRecognition) { validateNoDetectionOptions(options); }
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

float intersectionOverUnion(const cv::Rect2f& a, const cv::Rect2f& b) {
    const float width = std::max(0.0F, std::min(a.x + a.width, b.x + b.width) - std::max(a.x, b.x));
    const float height = std::max(0.0F, std::min(a.y + a.height, b.y + b.height) - std::max(a.y, b.y));
    const float intersection = width * height;
    return intersection / (a.area() + b.area() - intersection);
}

int detectionLimit(const ModelConfig& config, const InferenceOptions& options) {
    return config.maxDetections > 0 ? std::min(config.maxDetections, options.maxDetections) : options.maxDetections;
}

struct NanoGeometry {
    cv::Size resized;
    cv::Size padded;
    double ratio;
    double offsetX;
    double offsetY;
};

NanoGeometry nanoGeometry(const ModelConfig& config, cv::Size source) {
    if (source.width <= 0 || source.height <= 0) {
        throw std::invalid_argument("NanoDet source dimensions must be positive.");
    }
    if (config.inputDivisor != 32 || config.nanoRegMax != 7 ||
        config.nanoStrides != std::vector<int>{8, 16, 32, 64} ||
        config.inputSize.width < 32 || config.inputSize.height < 32 ||
        config.inputSize.width > 8192 || config.inputSize.height > 8192 ||
        config.inputSize.width % 32 || config.inputSize.height % 32) {
        throw std::runtime_error("NanoDet requires divisor 32, reg_max 7, strides 8/16/32/64 and nominal dimensions divisible by 32.");
    }
    for (int channel = 0; channel < 3; ++channel) {
        if (!std::isfinite(config.inputMean[channel]) || !std::isfinite(config.inputStd[channel]) || config.inputStd[channel] <= 0) {
            throw std::runtime_error("NanoDet normalization must have finite mean and positive finite std.");
        }
    }
    const double aspect = static_cast<double>(source.width) / source.height;
    const double nominalAspect = static_cast<double>(config.inputSize.width) / config.inputSize.height;
    const double initialRatio = aspect < nominalAspect
        ? static_cast<double>(config.inputSize.height) / source.height
        : static_cast<double>(config.inputSize.width) / source.width;
    // Match upstream get_minimum_dst_shape's integer floor before recomputing
    // the centered uniform affine transform with get_resize_matrix.
    const cv::Size resized(static_cast<int>(initialRatio * source.width),
                           static_cast<int>(initialRatio * source.height));
    if (resized.width < 1 || resized.height < 1) {
        throw std::invalid_argument("Source aspect ratio produces an empty NanoDet resize.");
    }
    const double ratio = aspect < static_cast<double>(resized.width) / resized.height
        ? static_cast<double>(resized.height) / source.height
        : static_cast<double>(resized.width) / source.width;
    const cv::Size padded = config.dynamicSpatial
        ? cv::Size((resized.width + 31) / 32 * 32, (resized.height + 31) / 32 * 32)
        : config.inputSize;
    return {resized, padded, ratio,
            resized.width * 0.5 - source.width * ratio * 0.5,
            resized.height * 0.5 - source.height * ratio * 0.5};
}

cv::Vec3f normalizationVector(const cv::FileNode& node, const char* field) {
    if (!node.isSeq() || node.size() != 3) {
        throw std::runtime_error(std::string("NanoDet ") + field + " must have three numeric BGR values.");
    }
    cv::Vec3f values;
    for (int channel = 0; channel < 3; ++channel) {
        const auto item = node[channel];
        const double value = static_cast<double>(item);
        if ((!item.isInt() && !item.isReal()) || !std::isfinite(value) ||
            std::abs(value) > std::numeric_limits<float>::max()) {
            throw std::runtime_error(std::string("NanoDet ") + field + " contains an invalid value.");
        }
        values[channel] = static_cast<float>(value);
    }
    return values;
}

float distributionDistance(const float* logits, int bins, int stride) {
    const float maximum = *std::max_element(logits, logits + bins);
    double denominator = 0;
    double numerator = 0;
    for (int bin = 0; bin < bins; ++bin) {
        const double weight = std::exp(static_cast<double>(logits[bin]) - maximum);
        denominator += weight;
        numerator += weight * bin;
    }
    return static_cast<float>(numerator / denominator * stride);
}

double elapsed(Clock::time_point start, Clock::time_point end) {
    return std::chrono::duration<double, std::milli>(end - start).count();
}
} // namespace

void validateNoDetectionOptions(const InferenceOptions& options) {
    const InferenceOptions defaults;
    if (options.confidenceThreshold != defaults.confidenceThreshold || options.nmsThreshold != defaults.nmsThreshold ||
        options.maxDetections != defaults.maxDetections) {
        throw std::invalid_argument("Detection thresholds/limits apply only to detection models.");
    }
}

ModelConfig ModelConfig::load(const std::filesystem::path& manifestPath) {
    const cv::FileStorage file(readText(manifestPath), cv::FileStorage::READ | cv::FileStorage::MEMORY | cv::FileStorage::FORMAT_JSON);
    if (!file.isOpened() || static_cast<int>(file["version"]) != 1) {
        throw std::runtime_error("Unsupported model manifest; expected version 1.");
    }
    ModelConfig config;
    config.id = static_cast<std::string>(file["id"]);
    const std::string kind = static_cast<std::string>(file["kind"]);
    if (kind == "rtdetr") { config.kind = ModelKind::RtDetr; }
    else if (kind == "ctc") { config.kind = ModelKind::CtcRecognition; }
    else if (kind == "nanodet") {
        config.kind = ModelKind::NanoDet;
        config.defaultNmsThreshold = .6F;
        config.maxDetections = 100;
    }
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
    if (config.kind == ModelKind::NanoDet) {
        if (!file["dynamic_spatial"].isInt() ||
            (static_cast<int>(file["dynamic_spatial"]) != 0 && static_cast<int>(file["dynamic_spatial"]) != 1) ||
            !file["input_divisor"].isInt() || !file["nano_reg_max"].isInt()) {
            throw std::runtime_error("NanoDet requires dynamic_spatial, input_divisor and nano_reg_max.");
        }
        config.dynamicSpatial = static_cast<int>(file["dynamic_spatial"]) != 0;
        config.inputDivisor = static_cast<int>(file["input_divisor"]);
        config.nanoRegMax = static_cast<int>(file["nano_reg_max"]);
        const auto strides = file["nano_strides"];
        if (!strides.isSeq()) { throw std::runtime_error("NanoDet nano_strides is missing."); }
        config.nanoStrides.clear();
        for (const auto& stride : strides) {
            if (!stride.isInt()) { throw std::runtime_error("NanoDet strides must be integers."); }
            config.nanoStrides.push_back(static_cast<int>(stride));
        }
        config.inputMean = normalizationVector(file["mean"], "mean");
        config.inputStd = normalizationVector(file["std"], "std");
        nanoGeometry(config, {1, 1});
    }
    config.dynamicWidth = !file["dynamic_width"].empty() && static_cast<int>(file["dynamic_width"]) != 0;
    if (!file["max_input_width"].empty()) { config.maxInputWidth = static_cast<int>(file["max_input_width"]); }
    const auto tileSize = file["inference_tile_size"];
    if (!tileSize.empty() && (!tileSize.isInt() || static_cast<int>(tileSize) != 0)) {
        throw std::runtime_error("Tiled inference is not supported for vision models.");
    }
    const auto postprocessing = file["postprocessing"];
    if (!postprocessing.empty()) {
        const auto conventionNode = postprocessing["nms_iou_convention"];
        if (!conventionNode.empty()) {
            const std::string convention = static_cast<std::string>(conventionNode);
            if (convention != "continuous" && convention != "legacy_plus_one") {
                throw std::runtime_error("Unsupported NMS IoU convention.");
            }
            if (config.kind == ModelKind::NanoDet && convention != "continuous") {
                throw std::runtime_error("NanoDet requires continuous-coordinate NMS.");
            }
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
    return config;
}

cv::Mat prepareImage(const ModelConfig& config, const cv::Mat& image) {
    if (image.empty() || image.type() != CV_8UC3) {
        throw std::invalid_argument("Input image must be a non-empty BGR uint8 image with three channels.");
    }
    if (config.kind == ModelKind::RtDetr) {
        return cv::dnn::blobFromImage(image, 1.0 / 255.0, config.inputSize, {}, true, false, CV_32F);
    }
    if (config.kind == ModelKind::NanoDet) {
        const auto geometry = nanoGeometry(config, image.size());
        const cv::Matx33d warp(geometry.ratio, 0, geometry.offsetX,
                              0, geometry.ratio, geometry.offsetY, 0, 0, 1);
        cv::Mat resized;
        cv::warpPerspective(image, resized, warp, geometry.resized, cv::INTER_LINEAR,
                            cv::BORDER_CONSTANT, cv::Scalar(0, 0, 0));
        cv::Mat normalized;
        resized.convertTo(normalized, CV_32FC3, 1.0 / 255.0);
        detail::forImageRows(normalized.rows, [&](const cv::Range& rows) {
            for (int y = rows.start; y < rows.end; ++y) {
                auto* row = normalized.ptr<cv::Vec3f>(y);
                for (int x = 0; x < normalized.cols; ++x) {
                    for (int channel = 0; channel < 3; ++channel) {
                        row[x][channel] = (row[x][channel] - config.inputMean[channel] / 255.0F) /
                                          (config.inputStd[channel] / 255.0F);
                    }
                }
            }
        });
        cv::Mat canvas(geometry.padded, CV_32FC3, cv::Scalar(0, 0, 0));
        normalized.copyTo(canvas(cv::Rect(0, 0, geometry.resized.width, geometry.resized.height)));
        return cv::dnn::blobFromImage(canvas, 1.0, canvas.size(), {}, false, false, CV_32F);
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
    if (config.kind == ModelKind::NanoDet) {
        const auto geometry = nanoGeometry(config, size);
        const int bins = config.nanoRegMax + 1;
        const int channels = classes + 4 * bins;
        requireTensor(outputs[0], channels);
        int expectedRows = 0;
        for (const int stride : config.nanoStrides) {
            expectedRows += ((geometry.padded.height + stride - 1) / stride) *
                            ((geometry.padded.width + stride - 1) / stride);
        }
        if (outputs[0].size[1] != expectedRows) {
            throw std::runtime_error("NanoDet output grid count does not match the prepared spatial dimensions.");
        }
        result.inputSize = geometry.padded;
        std::vector<Detection> candidates;
        int index = 0;
        for (const int stride : config.nanoStrides) {
            const int height = (geometry.padded.height + stride - 1) / stride;
            const int width = (geometry.padded.width + stride - 1) / stride;
            for (int y = 0; y < height; ++y) {
                for (int x = 0; x < width; ++x, ++index) {
                    const float* row = outputs[0].ptr<float>() + index * channels;
                    if (!std::all_of(row, row + channels, [](float value) { return std::isfinite(value); }) ||
                        !std::all_of(row, row + classes, [](float value) { return value >= 0 && value <= 1; }) ||
                        *std::max_element(row, row + classes) <= options.confidenceThreshold) { continue; }
                    const float left = distributionDistance(row + classes, bins, stride);
                    const float top = distributionDistance(row + classes + bins, bins, stride);
                    const float right = distributionDistance(row + classes + 2 * bins, bins, stride);
                    const float bottom = distributionDistance(row + classes + 3 * bins, bins, stride);
                    const float x1 = std::clamp(x * stride - left, 0.0F, static_cast<float>(geometry.padded.width));
                    const float y1 = std::clamp(y * stride - top, 0.0F, static_cast<float>(geometry.padded.height));
                    const float x2 = std::clamp(x * stride + right, 0.0F, static_cast<float>(geometry.padded.width));
                    const float y2 = std::clamp(y * stride + bottom, 0.0F, static_cast<float>(geometry.padded.height));
                    if (x2 <= x1 || y2 <= y1) { continue; }
                    for (int classId = 0; classId < classes; ++classId) {
                        if (row[classId] > options.confidenceThreshold) {
                            candidates.push_back({classId, config.labels[classId], row[classId], {x1, y1, x2 - x1, y2 - y1}});
                        }
                    }
                }
            }
        }
        std::stable_sort(candidates.begin(), candidates.end(), [](const auto& a, const auto& b) { return a.confidence > b.confidence; });
        std::vector<Detection> selected;
        for (const auto& candidate : candidates) {
            if (std::any_of(selected.begin(), selected.end(), [&](const auto& kept) {
                    return candidate.classId == kept.classId && intersectionOverUnion(candidate.box, kept.box) > options.nmsThreshold;
                })) { continue; }
            selected.push_back(candidate);
            auto restored = candidate;
            const double x1 = (candidate.box.x - geometry.offsetX) / geometry.ratio;
            const double y1 = (candidate.box.y - geometry.offsetY) / geometry.ratio;
            const double x2 = (candidate.box.x + candidate.box.width - geometry.offsetX) / geometry.ratio;
            const double y2 = (candidate.box.y + candidate.box.height - geometry.offsetY) / geometry.ratio;
            restored.box = {static_cast<float>(x1), static_cast<float>(y1),
                            static_cast<float>(x2 - x1), static_cast<float>(y2 - y1)};
            if (clipBox(restored, size)) { result.detections.push_back(std::move(restored)); }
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

VisionModel::VisionModel(const std::filesystem::path& manifestPath, std::span<const unsigned char> modelBytes)
    : config_(ModelConfig::load(manifestPath)), model_(modelBytes) {}

Prediction VisionModel::predict(const cv::Mat& image, const InferenceOptions& options) {
    validateOptions(options);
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
