#ifdef _WIN32
#ifndef NOMINMAX
#define NOMINMAX
#endif
#ifndef WIN32_LEAN_AND_MEAN
#define WIN32_LEAN_AND_MEAN
#endif
#include <Windows.h>
#endif

#include <ourroad/VisionModel.hpp>
#include <ourroad/SegmentationModel.hpp>
#include <ourroad/Engine.hpp>

#include <algorithm>
#include <charconv>
#include <chrono>
#include <cmath>
#include <filesystem>
#include <fstream>
#include <iomanip>
#include <iostream>
#include <iterator>
#include <limits>
#include <locale>
#include <set>
#include <sstream>
#include <stdexcept>
#include <string>
#include <system_error>
#include <utility>
#include <vector>

#include <opencv2/imgcodecs.hpp>
#include <opencv2/imgproc.hpp>

namespace {
namespace fs = std::filesystem;
using Clock = std::chrono::steady_clock;

fs::path fromUtf8(const std::string& value) {
    return fs::path(std::u8string(value.begin(), value.end()));
}

fs::path defaultCatalog() {
    for (const auto& candidate : {fs::path("config/models.json"), fs::path("OurRoadEngine/config/models.json")}) {
        if (fs::is_regular_file(candidate)) { return fs::absolute(candidate); }
    }
    return {};
}

struct Arguments {
    fs::path modelsRoot = fs::path("../mobility-ai/models"); // Compatibility for --models-root.
    fs::path catalog = defaultCatalog();
    fs::path manifest;
    fs::path image;
    fs::path outputDirectory = fromUtf8("out/pc-test");
    std::string modelId;
    ourroad::InferenceOptions inference;
    int repeat = 1;
    int threads = 0;
    bool list = false;
    bool help = false;
    bool detectionOptionsSupplied = false;
};

struct Timing {
    double loadMs = 0;
    double warmupMs = 0;
    double preprocessMs = 0;
    double inferenceMs = 0;
    double postprocessMs = 0;
    double predictionMs = 0;
    int repeat = 1;
};

std::string utf8(const fs::path& path) {
    const auto text = path.u8string();
    return {reinterpret_cast<const char*>(text.data()), text.size()};
}

double elapsed(Clock::time_point start, Clock::time_point end) {
    return std::chrono::duration<double, std::milli>(end - start).count();
}

void help() {
    std::cout
        << "OurRoadEngine PC model test\n\n"
        << "  --list                         List the deployment catalog\n"
        << "  --catalog PATH                 Shared config/models.json (auto-detected from workspace)\n"
        << "  --models-root PATH             Explicit legacy model-root lookup instead of catalog\n"
        << "  --model ID                     yolox-tiny, ppocrv6-tiny-rec,\n"
        << "                                 unet-resnet18-mobile384-pretrained-aihub304\n"
        << "  --manifest PATH                Use an explicit model.json instead of --model\n"
        << "  --image PATH                   Input image for inference\n"
        << "  --output-dir PATH              Default: out/pc-test\n"
        << "  --confidence NUMBER            Detection threshold in [0,1], default 0.3\n"
        << "  --nms NUMBER                   NMS threshold in [0,1], default from manifest (fallback 0.45)\n"
        << "  --max-detections COUNT         Positive runtime output limit, default 300\n"
        << "  --repeat COUNT                 Positive measurement count, default 1\n"
        << "  --threads COUNT                Positive OpenCV CPU thread limit, default unchanged\n"
        << "  --help                         Show this help\n\n"
        << "Example:\n"
        << "  OurRoadEngine.PCTest.exe --model yolox-tiny --image bus.jpg --repeat 3\n\n"
        << "Inference performs one warmup, then reports the mean of --repeat runs.\n"
        << "Detection/OCR outputs: result.json and annotated.png.\n"
        << "Segmentation outputs: result.json, class_mask.png, label_mask.png, color_mask.png, overlay.png, benchmark.json.\n";
}

float threshold(const std::string& text, const std::string& option) {
    std::size_t consumed = 0;
    float value = 0;
    try {
        value = std::stof(text, &consumed);
    } catch (const std::exception&) {
        throw std::invalid_argument(option + " requires a number in [0,1].");
    }
    if (consumed != text.size() || !std::isfinite(value) || value < 0 || value > 1) {
        throw std::invalid_argument(option + " requires a finite number in [0,1].");
    }
    return value;
}

Arguments parse(const std::vector<std::string>& argv) {
    Arguments result;
    std::set<std::string> seen;
    for (std::size_t index = 0; index < argv.size(); ++index) {
        const auto& option = argv[index];
        if (!seen.insert(option).second) {
            throw std::invalid_argument("Option was supplied more than once: " + option);
        }
        if (option == "--help" || option == "-h") { result.help = true; continue; }
        if (option == "--list") { result.list = true; continue; }
        if (option != "--models-root" && option != "--catalog" && option != "--model" && option != "--manifest" &&
            option != "--image" && option != "--output-dir" && option != "--confidence" &&
            option != "--nms" && option != "--max-detections" && option != "--repeat" && option != "--threads") {
            throw std::invalid_argument("Unknown argument: " + option + ". Use --help.");
        }
        if (++index >= argv.size() || argv[index].empty() || argv[index].starts_with("--")) {
            throw std::invalid_argument("Missing value for " + option);
        }
        const auto& value = argv[index];
        if (option == "--confidence" || option == "--nms" || option == "--max-detections") {
            result.detectionOptionsSupplied = true;
        }
        if (option == "--models-root") { result.modelsRoot = fromUtf8(value); }
        else if (option == "--catalog") { result.catalog = fromUtf8(value); }
        else if (option == "--model") { result.modelId = value; }
        else if (option == "--manifest") { result.manifest = fromUtf8(value); }
        else if (option == "--image") { result.image = fromUtf8(value); }
        else if (option == "--output-dir") { result.outputDirectory = fromUtf8(value); }
        else if (option == "--confidence") { result.inference.confidenceThreshold = threshold(value, option); }
        else if (option == "--nms") { result.inference.nmsThreshold = threshold(value, option); }
        else if (option == "--repeat" || option == "--max-detections" || option == "--threads") {
            auto& count = option == "--repeat" ? result.repeat : option == "--threads" ? result.threads : result.inference.maxDetections;
            const auto parsed = std::from_chars(value.data(), value.data() + value.size(), count);
            if (parsed.ec != std::errc{} || parsed.ptr != value.data() + value.size() || count <= 0) {
                throw std::invalid_argument(option + " requires a positive integer.");
            }
        }
    }
    if (result.help) { return result; }
    if (seen.count("--catalog") && seen.count("--models-root")) {
        throw std::invalid_argument("Choose --catalog or legacy --models-root, not both.");
    }
    if (seen.count("--models-root")) { result.catalog.clear(); }
    if (result.list && (!result.modelId.empty() || !result.manifest.empty() || !result.image.empty())) {
        throw std::invalid_argument("Use --list by itself or with --models-root.");
    }
    if (!result.modelId.empty() && !result.manifest.empty()) {
        throw std::invalid_argument("Choose either --model or --manifest.");
    }
    return result;
}

std::string exportScript(const std::string& modelId) {
    if (modelId == "yolox-tiny") { return "scripts/export_yolox.py"; }
    if (modelId == "yolox-nano-buildings") { return "<mobility-root>/scripts/export_mobile_detector.py --checkpoint <trained best.pt>"; }
    if (modelId == "rtdetr-v2-r18vd") { return "scripts/export_rtdetr.py"; }
    if (modelId == "ppocrv6-tiny-rec") { return "scripts/export_ppocr.py"; }
    if (modelId == "unet-resnet18-mobile256-aihub304") { return "<mobility-root>/scripts/export_mobile_segmentation.py --checkpoint <trained best.pt>"; }
    return "scripts/export_*.py";
}

void listModels(const fs::path& root) {
    std::cout << "Models root: " << utf8(fs::absolute(root)) << '\n';
    for (const auto& model : ourroad::inspectModels(root)) {
        std::cout << '\n' << model.id << '\n'
                  << "  Original: " << (model.sourceExists ? "available" : "missing")
                  << "  " << utf8(model.sourcePath) << '\n'
                  << "  ONNX:     " << (model.exported ? "available" : "missing")
                  << "  " << utf8(model.manifestPath) << '\n';
        if (!model.exported) {
            std::cout << "  Export:   " << exportScript(model.id) << '\n';
        }
    }
}

struct CatalogModel {
    std::string id;
    std::string task;
    std::string scope;
    fs::path manifest;
};

std::vector<CatalogModel> catalogModels(const fs::path& path) {
    std::ifstream stream(path, std::ios::binary);
    if (!stream) { throw std::runtime_error("Cannot read model catalog: " + utf8(path)); }
    const std::string text{std::istreambuf_iterator<char>(stream), {}};
    const cv::FileStorage document(text, cv::FileStorage::READ | cv::FileStorage::MEMORY | cv::FileStorage::FORMAT_JSON);
    if (!document.isOpened() || static_cast<int>(document["version"]) != 1 || !document["models"].isSeq()) {
        throw std::invalid_argument("Expected deployment model catalog version 1.");
    }
    const auto workspace = fs::absolute(path).parent_path() / fromUtf8(static_cast<std::string>(document["workspace_root"]));
    const auto modelsRoot = workspace / fromUtf8(static_cast<std::string>(document["models_root"]));
    std::vector<CatalogModel> result;
    std::set<std::string> ids;
    for (const auto& entry : document["models"]) {
        CatalogModel model;
        model.id = static_cast<std::string>(entry["id"]);
        model.task = static_cast<std::string>(entry["task"]);
        model.scope = static_cast<std::string>(entry["scope"]);
        model.manifest = (modelsRoot / fromUtf8(static_cast<std::string>(entry["manifest"]))).lexically_normal();
        if (model.id.empty() || !ids.insert(model.id).second || !fs::is_regular_file(model.manifest)) {
            throw std::invalid_argument("Catalog IDs must be unique and reference existing manifests.");
        }
        result.push_back(std::move(model));
    }
    if (!ids.count(static_cast<std::string>(document["default_model"]))) {
        throw std::invalid_argument("The default deployment model is not in the catalog.");
    }
    return result;
}

void listCatalog(const fs::path& path) {
    std::cout << "Deployment catalog: " << utf8(fs::absolute(path)) << '\n';
    for (const auto& model : catalogModels(path)) {
        std::cout << model.id << " [" << model.task << "]\n  " << model.scope
                  << "\n  Manifest: " << utf8(model.manifest) << '\n';
    }
}

fs::path manifestFor(const Arguments& arguments) {
    if (!arguments.manifest.empty()) { return fs::absolute(arguments.manifest); }
    if (arguments.modelId.empty()) {
        throw std::invalid_argument("Select --model ID or --manifest PATH. Use --list to see model status.");
    }
    if (!arguments.catalog.empty()) {
        for (const auto& model : catalogModels(arguments.catalog)) {
            if (model.id == arguments.modelId) { return model.manifest; }
        }
        throw std::invalid_argument("Unknown deployment model ID: " + arguments.modelId + ". Use --list or --manifest.");
    }
    for (const auto& model : ourroad::inspectModels(arguments.modelsRoot)) {
        if (model.id != arguments.modelId) { continue; }
        if (!model.exported) {
            throw std::runtime_error("ONNX export is missing for " + model.id + ". Run " +
                exportScript(model.id) + "; expected " + utf8(model.manifestPath) + " and model.onnx.");
        }
        return fs::absolute(model.manifestPath);
    }
    throw std::invalid_argument("Unknown model ID: " + arguments.modelId + ". Use --list.");
}

cv::Mat readImage(const fs::path& path) {
    std::ifstream stream(path, std::ios::binary);
    if (!stream) { throw std::runtime_error("Cannot open image: " + utf8(path)); }
    const std::vector<unsigned char> bytes{
        std::istreambuf_iterator<char>(stream), std::istreambuf_iterator<char>()};
    if (stream.bad()) { throw std::runtime_error("Cannot read image: " + utf8(path)); }
    if (bytes.empty()) { throw std::runtime_error("Image file is empty: " + utf8(path)); }
    cv::Mat image = cv::imdecode(bytes, cv::IMREAD_COLOR_BGR);
    if (image.empty()) { throw std::runtime_error("Cannot decode image: " + utf8(path)); }
    return image;
}

void writeImage(const fs::path& path, const cv::Mat& image) {
    std::vector<unsigned char> encoded;
    if (!cv::imencode(".png", image, encoded)) {
        throw std::runtime_error("Cannot encode annotated PNG.");
    }
    std::ofstream stream(path, std::ios::binary | std::ios::trunc);
    if (!stream) { throw std::runtime_error("Cannot create image output: " + utf8(path)); }
    stream.write(reinterpret_cast<const char*>(encoded.data()), static_cast<std::streamsize>(encoded.size()));
    stream.close();
    if (!stream) { throw std::runtime_error("Cannot write image output: " + utf8(path)); }
}

cv::Mat annotate(const cv::Mat& source, const ourroad::Prediction& prediction) {
    cv::Mat image = source.clone();
    const cv::Scalar color(40, 210, 80);
    for (const auto& detection : prediction.detections) {
        const int left = std::clamp(static_cast<int>(std::floor(detection.box.x)), 0, image.cols - 1);
        const int top = std::clamp(static_cast<int>(std::floor(detection.box.y)), 0, image.rows - 1);
        const int right = std::clamp(static_cast<int>(std::ceil(detection.box.x + detection.box.width)), 0, image.cols - 1);
        const int bottom = std::clamp(static_cast<int>(std::ceil(detection.box.y + detection.box.height)), 0, image.rows - 1);
        cv::rectangle(image, cv::Point(left, top), cv::Point(right, bottom), color, 2, cv::LINE_AA);
        // OpenCV 5 requires optional HarfBuzz for text rendering. Keep the
        // portable build's overlay to boxes; labels/scores remain in JSON.
    }
    return image;
}

std::string quoted(const std::string& value) {
    std::string result = "\"";
    constexpr char hex[] = "0123456789abcdef";
    for (const unsigned char byte : value) {
        if (byte == '"') { result += "\\\""; }
        else if (byte == '\\') { result += "\\\\"; }
        else if (byte < 0x20) {
            result += "\\u00";
            result += hex[byte >> 4];
            result += hex[byte & 0x0f];
        } else { result += static_cast<char>(byte); }
    }
    result += '"';
    return result;
}

void requireFinite(double value) {
    if (!std::isfinite(value)) { throw std::runtime_error("Prediction contains a non-finite value."); }
}

void writeResult(const fs::path& path, const fs::path& manifest, const fs::path& imagePath,
                 const fs::path& annotatedPath, const ourroad::ModelConfig& config,
                 cv::Size imageSize, const ourroad::Prediction& prediction, const Timing& timing,
                 const ourroad::InferenceOptions& options) {
    for (const auto value : {timing.loadMs, timing.warmupMs, timing.preprocessMs,
                            timing.inferenceMs, timing.postprocessMs, timing.predictionMs,
                            static_cast<double>(prediction.textConfidence)}) {
        requireFinite(value);
    }
    std::ostringstream json;
    json.imbue(std::locale::classic());
    json << std::setprecision(std::numeric_limits<double>::max_digits10)
         << "{\n  \"modelId\": " << quoted(config.id)
         << ",\n  \"manifest\": " << quoted(utf8(manifest))
         << ",\n  \"image\": " << quoted(utf8(imagePath))
         << ",\n  \"imageSize\": [" << imageSize.width << ", " << imageSize.height << ']'
         << ",\n  \"inputSize\": [" << prediction.inputSize.width << ", " << prediction.inputSize.height << ']'
         << ",\n  \"tileCount\": " << prediction.tileCount
         << ",\n  \"postprocessing\": {\"confidenceThreshold\": " << options.confidenceThreshold
         << ", \"nmsThreshold\": " << (options.nmsThreshold < 0 ? config.defaultNmsThreshold : options.nmsThreshold)
         << ", \"nmsIouConvention\": " << quoted(config.continuousNms ? "continuous" : "legacy_plus_one")
         << ", \"maxDetections\": " << (config.maxDetections > 0 ? std::min(config.maxDetections, options.maxDetections) : options.maxDetections) << '}'
         << ",\n  \"detections\": [";
    bool first = true;
    for (const auto& detection : prediction.detections) {
        for (const auto value : {detection.confidence, detection.box.x, detection.box.y,
                                detection.box.width, detection.box.height}) {
            requireFinite(value);
        }
        json << (first ? "\n" : ",\n")
             << "    {\"label\": " << quoted(detection.label)
             << ", \"classId\": " << detection.classId
             << ", \"confidence\": " << detection.confidence
             << ", \"box_xywh\": [" << detection.box.x << ", " << detection.box.y
             << ", " << detection.box.width << ", " << detection.box.height << "]}";
        first = false;
    }
    json << (first ? "" : "\n  ") << "]"
         << ",\n  \"text\": " << quoted(prediction.text)
         << ",\n  \"textConfidence\": " << prediction.textConfidence
         << ",\n  \"timing\": {"
         << "\n    \"modelLoadMs\": " << timing.loadMs
         << ",\n    \"warmupCount\": 1"
         << ",\n    \"warmupMs\": " << timing.warmupMs
         << ",\n    \"repeat\": " << timing.repeat
         << ",\n    \"meanPreprocessMs\": " << timing.preprocessMs
         << ",\n    \"meanInferenceMs\": " << timing.inferenceMs
         << ",\n    \"meanPostprocessMs\": " << timing.postprocessMs
         << ",\n    \"meanPredictionMs\": " << timing.predictionMs << "\n  }"
         << ",\n  \"annotatedImage\": " << quoted(utf8(annotatedPath)) << "\n}\n";
    std::ofstream stream(path, std::ios::binary | std::ios::trunc);
    if (!stream) { throw std::runtime_error("Cannot create JSON output: " + utf8(path)); }
    stream << json.str();
    stream.close();
    if (!stream) { throw std::runtime_error("Cannot write JSON output: " + utf8(path)); }
}

bool isSegmentationManifest(const fs::path& path) {
    std::ifstream stream(path, std::ios::binary);
    if (!stream) { throw std::runtime_error("Cannot open model manifest: " + utf8(path)); }
    const std::string contents{std::istreambuf_iterator<char>(stream), std::istreambuf_iterator<char>()};
    if (stream.bad()) { throw std::runtime_error("Cannot read model manifest: " + utf8(path)); }
    const cv::FileStorage file(contents, cv::FileStorage::READ | cv::FileStorage::MEMORY | cv::FileStorage::FORMAT_JSON);
    return static_cast<std::string>(file["kind"]) == "segmentation";
}

int runSegmentation(const Arguments& arguments, const fs::path& manifest, const fs::path& imagePath,
                    const cv::Mat& image) {
    if (arguments.detectionOptionsSupplied) {
        throw std::invalid_argument("Detection thresholds and max-detections do not apply to segmentation masks.");
    }
    const auto loadStart = Clock::now();
    ourroad::Engine model;
    const auto info = model.load(manifest);
    if (!arguments.modelId.empty() && info.id != arguments.modelId) {
        throw std::runtime_error("Manifest model ID does not match --model: " + info.id);
    }
    Timing timing;
    timing.loadMs = elapsed(loadStart, Clock::now());
    timing.repeat = arguments.repeat;
    const auto warmupStart = Clock::now();
    model.predict(image);
    timing.warmupMs = elapsed(warmupStart, Clock::now());
    ourroad::SegmentationPrediction prediction;
    for (int index = 0; index < arguments.repeat; ++index) {
        const auto started = Clock::now();
        prediction = std::get<ourroad::SegmentationPrediction>(model.predict(image).value);
        timing.predictionMs += elapsed(started, Clock::now());
        timing.preprocessMs += prediction.preprocessMs;
        timing.inferenceMs += prediction.inferenceMs;
        timing.postprocessMs += prediction.postprocessMs;
    }
    timing.predictionMs /= arguments.repeat;
    timing.preprocessMs /= arguments.repeat;
    timing.inferenceMs /= arguments.repeat;
    timing.postprocessMs /= arguments.repeat;
    prediction.preprocessMs = timing.preprocessMs;
    prediction.inferenceMs = timing.inferenceMs;
    prediction.postprocessMs = timing.postprocessMs;
    const fs::path output = fs::absolute(arguments.outputDirectory);
    ourroad::saveSegmentationPrediction(prediction, image, output);
    std::ostringstream benchmark;
    benchmark.imbue(std::locale::classic());
    benchmark << std::setprecision(std::numeric_limits<double>::max_digits10)
              << "{\n  \"modelId\": " << quoted(info.id)
              << ",\n  \"manifest\": " << quoted(utf8(manifest))
              << ",\n  \"image\": " << quoted(utf8(imagePath))
              << ",\n  \"modelLoadMs\": " << timing.loadMs
              << ",\n  \"warmupCount\": 1,\n  \"warmupMs\": " << timing.warmupMs
              << ",\n  \"repeat\": " << arguments.repeat
              << ",\n  \"meanPredictionMs\": " << timing.predictionMs
              << ",\n  \"meanPreprocessMs\": " << timing.preprocessMs
              << ",\n  \"meanInferenceMs\": " << timing.inferenceMs
              << ",\n  \"meanPostprocessMs\": " << timing.postprocessMs
              << ",\n  \"opencvThreads\": " << cv::getNumThreads()
              << ",\n  \"opencvVersion\": " << quoted(cv::getVersionString())
              << ",\n  \"timingScope\": \"PC CPU; image decoding, model loading and output encoding excluded from prediction time\"\n}\n";
    const fs::path benchmarkPath = output / "benchmark.json";
    std::ofstream stream(benchmarkPath, std::ios::binary | std::ios::trunc);
    if (!stream) { throw std::runtime_error("Cannot create benchmark JSON: " + utf8(benchmarkPath)); }
    stream << benchmark.str();
    stream.close();
    if (!stream) { throw std::runtime_error("Cannot write benchmark JSON: " + utf8(benchmarkPath)); }
    std::cout << std::fixed << std::setprecision(3)
              << "Model: " << info.id << '\n'
              << "Input: " << info.inputSize.width << 'x' << info.inputSize.height
              << "; source: " << image.cols << 'x' << image.rows << "; tiles: " << prediction.tileCount << '\n'
              << "Inference: " << timing.inferenceMs << " ms mean (" << arguments.repeat << " runs)\n"
              << "Prediction: " << timing.predictionMs << " ms mean; load: " << timing.loadMs
              << " ms; warmup: " << timing.warmupMs << " ms\n";
    for (const auto& area : prediction.areas) {
        std::cout << "  " << area.label << ": " << area.pixelCount << " pixels (" << 100 * area.pixelRatio << "%)\n";
    }
    std::cout << "JSON: " << utf8(output / "result.json") << '\n'
              << "Overlay: " << utf8(output / "overlay.png") << '\n'
              << "Benchmark: " << utf8(benchmarkPath) << '\n';
    return 0;
}

int run(const std::vector<std::string>& argv) {
    try {
        std::cout.imbue(std::locale::classic());
        const auto arguments = parse(argv);
        if (arguments.help || argv.empty()) { help(); return 0; }
        if (arguments.list) {
            if (arguments.catalog.empty()) { listModels(arguments.modelsRoot); }
            else { listCatalog(arguments.catalog); }
            return 0;
        }
        if (arguments.threads > 0) { cv::setNumThreads(arguments.threads); }
        const fs::path manifest = manifestFor(arguments);
        if (!fs::is_regular_file(manifest)) {
            throw std::runtime_error("Model manifest does not exist: " + utf8(manifest));
        }
        if (arguments.image.empty()) { throw std::invalid_argument("--image PATH is required for inference."); }
        const fs::path imagePath = fs::absolute(arguments.image);
        const cv::Mat image = readImage(imagePath);
        if (isSegmentationManifest(manifest)) { return runSegmentation(arguments, manifest, imagePath, image); }
        const auto loadStart = Clock::now();
        ourroad::Engine model;
        const auto info = model.load(manifest);
        const auto config = ourroad::ModelConfig::load(manifest);
        if (!arguments.modelId.empty() && info.id != arguments.modelId) {
            throw std::runtime_error("Manifest model ID does not match --model: " + info.id);
        }
        Timing timing;
        timing.loadMs = elapsed(loadStart, Clock::now());
        timing.repeat = arguments.repeat;
        const auto warmupStart = Clock::now();
        model.predict(image, arguments.inference);
        timing.warmupMs = elapsed(warmupStart, Clock::now());
        ourroad::Prediction prediction;
        for (int index = 0; index < arguments.repeat; ++index) {
            const auto predictionStart = Clock::now();
            prediction = std::get<ourroad::Prediction>(model.predict(image, arguments.inference).value);
            timing.predictionMs += elapsed(predictionStart, Clock::now());
            timing.preprocessMs += prediction.preprocessMs;
            timing.inferenceMs += prediction.inferenceMs;
            timing.postprocessMs += prediction.postprocessMs;
        }
        timing.preprocessMs /= arguments.repeat;
        timing.inferenceMs /= arguments.repeat;
        timing.postprocessMs /= arguments.repeat;
        timing.predictionMs /= arguments.repeat;

        const fs::path output = fs::absolute(arguments.outputDirectory);
        fs::create_directories(output);
        const fs::path annotated = output / "annotated.png";
        const fs::path result = output / "result.json";
        writeImage(annotated, annotate(image, prediction));
        writeResult(result, manifest, imagePath, annotated, config, image.size(), prediction, timing, arguments.inference);
        std::cout << std::fixed << std::setprecision(3)
                  << "Model: " << info.id << '\n'
                  << "Load: " << timing.loadMs << " ms\n"
                  << "Inference: " << timing.inferenceMs << " ms mean (" << arguments.repeat << " runs)\n"
                  << "Preprocess: " << timing.preprocessMs << " ms; postprocess: " << timing.postprocessMs << " ms\n"
                  << "Prediction: " << timing.predictionMs << " ms mean; warmup: " << timing.warmupMs << " ms\n"
                  << "Detections: " << prediction.detections.size() << '\n';
        if (config.kind == ourroad::ModelKind::CtcRecognition) {
            std::cout << "Text: " << prediction.text << " (confidence " << prediction.textConfidence << ")\n";
        }
        std::cout << "JSON: " << utf8(result) << '\n'
                  << "Image: " << utf8(annotated) << '\n';
        return 0;
    } catch (const std::exception& error) {
        std::cerr << "PC test failed: " << error.what() << '\n';
        return 1;
    }
}
} // namespace

#ifdef _WIN32
int wmain(int argc, wchar_t** argv) {
    SetConsoleOutputCP(CP_UTF8);
    try {
        std::vector<std::string> arguments;
        for (int index = 1; index < argc; ++index) {
            const int length = static_cast<int>(std::char_traits<wchar_t>::length(argv[index]));
            if (length == 0) { arguments.emplace_back(); continue; }
            const int bytes = WideCharToMultiByte(CP_UTF8, WC_ERR_INVALID_CHARS,
                argv[index], length, nullptr, 0, nullptr, nullptr);
            if (bytes == 0) { throw std::runtime_error("Command-line argument contains invalid UTF-16."); }
            std::string value(static_cast<std::size_t>(bytes), '\0');
            if (WideCharToMultiByte(CP_UTF8, WC_ERR_INVALID_CHARS,
                argv[index], length, value.data(), bytes, nullptr, nullptr) != bytes) {
                throw std::runtime_error("Cannot convert command-line argument to UTF-8.");
            }
            arguments.push_back(std::move(value));
        }
        return run(arguments);
    } catch (const std::exception& error) {
        std::cerr << "PC test failed: " << error.what() << '\n';
        return 1;
    }
}
#else
int main(int argc, char** argv) {
    return run(std::vector<std::string>(argv + 1, argv + argc));
}
#endif
