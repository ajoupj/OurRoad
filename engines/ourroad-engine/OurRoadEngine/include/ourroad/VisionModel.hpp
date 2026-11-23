#pragma once

#include <filesystem>
#include <string>
#include <vector>

#include <opencv2/core.hpp>
#include <ourroad/OnnxModel.hpp>

namespace ourroad {

enum class ModelKind { YoloX, RtDetr, CtcRecognition };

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
    int inferenceTileSize = 0;
    bool continuousNms = false;
    float defaultNmsThreshold = 0.45F;
    int maxDetections = 0; // Optional manifest cap; zero keeps the caller's limit.

    static ModelConfig load(const std::filesystem::path& manifestPath);
};

struct ModelStatus {
    std::string id;
    std::filesystem::path manifestPath;
    std::filesystem::path sourcePath;
    bool sourceExists = false;
    bool exported = false;
};

// The supplied root is mobility-ai/models, not a hard-coded desktop path.
std::vector<ModelStatus> inspectModels(const std::filesystem::path& modelsRoot);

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

// These functions also allow preprocessing and decoding to be tested without weights.
cv::Mat prepareImage(const ModelConfig& config, const cv::Mat& bgrImage);
Prediction decodeOutputs(const ModelConfig& config, const std::vector<cv::Mat>& outputs,
                         cv::Size originalSize, const InferenceOptions& options = {});
std::vector<cv::Rect> inferenceRegions(cv::Size originalSize, int tileSize);
Prediction mergeTilePredictions(const ModelConfig& config, const std::vector<cv::Rect>& regions,
                               const std::vector<Prediction>& predictions, cv::Size originalSize,
                               const InferenceOptions& options = {});

class VisionModel final {
public:
    explicit VisionModel(const std::filesystem::path& manifestPath);
    const ModelConfig& config() const noexcept { return config_; }
    // Synchronous; serialize calls to an instance and use an RN worker thread.
    Prediction predict(const cv::Mat& bgrImage, const InferenceOptions& options = {});

private:
    ModelConfig config_;
    OnnxModel model_;
};

} // namespace ourroad
