#include "VisionSession.hpp"

#include <opencv2/core/version.hpp>

#include <algorithm>
#include <chrono>
#include <cmath>
#include <iomanip>
#include <limits>
#include <locale>
#include <sstream>
#include <stdexcept>
#include <string_view>
#include <thread>

#if defined(__ANDROID__)
#include <sched.h>
#endif

namespace ourroad::expo {
namespace {
using Clock = std::chrono::steady_clock;
unsigned availableCpuThreads() {
#if defined(__ANDROID__)
    // Count CPUs eligible to run the inference worker under its Android affinity mask.
    cpu_set_t affinity{};
    if (sched_getaffinity(0, sizeof(affinity), &affinity) == 0) {
        const auto eligible = CPU_COUNT(&affinity);
        if (eligible > 0) return static_cast<unsigned>(eligible);
    }
#endif
    return std::max(1U, std::thread::hardware_concurrency());
}

double elapsed(Clock::time_point start) {
    return std::chrono::duration<double, std::milli>(Clock::now() - start).count();
}
std::string quote(const std::string& value) {
    constexpr char digits[] = "0123456789abcdef";
    std::string out = "\"";
    for (const unsigned char c : value) {
        if (c == '"' || c == '\\') { out += '\\'; out += static_cast<char>(c); }
        else if (c < 32) { out += "\\u00"; out += digits[c >> 4]; out += digits[c & 15]; }
        else out += static_cast<char>(c);
    }
    return out + '"';
}
std::ostringstream jsonStream() {
    std::ostringstream out;
    out.imbue(std::locale::classic());
    out << std::setprecision(std::numeric_limits<double>::max_digits10);
    return out;
}
std::string normalizeBusRoute(std::string_view text) {
    // Keep only complete route numbers, including a short suffix such as 13-1.
    std::string normalized;
    for (std::size_t i = 0; i < text.size();) {
        const auto c = static_cast<unsigned char>(text[i]);
        if (c < 0x80) {
            if (c != ' ' && c != '\t' && c != '\n' && c != '\r') normalized += text[i];
            ++i;
            continue;
        }
        if (text.size() - i < 3) return {};
        const auto second = static_cast<unsigned char>(text[i + 1]);
        const auto third = static_cast<unsigned char>(text[i + 2]);
        if (c == 0xEF && second == 0xBC && third >= 0x90 && third <= 0x99) {
            normalized += static_cast<char>('0' + third - 0x90);
        } else if ((c == 0xEF && second == 0xBC && third == 0x8D) ||
                   (c == 0xEF && second == 0xB9 && third == 0xA3) ||
                   (c == 0xE2 && second == 0x80 && third >= 0x90 && third <= 0x95) ||
                   (c == 0xE2 && second == 0x88 && third == 0x92)) {
            normalized += '-';
        } else {
            return {};
        }
        i += 3;
    }
    const auto validDigits = [](std::string_view value, std::size_t maxLength) {
        return !value.empty() && value.size() <= maxLength &&
            std::all_of(value.begin(), value.end(), [](char c) { return c >= '0' && c <= '9'; });
    };
    const std::string_view route(normalized);
    const auto dash = route.find('-');
    if (!validDigits(route.substr(0, dash), 4)) return {};
    if (dash != std::string_view::npos && !validDigits(route.substr(dash + 1), 2)) return {};
    return normalized;
}
} // namespace

VisionSession::VisionSession() : availableThreads_(availableCpuThreads()) {
    cv::setNumThreads(static_cast<int>(availableThreads_));
}

void VisionSession::configure(BusOptions options) {
    for (const float p : {options.confidence, options.recognition, options.nms, options.cropPadding}) {
        if (!std::isfinite(p) || p < 0 || p > 1) throw std::invalid_argument("Invalid bus probability or padding.");
    }
    if (options.cropPadding > 0.25F || options.maxDetections < 1 || options.maxDetections > 12 ||
        options.classIds.empty() || options.classIds.size() > 32 ||
        std::any_of(options.classIds.begin(), options.classIds.end(), [](int id) { return id < 0; })) {
        throw std::invalid_argument("Invalid bus detection configuration.");
    }
    bus_ = std::move(options);
}

std::string VisionSession::load(const std::string& role, const std::filesystem::path& manifest,
                                std::span<const unsigned char> model) {
    if (role != "detector" && role != "recognizer" && role != "landcover") {
        throw std::invalid_argument("Unknown native model role.");
    }
    auto candidate = std::make_unique<Engine>();
    const auto info = candidate->load(manifest, model);
    if ((role == "recognizer" && info.kind != EngineModelKind::CtcRecognition) ||
        (role == "landcover" && info.kind != EngineModelKind::Segmentation) ||
        (role == "detector" && info.kind != EngineModelKind::NanoDet)) {
        throw std::invalid_argument("Model kind does not match its role.");
    }
    if (role == "detector" && std::any_of(bus_.classIds.begin(), bus_.classIds.end(),
            [&](int id) { return static_cast<std::size_t>(id) >= info.labels.size(); })) {
        throw std::invalid_argument("Bus class id does not exist in this model.");
    }
    engines_[role] = std::move(candidate);
    return serializeEngineModelInfo(info);
}

Engine& VisionSession::engine(const std::string& role) {
    const auto item = engines_.find(role);
    if (item == engines_.end()) throw std::logic_error("Required model is not prepared: " + role);
    return *item->second;
}

std::string VisionSession::recognizeBus(const cv::Mat& image) {
    auto& detector = engine("detector");
    auto& recognizer = engine("recognizer");
    const auto start = Clock::now();
    InferenceOptions options;
    options.confidenceThreshold = bus_.confidence;
    options.nmsThreshold = bus_.nms;
    options.maxDetections = bus_.maxDetections;
    const auto detectionResult = detector.predict(image, options);
    const auto& prediction = std::get<Prediction>(detectionResult.value);
    const double detectionMs = elapsed(start);
    const auto recognitionStart = Clock::now();
    auto out = jsonStream();
    out << "{\"width\":" << image.cols << ",\"height\":" << image.rows << ",\"detections\":[";
    bool first = true;
    for (const auto& detection : prediction.detections) {
        if (std::find(bus_.classIds.begin(), bus_.classIds.end(), detection.classId) == bus_.classIds.end()) continue;
        const auto box = detection.box & cv::Rect2f(0, 0, static_cast<float>(image.cols), static_cast<float>(image.rows));
        if (box.width < 1 || box.height < 1) continue;
        const int left = std::max(0, static_cast<int>(std::floor(box.x - box.width * bus_.cropPadding)));
        const int top = std::max(0, static_cast<int>(std::floor(box.y - box.height * bus_.cropPadding)));
        const int right = std::min(image.cols, static_cast<int>(std::ceil(box.x + box.width * (1 + bus_.cropPadding))));
        const int bottom = std::min(image.rows, static_cast<int>(std::ceil(box.y + box.height * (1 + bus_.cropPadding))));
        std::string route;
        float textConfidence = 0;
        try {
            const auto result = recognizer.predict(image(cv::Rect(left, top, right - left, bottom - top)));
            const auto& text = std::get<Prediction>(result.value);
            if (!std::isfinite(text.textConfidence) || text.textConfidence < 0 || text.textConfidence > 1) {
                throw std::runtime_error("Invalid recognition confidence.");
            }
            textConfidence = text.textConfidence;
            if (textConfidence >= bus_.recognition) route = normalizeBusRoute(text.text);
        } catch (const std::exception&) {
            // A bad crop must not erase a valid route-number-region detection.
        }
        out << (first ? "" : ",") << "{\"box\":[" << box.x << ',' << box.y << ',' << box.width << ',' << box.height
            << "],\"score\":" << detection.confidence << ",\"route\":" << quote(route)
            << ",\"textConfidence\":" << textConfidence << '}';
        first = false;
    }
    out << "],\"timing\":{\"detectionMs\":" << detectionMs << ",\"recognitionMs\":" << elapsed(recognitionStart)
        << ",\"totalMs\":" << elapsed(start) << "}}";
    return out.str();
}

std::string VisionSession::classifyLandcover(const cv::Mat& image) {
    return serializeEngineResult(engine("landcover").predict(image));
}

std::string VisionSession::runtimeInfo() const {
    const bool hardwareUsed = std::any_of(engines_.begin(), engines_.end(), [](const auto& item) {
        return std::string_view(item.second->inferenceProvider()) != "opencv-cpu";
    });
    auto out = jsonStream();
    out << "{\"engine\":\"opencv\",\"provider\":" << quote(hardwareUsed ? "onnxruntime+opencv" : "opencv")
        << ",\"device\":" << quote(hardwareUsed ? "hardware+cpu" : "cpu") << ",\"opencvVersion\":"
        << quote(CV_VERSION) << ",\"threads\":" << cv::getNumThreads() << ",\"availableThreads\":" << availableThreads_
        << ",\"loadedModels\":[";
    bool first = true;
    for (const auto& [role, model] : engines_) {
        out << (first ? "" : ",") << "{\"role\":" << quote(role) << ",\"modelId\":" << quote(model->info().id)
            << ",\"kind\":" << quote(modelKindName(model->info().kind))
            << ",\"inferenceProvider\":" << quote(model->inferenceProvider()) << '}';
        first = false;
    }
    return out.str() + "]}";
}

} // namespace ourroad::expo
