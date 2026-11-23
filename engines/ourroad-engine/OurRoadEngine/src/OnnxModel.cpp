#include <ourroad/OnnxModel.hpp>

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
    net_.setInput(inputBlob, inputName);
    std::vector<cv::Mat> outputs;
    net_.forward(outputs, outputNames);
    for (auto& output : outputs) { output = output.clone(); }
    return outputs;
}

cv::Mat OnnxModel::infer(const cv::Mat& inputBlob) {
    if (inputBlob.empty()) {
        throw std::invalid_argument("ONNX input tensor must not be empty.");
    }
    net_.setInput(inputBlob);
    return net_.forward().clone();
}

} // namespace ourroad
