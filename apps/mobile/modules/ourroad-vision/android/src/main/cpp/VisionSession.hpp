#pragma once

#include <ourroad/Engine.hpp>

#include <filesystem>
#include <map>
#include <memory>
#include <span>
#include <string>
#include <vector>

namespace ourroad::expo {

struct BusOptions {
    float confidence = 0.4738057255744934F;
    float recognition = 0.8F;
    float nms = 0.6F;
    float cropPadding = 0.08F;
    int maxDetections = 6;
    std::vector<int> classIds{0};
};

// Owned by one Android module worker. No network calls or model-file writes.
class VisionSession final {
public:
    VisionSession();
    void configure(BusOptions options);
    std::string load(const std::string& role, const std::filesystem::path& manifest,
                     std::span<const unsigned char> model);
    std::string recognizeBus(const cv::Mat& image);
    std::string classifyLandcover(const cv::Mat& image);
    std::string runtimeInfo() const;

private:
    Engine& engine(const std::string& role);
    std::map<std::string, std::unique_ptr<Engine>> engines_;
    BusOptions bus_;
    unsigned availableThreads_ = 1;
};

} // namespace ourroad::expo
