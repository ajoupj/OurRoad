#include <ourroad/OnnxModel.hpp>

#if defined(OURROADENGINE_ANDROID_ACCELERATOR)
#include <ourroad/AndroidOnnxAccelerator.hpp>
#include <android/log.h>
#endif

#include <stdexcept>
#include <fstream>

namespace ourroad {
namespace {
std::string pathText(const std::filesystem::path& path) {
    const auto value = path.u8string();
    return {reinterpret_cast<const char*>(value.data()), value.size()};
}
}

OnnxModel::OnnxModel(const std::filesystem::path& modelPath) {
    // filesystem streams also support Windows paths containing Korean characters.
    std::ifstream stream(modelPath, std::ios::binary | std::ios::ate);
    if (!stream) {
        throw std::runtime_error("Cannot open ONNX model: " + pathText(modelPath));
    }
    const auto length = stream.tellg();
    if (length <= 0) {
        throw std::runtime_error("ONNX model is empty: " + pathText(modelPath));
    }
    std::vector<unsigned char> bytes(static_cast<std::size_t>(length));
    stream.seekg(0);
    if (!stream.read(reinterpret_cast<char*>(bytes.data()), static_cast<std::streamsize>(bytes.size()))) {
        throw std::runtime_error("Could not read the complete ONNX model: " + pathText(modelPath));
    }
    net_ = cv::dnn::readNetFromONNX(bytes);
    if (net_.empty()) {
        throw std::runtime_error("Failed to load ONNX model: " + pathText(modelPath));
    }
    net_.setPreferableBackend(cv::dnn::DNN_BACKEND_OPENCV);
#if defined(OURROADENGINE_ANDROID_ACCELERATOR)
    accelerator_ = createAndroidOnnxAccelerator(bytes);
#endif
}

OnnxModel::OnnxModel(std::span<const unsigned char> modelBytes) {
    if (modelBytes.empty()) { throw std::invalid_argument("ONNX model bytes must not be empty."); }
    net_ = cv::dnn::readNetFromONNX(reinterpret_cast<const char*>(modelBytes.data()), modelBytes.size());
    if (net_.empty()) { throw std::runtime_error("Failed to load ONNX model from memory."); }
    net_.setPreferableBackend(cv::dnn::DNN_BACKEND_OPENCV);
#if defined(OURROADENGINE_ANDROID_ACCELERATOR)
    accelerator_ = createAndroidOnnxAccelerator(modelBytes);
#endif
}

std::vector<cv::Mat> OnnxModel::inferAll(
    const cv::Mat& inputBlob,
    const std::string& inputName,
    const std::vector<std::string>& outputNames) {
    if (inputBlob.empty()) {
        throw std::invalid_argument("ONNX input tensor must not be empty.");
    }
    if (outputNames.empty()) {
        throw std::invalid_argument("At least one ONNX output name is required.");
    }
#if defined(OURROADENGINE_ANDROID_ACCELERATOR)
    if (accelerator_) {
        try {
            auto outputs = accelerator_->inferAll(inputBlob, inputName, outputNames);
            if (!acceleratorHasRun_) {
                __android_log_print(ANDROID_LOG_INFO, "OurRoadVision", "ONNX input %s accelerated with %s",
                    inputName.c_str(), accelerator_->provider());
            }
            acceleratorHasRun_ = true;
            return outputs;
        } catch (const std::exception&) {
            // Keep the validated OpenCV session ready if a driver fails after initialization.
            __android_log_print(ANDROID_LOG_WARN, "OurRoadVision", "ONNX input %s switched to OpenCV CPU",
                inputName.c_str());
            accelerator_.reset();
            acceleratorHasRun_ = false;
        }
    }
#endif
    net_.setInput(inputBlob, inputName);
    std::vector<cv::Mat> outputs;
    net_.forward(outputs, outputNames);
    for (auto& output : outputs) { output = output.clone(); }
    return outputs;
}

const char* OnnxModel::inferenceProvider() const noexcept {
#if defined(OURROADENGINE_ANDROID_ACCELERATOR)
    if (accelerator_ && acceleratorHasRun_) return accelerator_->provider();
#endif
    return "opencv-cpu";
}

cv::Mat OnnxModel::infer(const cv::Mat& inputBlob) {
    if (inputBlob.empty()) {
        throw std::invalid_argument("ONNX input tensor must not be empty.");
    }
#if defined(OURROADENGINE_ANDROID_ACCELERATOR)
    acceleratorHasRun_ = false;
#endif
    net_.setInput(inputBlob);
    return net_.forward().clone();
}

} // namespace ourroad
