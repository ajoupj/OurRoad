#pragma once

#include <array>
#include <cstdint>
#include <filesystem>
#include <span>
#include <string>
#include <vector>

#include <opencv2/core.hpp>
#include <ourroad/OnnxModel.hpp>

namespace ourroad {

struct SegmentationNormalization {
    // Raw sensor values in RGB order, before clipping and (x-offset)/divisor.
    std::array<float, 3> low{};
    std::array<float, 3> high{};
    float offset = 0.5F;
    float divisor = 0.25F;
};

struct SegmentationConfig {
    std::string id;
    std::filesystem::path modelPath;
    std::string inputName;
    std::vector<std::string> outputNames;
    cv::Size inputSize;
    int inputChannels = 3;
    std::string inputColor = "RGB";
    SegmentationNormalization normalization;
    std::vector<std::string> labels;
    std::vector<std::string> koreanNames;
    std::vector<int> outputLabelValues;
    std::vector<cv::Vec3b> paletteRgb;
    int inferenceTileSize = 512;

    static SegmentationConfig load(const std::filesystem::path& manifestPath);
};

struct SegmentationClassArea {
    int classIndex = 0;
    int labelCode = 0;
    std::string label;
    std::string koreanName;
    std::uint64_t pixelCount = 0;
    double pixelRatio = 0;
};

struct SegmentationPrediction {
    std::string modelId;
    cv::Size inputSize;
    cv::Mat classMask; // CV_8UC1, contiguous class indices, original image size.
    cv::Mat labelMask; // CV_8UC1, source label codes, original image size.
    cv::Mat colorMask; // CV_8UC3, BGR palette rendering, original image size.
    std::vector<SegmentationClassArea> areas;
    std::size_t tileCount = 1;
    double preprocessMs = 0;
    double inferenceMs = 0;
    double postprocessMs = 0;
};

// Pure helpers are also usable by contract tests without model weights.
// Raw BGR input may be uint8, uint16 or finite float32. There is no /255 step.
// These are supported storage types, not calibration for arbitrary sensors:
// band order, raw value scale and ground resolution must match the model data.
// The current AI Hub AP25 model was trained with uint8 RGB aerial imagery.
cv::Mat prepareSegmentationImage(const SegmentationConfig& config, const cv::Mat& bgrImage);
cv::Mat decodeSegmentationLogits(const SegmentationConfig& config, const cv::Mat& logits);
std::vector<cv::Rect> segmentationRegions(cv::Size originalSize, int nativeTileSize);
cv::Mat prepareSegmentationTile(const cv::Mat& bgrImage, const cv::Rect& region, int nativeTileSize);
void mergeSegmentationTile(cv::Mat& originalClassMask, const cv::Rect& region,
                           const cv::Mat& networkClassMask, int nativeTileSize);
SegmentationPrediction makeSegmentationPrediction(const SegmentationConfig& config,
                                                  const cv::Mat& originalClassMask);

class SegmentationModel final {
public:
    explicit SegmentationModel(const std::filesystem::path& manifestPath);
    SegmentationModel(const std::filesystem::path& manifestPath, std::span<const unsigned char> modelBytes);
    const SegmentationConfig& config() const noexcept { return config_; }
    const char* inferenceProvider() const noexcept { return model_.inferenceProvider(); }
    // Synchronous. Reuse an instance on one worker thread and serialize calls.
    SegmentationPrediction predict(const cv::Mat& bgrImage);

private:
    SegmentationConfig config_;
    OnnxModel model_;
};

// Writes four PNGs and result.json through filesystem streams, including Unicode
// Windows paths. Non-uint8 input is scaled only for the display overlay.
// Pixel ratios describe image pixels, not a physical/georeferenced area.
std::string saveSegmentationPrediction(const SegmentationPrediction& prediction,
                                       const cv::Mat& sourceBgrImage,
                                       const std::filesystem::path& outputDirectory);

} // namespace ourroad
