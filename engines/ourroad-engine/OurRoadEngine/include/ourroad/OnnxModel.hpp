#pragma once

#include <filesystem>
#include <string>
#include <vector>

#include <opencv2/core/mat.hpp>
#include <opencv2/dnn.hpp>

namespace ourroad {

// A loaded model is reused across calls. Call infer() on a worker thread and
// serialize access to a single instance. Input preprocessing belongs to the caller.
class OnnxModel final {
public:
    explicit OnnxModel(const std::filesystem::path& modelPath);

    // Returns an owned copy of the default output tensor.
    [[nodiscard]] cv::Mat infer(const cv::Mat& inputBlob);
    [[nodiscard]] std::vector<cv::Mat> inferAll(
        const cv::Mat& inputBlob,
        const std::string& inputName,
        const std::vector<std::string>& outputNames);

private:
    cv::dnn::Net net_;
};

} // namespace ourroad
