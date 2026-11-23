#include <ourroad/SegmentationModel.hpp>

#include "ParallelImageRows.hpp"

#include <algorithm>
#include <atomic>
#include <chrono>
#include <cmath>
#include <fstream>
#include <iomanip>
#include <iterator>
#include <limits>
#include <locale>
#include <set>
#include <sstream>
#include <stdexcept>

#include <opencv2/imgcodecs.hpp>
#include <opencv2/imgproc.hpp>

namespace ourroad {
namespace {
namespace fs = std::filesystem;
using Clock = std::chrono::steady_clock;

std::string utf8(const fs::path& path) {
    const auto bytes = path.u8string();
    return {reinterpret_cast<const char*>(bytes.data()), bytes.size()};
}

std::string readText(const fs::path& path) {
    std::ifstream stream(path, std::ios::binary);
    if (!stream) { throw std::runtime_error("Cannot open segmentation manifest: " + utf8(path)); }
    std::string value{std::istreambuf_iterator<char>(stream), std::istreambuf_iterator<char>()};
    if (stream.bad()) { throw std::runtime_error("Cannot read segmentation manifest: " + utf8(path)); }
    return value;
}

int integer(const cv::FileNode& node, const char* name) {
    if (!node.isInt()) { throw std::runtime_error(std::string(name) + " must be an integer."); }
    return static_cast<int>(node);
}

float number(const cv::FileNode& node, const char* name) {
    if (!node.isInt() && !node.isReal()) {
        throw std::runtime_error(std::string(name) + " must be numeric.");
    }
    const double value = static_cast<double>(node);
    if (!std::isfinite(value) || std::abs(value) > std::numeric_limits<float>::max()) {
        throw std::runtime_error(std::string(name) + " must be a finite float32 value.");
    }
    return static_cast<float>(value);
}

std::string stringValue(const cv::FileNode& node, const char* name) {
    if (!node.isString()) { throw std::runtime_error(std::string(name) + " must be a string."); }
    return static_cast<std::string>(node);
}

std::vector<std::string> stringArray(const cv::FileNode& node, const char* name) {
    if (!node.isSeq()) { throw std::runtime_error(std::string(name) + " must be an array."); }
    std::vector<std::string> values;
    for (const auto& item : node) { values.push_back(stringValue(item, name)); }
    return values;
}

std::array<float, 3> channels(const cv::FileNode& node, const char* name) {
    if (!node.isSeq() || node.size() != 3) {
        throw std::runtime_error(std::string(name) + " must contain three RGB values.");
    }
    return {number(node[0], name), number(node[1], name), number(node[2], name)};
}

void validateConfig(const SegmentationConfig& config) {
    const auto classes = config.labels.size();
    if (config.id.empty() || config.inputName.empty() || config.outputNames.size() != 1 ||
        config.outputNames[0].empty() || config.inputChannels != 3 || config.inputColor != "RGB" ||
        config.inputSize.width <= 0 || config.inputSize.height <= 0 ||
        config.inputSize.width != config.inputSize.height || config.inputSize.width > 8192 ||
        classes == 0 || classes > 256 || config.koreanNames.size() != classes ||
        config.outputLabelValues.size() != classes || config.paletteRgb.size() != classes ||
        config.inferenceTileSize < 0 || config.inferenceTileSize > 8192) {
        throw std::invalid_argument("Invalid segmentation input geometry, class schema or model names.");
    }
    std::set<int> codes;
    for (std::size_t index = 0; index < classes; ++index) {
        if (config.labels[index].empty() || config.koreanNames[index].empty() ||
            config.outputLabelValues[index] < 0 || config.outputLabelValues[index] > 255 ||
            !codes.insert(config.outputLabelValues[index]).second) {
            throw std::invalid_argument("Segmentation labels and unique byte-valued label codes are required.");
        }
    }
    for (int channel = 0; channel < 3; ++channel) {
        const float low = config.normalization.low[channel];
        const float high = config.normalization.high[channel];
        if (!std::isfinite(low) || !std::isfinite(high) || !(high > low) || !std::isfinite(high - low)) {
            throw std::invalid_argument("Normalization high must be finite and greater than low for every RGB channel.");
        }
    }
    if (!std::isfinite(config.normalization.offset) || !std::isfinite(config.normalization.divisor) ||
        config.normalization.divisor <= 0) {
        throw std::invalid_argument("Normalization offset/divisor must be finite and divisor must be positive.");
    }
}

void validateImage(const cv::Mat& image) {
    if (image.empty() || image.dims != 2 || image.channels() != 3 ||
        (image.depth() != CV_8U && image.depth() != CV_16U && image.depth() != CV_32F)) {
        throw std::invalid_argument("Segmentation input must be a non-empty uint8/uint16/float32 BGR image.");
    }
    if (image.depth() == CV_32F) {
        for (int row = 0; row < image.rows; ++row) {
            const float* pixels = image.ptr<float>(row);
            for (std::size_t index = 0; index < static_cast<std::size_t>(image.cols) * 3; ++index) {
                if (!std::isfinite(pixels[index])) { throw std::invalid_argument("Input image contains NaN or infinity."); }
            }
        }
    }
}

void validateMask(const cv::Mat& mask) {
    if (mask.empty() || mask.dims != 2 || mask.type() != CV_8UC1) {
        throw std::invalid_argument("Segmentation class mask must be a non-empty CV_8UC1 image.");
    }
}

void validateRegion(cv::Size size, const cv::Rect& region, int nativeTileSize) {
    if (size.width <= 0 || size.height <= 0 || region.x < 0 || region.y < 0 ||
        region.width <= 0 || region.height <= 0 || region.width > size.width ||
        region.height > size.height || region.x > size.width - region.width ||
        region.y > size.height - region.height || nativeTileSize < 0 || nativeTileSize > 8192 ||
        (nativeTileSize > 0 && (region.width > nativeTileSize || region.height > nativeTileSize))) {
        throw std::invalid_argument("Segmentation tile lies outside the image or native tile geometry.");
    }
}

std::uint64_t pixelTotal(cv::Size size) {
    if (size.width <= 0 || size.height <= 0) { throw std::invalid_argument("Image dimensions must be positive."); }
    return static_cast<std::uint64_t>(size.width) * static_cast<std::uint64_t>(size.height);
}

double elapsed(Clock::time_point start, Clock::time_point end) {
    return std::chrono::duration<double, std::milli>(end - start).count();
}

void writePng(const fs::path& path, const cv::Mat& image) {
    std::vector<unsigned char> bytes;
    if (!cv::imencode(".png", image, bytes)) { throw std::runtime_error("Cannot encode segmentation PNG."); }
    std::ofstream stream(path, std::ios::binary | std::ios::trunc);
    if (!stream) { throw std::runtime_error("Cannot create segmentation PNG: " + utf8(path)); }
    stream.write(reinterpret_cast<const char*>(bytes.data()), static_cast<std::streamsize>(bytes.size()));
    stream.close();
    if (!stream) { throw std::runtime_error("Cannot write segmentation PNG: " + utf8(path)); }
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
            result += hex[byte & 15];
        } else { result += static_cast<char>(byte); }
    }
    result += '"';
    return result;
}

void requireFinite(double value) {
    if (!std::isfinite(value)) { throw std::invalid_argument("Segmentation result contains a non-finite value."); }
}

cv::Mat displayImage(const cv::Mat& source, std::string& scaling) {
    if (source.depth() == CV_8U) { scaling = "uint8_unchanged"; return source; }
    double low = 0, high = 0;
    cv::minMaxLoc(source.reshape(1), &low, &high);
    cv::Mat preview;
    if (low >= 0 && high <= 255) {
        scaling = "raw_0_255_to_uint8";
        source.convertTo(preview, CV_8U);
    } else if (high > low) {
        scaling = "display_only_global_minmax_to_uint8";
        source.convertTo(preview, CV_8U, 255.0 / (high - low), -255.0 * low / (high - low));
    } else {
        scaling = "display_only_constant_to_black";
        preview = cv::Mat(source.size(), CV_8UC3, cv::Scalar(0, 0, 0));
    }
    return preview;
}
} // namespace

SegmentationConfig SegmentationConfig::load(const fs::path& manifestPath) {
    const cv::FileStorage file(readText(manifestPath), cv::FileStorage::READ |
        cv::FileStorage::MEMORY | cv::FileStorage::FORMAT_JSON);
    if (!file.isOpened() || integer(file["version"], "version") != 1 ||
        stringValue(file["kind"], "kind") != "segmentation") {
        throw std::runtime_error("Expected segmentation manifest version 1.");
    }
    SegmentationConfig config;
    config.id = stringValue(file["id"], "id");
    const auto model = stringValue(file["model"], "model");
    if (model.empty()) { throw std::runtime_error("The segmentation model filename is empty."); }
    config.modelPath = manifestPath.parent_path() / fs::path(std::u8string(model.begin(), model.end()));
    config.inputName = stringValue(file["input_name"], "input_name");
    config.outputNames = stringArray(file["output_names"], "output_names");
    const auto input = file["input_size"];
    if (!input.isSeq() || input.size() != 2) { throw std::runtime_error("input_size must be [width,height]."); }
    config.inputSize = {integer(input[0], "input_size"), integer(input[1], "input_size")};
    config.inputChannels = integer(file["input_channels"], "input_channels");
    config.inputColor = stringValue(file["input_color"], "input_color");
    const auto normalization = file["normalization"];
    config.normalization.low = channels(normalization["low"], "normalization.low");
    config.normalization.high = channels(normalization["high"], "normalization.high");
    config.normalization.offset = number(normalization["offset"], "normalization.offset");
    config.normalization.divisor = number(normalization["divisor"], "normalization.divisor");
    config.labels = stringArray(file["labels"], "labels");
    config.koreanNames = stringArray(file["class_korean_names"], "class_korean_names");
    const auto codes = file["output_label_values"];
    if (!codes.isSeq()) { throw std::runtime_error("output_label_values must be an array."); }
    for (const auto& code : codes) { config.outputLabelValues.push_back(integer(code, "output_label_values")); }
    const auto palette = file["palette_rgb"];
    if (!palette.isSeq()) { throw std::runtime_error("palette_rgb must be an array."); }
    for (const auto& color : palette) {
        if (!color.isSeq() || color.size() != 3) { throw std::runtime_error("Each palette_rgb entry must have three values."); }
        cv::Vec3b rgb;
        for (int channel = 0; channel < 3; ++channel) {
            const int value = integer(color[channel], "palette_rgb");
            if (value < 0 || value > 255) { throw std::runtime_error("Palette colors must be byte-valued RGB."); }
            rgb[channel] = static_cast<unsigned char>(value);
        }
        config.paletteRgb.push_back(rgb);
    }
    config.inferenceTileSize = integer(file["inference_tile_size"], "inference_tile_size");
    validateConfig(config);
    return config;
}

cv::Mat prepareSegmentationImage(const SegmentationConfig& config, const cv::Mat& bgrImage) {
    validateConfig(config);
    validateImage(bgrImage);
    cv::Mat bgrFloat, rgb;
    bgrImage.convertTo(bgrFloat, CV_32F);
    cv::cvtColor(bgrFloat, rgb, cv::COLOR_BGR2RGB);
    const int dimensions[] = {1, 3, config.inputSize.height, config.inputSize.width};
    cv::Mat blob(4, dimensions, CV_32F);
    const auto plane = static_cast<std::size_t>(config.inputSize.height) * config.inputSize.width;
    float* const input = blob.ptr<float>();
    std::atomic<bool> invalidNormalization{false};
    // F.interpolate(mode="area") is adaptive average pooling, including overlapping
    // bins for non-integer ratios. INTER_AREA does not have the same general rule.
    detail::forImageRows(config.inputSize.height, [&](const cv::Range& rows) {
        for (int y = rows.start; y < rows.end; ++y) {
            const int top = static_cast<int>(static_cast<std::int64_t>(y) * rgb.rows / config.inputSize.height);
            const int bottom = static_cast<int>((static_cast<std::int64_t>(y + 1) * rgb.rows + config.inputSize.height - 1) / config.inputSize.height);
            for (int x = 0; x < config.inputSize.width; ++x) {
                const int left = static_cast<int>(static_cast<std::int64_t>(x) * rgb.cols / config.inputSize.width);
                const int right = static_cast<int>((static_cast<std::int64_t>(x + 1) * rgb.cols + config.inputSize.width - 1) / config.inputSize.width);
                std::array<double, 3> sum{};
                for (int row = top; row < bottom; ++row) {
                    const cv::Vec3f* pixels = rgb.ptr<cv::Vec3f>(row);
                    for (int col = left; col < right; ++col) {
                        for (int channel = 0; channel < 3; ++channel) { sum[channel] += pixels[col][channel]; }
                    }
                }
                const double count = static_cast<double>(bottom - top) * (right - left);
                for (int channel = 0; channel < 3; ++channel) {
                    const float value = static_cast<float>(sum[channel] / count);
                    const double fraction = (static_cast<double>(value) - config.normalization.low[channel]) /
                        (config.normalization.high[channel] - config.normalization.low[channel]);
                    const double normalized = (std::clamp(fraction, 0.0, 1.0) - config.normalization.offset) /
                        config.normalization.divisor;
                    const float output = static_cast<float>(normalized);
                    if (!std::isfinite(output)) {
                        invalidNormalization.store(true, std::memory_order_relaxed);
                        return;
                    }
                    input[channel * plane + static_cast<std::size_t>(y) * config.inputSize.width + x] = output;
                }
            }
        }
    });
    if (invalidNormalization.load(std::memory_order_relaxed)) {
        throw std::runtime_error("Normalization produced a non-finite input.");
    }
    return blob;
}

cv::Mat decodeSegmentationLogits(const SegmentationConfig& config, const cv::Mat& logits) {
    validateConfig(config);
    if (logits.empty() || logits.type() != CV_32F || logits.dims != 4 || !logits.isContinuous() ||
        logits.size[0] != 1 || logits.size[1] != static_cast<int>(config.labels.size()) ||
        logits.size[2] != config.inputSize.height || logits.size[3] != config.inputSize.width) {
        throw std::runtime_error("Expected float32 segmentation logits [1,classes,inputHeight,inputWidth].");
    }
    const auto plane = static_cast<std::size_t>(config.inputSize.height) * config.inputSize.width;
    cv::Mat mask(config.inputSize, CV_8UC1);
    const float* values = logits.ptr<float>();
    unsigned char* const classes = mask.ptr<unsigned char>();
    std::atomic<bool> invalidLogits{false};
    detail::forImageRows(config.inputSize.height, [&](const cv::Range& rows) {
        const auto begin = static_cast<std::size_t>(rows.start) * config.inputSize.width;
        const auto end = static_cast<std::size_t>(rows.end) * config.inputSize.width;
        for (std::size_t pixel = begin; pixel < end; ++pixel) {
            int best = 0;
            float maximum = -std::numeric_limits<float>::infinity();
            for (std::size_t channel = 0; channel < config.labels.size(); ++channel) {
                const float value = values[channel * plane + pixel];
                if (!std::isfinite(value)) {
                    invalidLogits.store(true, std::memory_order_relaxed);
                    return;
                }
                if (value > maximum) { maximum = value; best = static_cast<int>(channel); }
            }
            classes[pixel] = static_cast<unsigned char>(best);
        }
    });
    if (invalidLogits.load(std::memory_order_relaxed)) {
        throw std::runtime_error("Segmentation logits contain NaN or infinity.");
    }
    return mask;
}

std::vector<cv::Rect> segmentationRegions(cv::Size size, int nativeTileSize) {
    pixelTotal(size);
    if (nativeTileSize < 0 || nativeTileSize > 8192) { throw std::invalid_argument("Native tile size must be in [0,8192]."); }
    if (nativeTileSize == 0) { return {{0, 0, size.width, size.height}}; }
    std::vector<cv::Rect> regions;
    for (std::int64_t y = 0; y < size.height; y += nativeTileSize) {
        for (std::int64_t x = 0; x < size.width; x += nativeTileSize) {
            regions.emplace_back(static_cast<int>(x), static_cast<int>(y),
                std::min(nativeTileSize, size.width - static_cast<int>(x)),
                std::min(nativeTileSize, size.height - static_cast<int>(y)));
        }
    }
    return regions;
}

cv::Mat prepareSegmentationTile(const cv::Mat& image, const cv::Rect& region, int nativeTileSize) {
    validateImage(image);
    validateRegion(image.size(), region, nativeTileSize);
    const cv::Mat crop = image(region);
    if (nativeTileSize == 0 || (crop.cols == nativeTileSize && crop.rows == nativeTileSize)) { return crop; }
    cv::Mat padded;
    cv::copyMakeBorder(crop, padded, 0, nativeTileSize - crop.rows, 0,
                      nativeTileSize - crop.cols, cv::BORDER_REPLICATE | cv::BORDER_ISOLATED);
    return padded;
}

void mergeSegmentationTile(cv::Mat& originalClassMask, const cv::Rect& region,
                           const cv::Mat& networkClassMask, int nativeTileSize) {
    validateMask(originalClassMask);
    validateMask(networkClassMask);
    validateRegion(originalClassMask.size(), region, nativeTileSize);
    cv::Mat restored;
    const cv::Size restoredSize = nativeTileSize == 0 ? region.size() : cv::Size(nativeTileSize, nativeTileSize);
    // Match the existing Pillow nearest-neighbor mask restore after argmax.
    cv::resize(networkClassMask, restored, restoredSize, 0, 0, cv::INTER_NEAREST_EXACT);
    restored(cv::Rect(0, 0, region.width, region.height)).copyTo(originalClassMask(region));
}

SegmentationPrediction makeSegmentationPrediction(const SegmentationConfig& config, const cv::Mat& classMask) {
    validateConfig(config);
    validateMask(classMask);
    SegmentationPrediction result;
    result.modelId = config.id;
    result.inputSize = config.inputSize;
    result.classMask = classMask.clone();
    result.labelMask.create(classMask.size(), CV_8UC1);
    result.colorMask.create(classMask.size(), CV_8UC3);
    result.areas.reserve(config.labels.size());
    for (std::size_t index = 0; index < config.labels.size(); ++index) {
        result.areas.push_back({static_cast<int>(index), config.outputLabelValues[index],
            config.labels[index], config.koreanNames[index], 0, 0});
    }
    for (int y = 0; y < classMask.rows; ++y) {
        const auto* input = classMask.ptr<unsigned char>(y);
        auto* codes = result.labelMask.ptr<unsigned char>(y);
        auto* colors = result.colorMask.ptr<cv::Vec3b>(y);
        for (int x = 0; x < classMask.cols; ++x) {
            const auto index = static_cast<std::size_t>(input[x]);
            if (index >= config.labels.size()) { throw std::invalid_argument("Class mask contains an unknown class index."); }
            ++result.areas[index].pixelCount;
            codes[x] = static_cast<unsigned char>(config.outputLabelValues[index]);
            const auto& rgb = config.paletteRgb[index];
            colors[x] = {rgb[2], rgb[1], rgb[0]};
        }
    }
    const auto total = pixelTotal(classMask.size());
    for (auto& area : result.areas) { area.pixelRatio = static_cast<double>(area.pixelCount) / static_cast<double>(total); }
    return result;
}

SegmentationModel::SegmentationModel(const fs::path& manifestPath)
    : config_(SegmentationConfig::load(manifestPath)), model_(config_.modelPath) {}

SegmentationModel::SegmentationModel(const fs::path& manifestPath, std::span<const unsigned char> modelBytes)
    : config_(SegmentationConfig::load(manifestPath)), model_(modelBytes) {}

SegmentationPrediction SegmentationModel::predict(const cv::Mat& image) {
    validateImage(image);
    const auto regions = segmentationRegions(image.size(), config_.inferenceTileSize);
    cv::Mat originalMask(image.size(), CV_8UC1, cv::Scalar(0));
    double preprocessMs = 0, inferenceMs = 0, postprocessMs = 0;
    for (const auto& region : regions) {
        const auto start = Clock::now();
        const cv::Mat tile = prepareSegmentationTile(image, region, config_.inferenceTileSize);
        const cv::Mat input = prepareSegmentationImage(config_, tile);
        const auto prepared = Clock::now();
        const auto outputs = model_.inferAll(input, config_.inputName, config_.outputNames);
        const auto inferred = Clock::now();
        if (outputs.size() != 1) { throw std::runtime_error("The segmentation model must have one logits output."); }
        const cv::Mat networkMask = decodeSegmentationLogits(config_, outputs[0]);
        mergeSegmentationTile(originalMask, region, networkMask, config_.inferenceTileSize);
        const auto decoded = Clock::now();
        preprocessMs += elapsed(start, prepared);
        inferenceMs += elapsed(prepared, inferred);
        postprocessMs += elapsed(inferred, decoded);
    }
    const auto summarizeStart = Clock::now();
    auto result = makeSegmentationPrediction(config_, originalMask);
    result.tileCount = regions.size();
    result.preprocessMs = preprocessMs;
    result.inferenceMs = inferenceMs;
    result.postprocessMs = postprocessMs + elapsed(summarizeStart, Clock::now());
    return result;
}

std::string saveSegmentationPrediction(const SegmentationPrediction& prediction, const cv::Mat& source,
                                       const fs::path& outputDirectory) {
    validateImage(source);
    validateMask(prediction.classMask);
    validateMask(prediction.labelMask);
    if (prediction.classMask.size() != source.size() || prediction.labelMask.size() != source.size() ||
        prediction.colorMask.size() != source.size() || prediction.colorMask.type() != CV_8UC3 ||
        prediction.modelId.empty() || prediction.areas.empty() || prediction.areas.size() > 256 ||
        prediction.inputSize.width <= 0 || prediction.inputSize.height <= 0 || prediction.tileCount == 0) {
        throw std::invalid_argument("Segmentation result geometry or metadata is invalid.");
    }
    for (const double value : {prediction.preprocessMs, prediction.inferenceMs, prediction.postprocessMs}) {
        requireFinite(value);
        if (value < 0) { throw std::invalid_argument("Segmentation timings must not be negative."); }
    }
    const auto total = pixelTotal(source.size());
    std::vector<std::uint64_t> observed(prediction.areas.size());
    for (int y = 0; y < source.rows; ++y) {
        const auto* indices = prediction.classMask.ptr<unsigned char>(y);
        const auto* codes = prediction.labelMask.ptr<unsigned char>(y);
        for (int x = 0; x < source.cols; ++x) {
            const auto index = static_cast<std::size_t>(indices[x]);
            if (index >= observed.size() || codes[x] != prediction.areas[index].labelCode) {
                throw std::invalid_argument("Saved class/label masks do not match their class schema.");
            }
            ++observed[index];
        }
    }
    std::uint64_t counted = 0;
    for (std::size_t index = 0; index < prediction.areas.size(); ++index) {
        const auto& area = prediction.areas[index];
        requireFinite(area.pixelRatio);
        if (area.classIndex != static_cast<int>(index) || area.label.empty() || area.koreanName.empty() ||
            area.labelCode < 0 || area.labelCode > 255 || area.pixelCount != observed[index] ||
            area.pixelCount > total - counted || area.pixelRatio < 0 || area.pixelRatio > 1 ||
            std::abs(area.pixelRatio - static_cast<double>(area.pixelCount) / static_cast<double>(total)) > 1e-12) {
            throw std::invalid_argument("Segmentation class statistics do not match the original-size class mask.");
        }
        counted += area.pixelCount;
    }
    if (counted != total) { throw std::invalid_argument("Segmentation pixel counts do not cover the full image."); }

    const fs::path directory = fs::absolute(outputDirectory);
    fs::create_directories(directory);
    const auto classPath = directory / "class_mask.png";
    const auto labelPath = directory / "label_mask.png";
    const auto colorPath = directory / "color_mask.png";
    const auto overlayPath = directory / "overlay.png";
    const auto resultPath = directory / "result.json";
    std::string displayScaling;
    const cv::Mat preview = displayImage(source, displayScaling);
    cv::Mat overlay;
    cv::addWeighted(preview, 0.55, prediction.colorMask, 0.45, 0, overlay);
    writePng(classPath, prediction.classMask);
    writePng(labelPath, prediction.labelMask);
    writePng(colorPath, prediction.colorMask);
    writePng(overlayPath, overlay);

    std::ostringstream json;
    json.imbue(std::locale::classic());
    json << std::setprecision(std::numeric_limits<double>::max_digits10)
         << "{\n  \"modelId\": " << quoted(prediction.modelId)
         << ",\n  \"width\": " << source.cols
         << ",\n  \"height\": " << source.rows
         << ",\n  \"size\": [" << source.cols << ", " << source.rows << ']'
         << ",\n  \"inputSize\": [" << prediction.inputSize.width << ", " << prediction.inputSize.height << ']'
         << ",\n  \"tileCount\": " << prediction.tileCount
         << ",\n  \"totalPixels\": " << total
         << ",\n  \"areaUnits\": \"image_pixels\""
         << ",\n  \"paths\": {\"classMask\": " << quoted(utf8(classPath))
         << ", \"labelMask\": " << quoted(utf8(labelPath))
         << ", \"colorMask\": " << quoted(utf8(colorPath))
         << ", \"overlay\": " << quoted(utf8(overlayPath))
         << ", \"result\": " << quoted(utf8(resultPath)) << '}'
         << ",\n  \"overlaySourceScaling\": " << quoted(displayScaling)
         << ",\n  \"classStats\": [";
    for (std::size_t index = 0; index < prediction.areas.size(); ++index) {
        const auto& area = prediction.areas[index];
        json << (index == 0 ? "\n" : ",\n")
             << "    {\"classIndex\": " << area.classIndex << ", \"labelCode\": " << area.labelCode
             << ", \"label\": " << quoted(area.label) << ", \"koreanName\": " << quoted(area.koreanName)
             << ", \"pixelCount\": " << area.pixelCount << ", \"pixelRatio\": " << area.pixelRatio << '}';
    }
    json << "\n  ],\n  \"timing\": {\"preprocessMs\": " << prediction.preprocessMs
         << ", \"inferenceMs\": " << prediction.inferenceMs
         << ", \"postprocessMs\": " << prediction.postprocessMs << "}\n}\n";
    const auto text = json.str();
    std::ofstream stream(resultPath, std::ios::binary | std::ios::trunc);
    if (!stream) { throw std::runtime_error("Cannot create segmentation JSON: " + utf8(resultPath)); }
    stream << text;
    stream.close();
    if (!stream) { throw std::runtime_error("Cannot write segmentation JSON: " + utf8(resultPath)); }
    return text;
}

} // namespace ourroad
