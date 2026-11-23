#include <ourroad/AndroidOnnxAccelerator.hpp>

#include <android/NeuralNetworks.h>
#include <android/api-level.h>
#include <dlfcn.h>

#include <nnapi_provider_factory.h>
#define ORT_API_MANUAL_INIT
#include <onnxruntime_cxx_api.h>

#include <opencv2/core/utility.hpp>

#include <algorithm>
#include <atomic>
#include <cstdint>
#include <cstdlib>
#include <cstring>
#include <limits>
#include <stdexcept>
#include <utility>

namespace ourroad {
namespace {

constexpr char nnapiProvider[] = "NnapiExecutionProvider";
constexpr char webGpuProvider[] = "WebGpuExecutionProvider";
std::atomic_bool webGpuEligible{false};

struct CloseLibrary {
    void operator()(void* library) const noexcept { dlclose(library); }
};

using Library = std::unique_ptr<void, CloseLibrary>;
using AppendNnapi = decltype(&OrtSessionOptionsAppendExecutionProvider_Nnapi);
using GetNnapiDeviceCount = int (*)(uint32_t*);
using GetNnapiDevice = int (*)(uint32_t, ANeuralNetworksDevice**);
using GetNnapiDeviceType = int (*)(const ANeuralNetworksDevice*, int32_t*);

bool hasNnapiHardware() noexcept {
    const Library library(dlopen("libneuralnetworks.so", RTLD_NOW | RTLD_LOCAL));
    if (!library) {
        return false;
    }

    const auto getCount = reinterpret_cast<GetNnapiDeviceCount>(
        dlsym(library.get(), "ANeuralNetworks_getDeviceCount"));
    const auto getDevice = reinterpret_cast<GetNnapiDevice>(
        dlsym(library.get(), "ANeuralNetworks_getDevice"));
    const auto getType = reinterpret_cast<GetNnapiDeviceType>(
        dlsym(library.get(), "ANeuralNetworksDevice_getType"));

    uint32_t count = 0;
    if (!getCount || !getDevice || !getType || getCount(&count) != ANEURALNETWORKS_NO_ERROR) {
        return false;
    }

    for (uint32_t index = 0; index < count; ++index) {
        ANeuralNetworksDevice* device = nullptr;
        int32_t type = ANEURALNETWORKS_DEVICE_UNKNOWN;
        if (getDevice(index, &device) == ANEURALNETWORKS_NO_ERROR && device &&
            getType(device, &type) == ANEURALNETWORKS_NO_ERROR &&
            (type == ANEURALNETWORKS_DEVICE_GPU || type == ANEURALNETWORKS_DEVICE_ACCELERATOR)) {
            return true;
        }
    }
    return false;
}

struct OrtRuntime {
    Library library;
    Ort::Env env;
    AppendNnapi appendNnapi;
    std::vector<std::string> providers;
};

std::shared_ptr<OrtRuntime> openRuntime() noexcept {
    try {
        setenv("ORT_DISABLE_TELEMETRY", "1", 1);
        Library library(dlopen("libonnxruntime.so", RTLD_NOW | RTLD_LOCAL));
        if (!library) {
            return nullptr;
        }

        const auto getApiBase = reinterpret_cast<decltype(&OrtGetApiBase)>(dlsym(library.get(), "OrtGetApiBase"));
        const auto* apiBase = getApiBase ? getApiBase() : nullptr;
        const auto* api = apiBase ? apiBase->GetApi(ORT_API_VERSION) : nullptr;
        if (!api) {
            return nullptr;
        }
        Ort::InitApi(api);

        Ort::Env env(ORT_LOGGING_LEVEL_WARNING, "OurRoadVision");
        env.DisableTelemetryEvents();
        const auto appendNnapi = reinterpret_cast<AppendNnapi>(
            dlsym(library.get(), "OrtSessionOptionsAppendExecutionProvider_Nnapi"));
        auto providers = Ort::GetAvailableProviders();
        return std::make_shared<OrtRuntime>(
            OrtRuntime{std::move(library), std::move(env), appendNnapi, std::move(providers)});
    } catch (...) {
        return nullptr;
    }
}

cv::Mat copyOutput(const Ort::Value& value) {
    if (!value.IsTensor() || value.GetTensorMemoryInfo().GetDeviceType() != OrtMemoryInfoDeviceType_CPU) {
        throw std::runtime_error("Accelerated ONNX output must be a CPU-accessible tensor.");
    }

    const auto info = value.GetTensorTypeAndShapeInfo();
    if (info.GetElementType() != ONNX_TENSOR_ELEMENT_DATA_TYPE_FLOAT) {
        throw std::runtime_error("Accelerated ONNX output must contain float32 values.");
    }

    // cv::Mat supports up to 32 dimensions and uses signed int sizes.
    const auto shape = info.GetShape();
    constexpr std::size_t maxRank = 32;
    constexpr std::size_t maxElements = std::numeric_limits<std::size_t>::max() / sizeof(float);
    if (shape.size() > maxRank) {
        throw std::runtime_error("Accelerated ONNX output rank is unsupported.");
    }

    int sizes[maxRank];
    std::size_t elements = 1;
    for (std::size_t index = 0; index < shape.size(); ++index) {
        const auto dimension = shape[index];
        if (dimension <= 0 || dimension > std::numeric_limits<int>::max() ||
            static_cast<std::size_t>(dimension) > maxElements / elements) {
            throw std::runtime_error("Accelerated ONNX output dimensions are unsupported.");
        }
        sizes[index] = static_cast<int>(dimension);
        elements *= static_cast<std::size_t>(dimension);
    }
    if (info.GetElementCount() != elements) {
        throw std::runtime_error("Accelerated ONNX output has an inconsistent element count.");
    }

    cv::Mat output = shape.empty()
        ? cv::Mat(1, 1, CV_32F)
        : cv::Mat(static_cast<int>(shape.size()), sizes, CV_32F);
    std::memcpy(output.ptr<float>(), value.GetTensorData<float>(), elements * sizeof(float));
    return output;
}

class OrtAccelerator final : public AndroidOnnxAccelerator {
public:
    OrtAccelerator(std::shared_ptr<OrtRuntime> runtime, Ort::Session session, const char* provider)
        : runtime_(std::move(runtime)), session_(std::move(session)), provider_(provider),
          memoryInfo_(Ort::MemoryInfo::CreateCpu(OrtArenaAllocator, OrtMemTypeDefault)) {}

    const char* provider() const noexcept override { return provider_; }

    std::vector<cv::Mat> inferAll(
        const cv::Mat& inputBlob,
        const std::string& inputName,
        const std::vector<std::string>& outputNames) override {
        if (inputBlob.empty() || inputBlob.type() != CV_32F) {
            throw std::invalid_argument("Accelerated ONNX input must be a nonempty float32 tensor.");
        }
        if (outputNames.empty() || inputName.find('\0') != std::string::npos) {
            throw std::invalid_argument("Accelerated ONNX requires valid input and output names.");
        }

        cv::Mat input = inputBlob.isContinuous() ? inputBlob : inputBlob.clone();
        const std::vector<int64_t> shape(input.size.p, input.size.p + input.dims);
        auto value = Ort::Value::CreateTensor<float>(
            memoryInfo_, input.ptr<float>(), input.total(), shape.data(), shape.size());

        const char* inputNamePtr = inputName.c_str();
        std::string defaultInputName;
        if (inputName.empty()) {
            if (session_.GetInputCount() != 1) {
                throw std::invalid_argument("Multiple ONNX model inputs require an explicit input name.");
            }
            Ort::AllocatorWithDefaultOptions allocator;
            defaultInputName = session_.GetInputNameAllocated(0, allocator).get();
            inputNamePtr = defaultInputName.c_str();
        }

        std::vector<const char*> outputNamePtrs;
        outputNamePtrs.reserve(outputNames.size());
        for (const auto& outputName : outputNames) {
            if (outputName.empty() || outputName.find('\0') != std::string::npos) {
                throw std::invalid_argument("Accelerated ONNX requires valid output names.");
            }
            outputNamePtrs.push_back(outputName.c_str());
        }

        const auto values = session_.Run(
            Ort::RunOptions{nullptr}, &inputNamePtr, &value, 1, outputNamePtrs.data(), outputNamePtrs.size());

        std::vector<cv::Mat> outputs;
        outputs.reserve(values.size());
        for (const auto& output : values) {
            outputs.push_back(copyOutput(output));
        }
        return outputs;
    }

private:
    // Keep the environment and dynamically loaded API alive until after the session is released.
    std::shared_ptr<OrtRuntime> runtime_;
    Ort::Session session_;
    const char* provider_;
    Ort::MemoryInfo memoryInfo_;
};

enum class Provider { Nnapi, WebGpu };

std::unique_ptr<AndroidOnnxAccelerator> tryProvider(
    const std::shared_ptr<OrtRuntime>& runtime,
    std::span<const unsigned char> modelBytes,
    Provider provider) noexcept {
    try {
        const char* name = provider == Provider::Nnapi ? nnapiProvider : webGpuProvider;
        if (std::find(runtime->providers.begin(), runtime->providers.end(), name) == runtime->providers.end()) {
            return nullptr;
        }

        Ort::SessionOptions options;
        options.AddConfigEntry("session.record_ep_graph_assignment_info", "1");
        options.SetIntraOpNumThreads(std::max(1, cv::getNumThreads()));
        // CPU kernels run between hardware subgraphs. Let their workers sleep while the device runs.
        options.AddConfigEntry("session.intra_op.allow_spinning", "0");
        if (provider == Provider::Nnapi) {
            if (!runtime->appendNnapi) {
                return nullptr;
            }
            Ort::ThrowOnError(runtime->appendNnapi(options, NNAPI_FLAG_CPU_DISABLED));
        } else {
            options.AppendExecutionProvider("WebGPU", {});
        }

        Ort::Session session(runtime->env, modelBytes.data(), modelBytes.size(), options);
        for (const auto& subgraph : session.GetEpGraphAssignmentInfo()) {
            if (subgraph.GetEpName() == name && !subgraph.GetNodes().empty()) {
                return std::make_unique<OrtAccelerator>(runtime, std::move(session), name);
            }
        }
    } catch (...) {
        // A provider or driver can reject a model even when the device advertises support.
    }
    return nullptr;
}

} // namespace

void setAndroidOnnxWebGpuEligible(bool eligible) noexcept {
    webGpuEligible.store(eligible, std::memory_order_relaxed);
}

std::unique_ptr<AndroidOnnxAccelerator> createAndroidOnnxAccelerator(
    std::span<const unsigned char> modelBytes) noexcept {
    if (modelBytes.empty() || android_get_device_api_level() < 29) {
        return nullptr;
    }

    static const bool nnapiEligible = hasNnapiHardware();
    const bool tryWebGpu = webGpuEligible.load(std::memory_order_relaxed);
    if (!nnapiEligible && !tryWebGpu) {
        return nullptr;
    }

    static const auto runtime = openRuntime();
    if (!runtime) {
        return nullptr;
    }

    if (nnapiEligible) {
        if (auto accelerator = tryProvider(runtime, modelBytes, Provider::Nnapi)) {
            return accelerator;
        }
    }
    return tryWebGpu ? tryProvider(runtime, modelBytes, Provider::WebGpu) : nullptr;
}

} // namespace ourroad
