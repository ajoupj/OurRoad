#pragma once

#include <memory>
#include <span>
#include <string>
#include <vector>

#include <opencv2/core/mat.hpp>

namespace ourroad {

class AndroidOnnxAccelerator {
public:
    virtual ~AndroidOnnxAccelerator() = default;

    [[nodiscard]] virtual const char* provider() const noexcept = 0;
    [[nodiscard]] virtual std::vector<cv::Mat> inferAll(
        const cv::Mat& inputBlob,
        const std::string& inputName,
        const std::vector<std::string>& outputNames) = 0;
};

void setAndroidOnnxWebGpuEligible(bool eligible) noexcept;

[[nodiscard]] std::unique_ptr<AndroidOnnxAccelerator> createAndroidOnnxAccelerator(
    std::span<const unsigned char> modelBytes) noexcept;

} // namespace ourroad
