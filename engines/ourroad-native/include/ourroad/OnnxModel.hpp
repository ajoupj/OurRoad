#pragma once

#include <filesystem>
#include <memory>
#include <span>
#include <string>
#include <vector>

#include <opencv2/core/mat.hpp>
#include <opencv2/dnn.hpp>

namespace ourroad {

#if defined(OURROADENGINE_ANDROID_ACCELERATOR)
class AndroidOnnxAccelerator;
#endif

// A loaded model is reused across calls. Call infer() on a worker thread and
// serialize access to a single instance. Input preprocessing belongs to the caller.
class OnnxModel final {
public:
    explicit OnnxModel(const std::filesystem::path& modelPath);
    // Parses synchronously and owns the imported network. The caller may clear
    // the original plaintext buffer once construction returns.
    explicit OnnxModel(std::span<const unsigned char> modelBytes);

    // Returns an owned copy of the default output tensor.
    [[nodiscard]] cv::Mat infer(const cv::Mat& inputBlob);
    [[nodiscard]] std::vector<cv::Mat> inferAll(
        const cv::Mat& inputBlob,
        const std::string& inputName,
        const std::vector<std::string>& outputNames);
    [[nodiscard]] const char* inferenceProvider() const noexcept;

private:
    cv::dnn::Net net_;
#if defined(OURROADENGINE_ANDROID_ACCELERATOR)
    std::shared_ptr<AndroidOnnxAccelerator> accelerator_;
    bool acceleratorHasRun_ = false;
#endif
};

} // namespace ourroad
