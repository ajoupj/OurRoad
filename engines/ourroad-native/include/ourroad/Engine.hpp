#pragma once

#include <cstdint>
#include <filesystem>
#include <memory>
#include <span>
#include <string>
#include <variant>
#include <vector>

#include <ourroad/SegmentationModel.hpp>
#include <ourroad/VisionModel.hpp>

namespace ourroad {

using ModelHandle = std::uint64_t;
enum class EngineModelKind { NanoDet, RtDetr, CtcRecognition, Segmentation };

const char* modelKindName(EngineModelKind kind);

struct EngineModelInfo {
    ModelHandle handle = 0;
    std::string id;
    EngineModelKind kind = EngineModelKind::NanoDet;
    std::filesystem::path manifestPath;
    cv::Size inputSize;
    std::vector<std::string> labels;
};

using EnginePrediction = std::variant<Prediction, SegmentationPrediction>;

struct EngineResult {
    ModelHandle handle = 0;
    std::string modelId;
    EngineModelKind kind = EngineModelKind::NanoDet;
    cv::Size originalSize;
    EnginePrediction value;
};

// In-memory UTF-8 JSON, with no image encoding or filesystem writes. Segmentation
// masks remain in EngineResult::value for native/wasm adapters to render or save.
// CTC is cropped-text recognition; it does not locate text in a full image.
std::string serializeEngineModelInfo(const EngineModelInfo& info);
std::string serializeEngineResult(const EngineResult& result);

// One active network per Engine bounds mobile memory. All operations are
// synchronous: adapters must serialize access on their worker thread.
class Engine final {
public:
    Engine() = default;
    Engine(const Engine&) = delete;
    Engine& operator=(const Engine&) = delete;

    // Replaces/releases the previous network before loading the new one. Any
    // load failure leaves this Engine unloaded. Handles increase on success and
    // are scoped to this Engine; released/replaced handles are never reused.
    EngineModelInfo load(const std::filesystem::path& manifestPath);
    // Memory loading uses the same manifest contract without opening its model
    // path. Import is synchronous; the caller may clear bytes after return.
    EngineModelInfo load(const std::filesystem::path& manifestPath, std::span<const unsigned char> modelBytes);
    bool loaded() const noexcept;
    const char* inferenceProvider() const noexcept;
    // The reference is valid until the next load/release; throws if unloaded.
    const EngineModelInfo& info() const;
    EngineResult predict(const cv::Mat& bgrImage, const InferenceOptions& options = {});
    EngineResult predict(ModelHandle handle, const cv::Mat& bgrImage,
                         const InferenceOptions& options = {});
    void release() noexcept;
    // A stale/missing handle returns false without releasing the active model.
    bool release(ModelHandle handle) noexcept;

private:
    EngineModelInfo loadImpl(const std::filesystem::path& manifestPath,
                             std::span<const unsigned char> modelBytes, bool fromMemory);
    EngineModelInfo info_;
    ModelHandle nextHandle_ = 1;
    std::unique_ptr<VisionModel> vision_;
    std::unique_ptr<SegmentationModel> segmentation_;
};

} // namespace ourroad
