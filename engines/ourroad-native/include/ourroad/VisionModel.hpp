#pragma once

#include <filesystem>
#include <span>
#include <string>
#include <vector>

#include <opencv2/core.hpp>
#include <ourroad/OnnxModel.hpp>

namespace ourroad {

enum class ModelKind { NanoDet, RtDetr, CtcRecognition };

struct ModelConfig {
    std::string id;
    ModelKind kind{};
    std::filesystem::path modelPath;
    std::string inputName;
    cv::Size inputSize;
    std::vector<std::string> outputNames;
    std::vector<std::string> labels;
    bool dynamicWidth = false;
    int maxInputWidth = 3200;
    float defaultNmsThreshold = 0.45F;
    int maxDetections = 0; // Optional manifest cap; zero keeps the caller's limit.
    bool dynamicSpatial = false;
    int inputDivisor = 32;
    int nanoRegMax = 7;
    std::vector<int> nanoStrides{8, 16, 32, 64};
    cv::Vec3f inputMean{103.53F, 116.28F, 123.675F};
    cv::Vec3f inputStd{57.375F, 57.12F, 58.395F};

    static ModelConfig load(const std::filesystem::path& manifestPath);
};

struct Detection {
    int classId = 0;
    std::string label;
    float confidence = 0;
    cv::Rect2f box;
};

struct Prediction {
    std::vector<Detection> detections;
    std::string text;
    float textConfidence = 0;
    cv::Size inputSize;
    std::size_t tileCount = 1;
    double preprocessMs = 0;
    double inferenceMs = 0;
    double postprocessMs = 0;
};

struct InferenceOptions {
    float confidenceThreshold = 0.3F;
    float nmsThreshold = -1.0F; // -1 selects the manifest default (legacy fallback: 0.45).
    int maxDetections = 300;
};

// Segmentation and cropped CTC recognition do not accept detection options.
void validateNoDetectionOptions(const InferenceOptions& options);

// These functions also allow preprocessing and decoding to be tested without weights.
cv::Mat prepareImage(const ModelConfig& config, const cv::Mat& bgrImage);
Prediction decodeOutputs(const ModelConfig& config, const std::vector<cv::Mat>& outputs,
                         cv::Size originalSize, const InferenceOptions& options = {});

class VisionModel final {
public:
    explicit VisionModel(const std::filesystem::path& manifestPath);
    VisionModel(const std::filesystem::path& manifestPath, std::span<const unsigned char> modelBytes);
    const ModelConfig& config() const noexcept { return config_; }
    const char* inferenceProvider() const noexcept { return model_.inferenceProvider(); }
    // Synchronous; serialize calls to an instance and use an RN worker thread.
    Prediction predict(const cv::Mat& bgrImage, const InferenceOptions& options = {});

private:
    ModelConfig config_;
    OnnxModel model_;
};

} // namespace ourroad
