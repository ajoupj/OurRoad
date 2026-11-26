# OurRoadVision Android Expo module

This Android module links the shared C++ engine directly. OpenCV DNN CPU is the baseline
inference backend, with its thread count set from the inference worker's CPU affinity.
`-PourroadHardwareAcceleration=true` adds the native ONNX Runtime library for Android 10+
hardware acceleration. Each loaded model can use NNAPI or WebGPU when the device is eligible
and the provider is assigned an ONNX subgraph. OpenCV stays available for setup and run failures.
`runtimeInfo()` reports the provider per model after the first successful inference.

The Android CMake profile keeps OpenCV's CPU ONNX runtime, image preprocessing, and
JPEG, PNG and BMP decoding. It disables TFLite, DNN plugins, tracing, and unused image
formats. The shared library exports the Java JNI entry points listed by `jni.exports`.

The synchronous `isAvailable()` checks whether a QA build contains the model pack. `prepare()`, `runtimeInfo()`,
`recognizeBusPhoto(uri)` and `classifyLandcoverPhoto(uri)` return
JSON strings through promises. `release()` returns a boolean. Inference calls also prepare
automatically, then authenticate/load only their required model roles. A single worker
serializes inference and model lifetime; `release()` waits behind in-flight work.

`isLiveBusCameraAvailable()` gates the named `OurRoadBusCameraView`. The view binds a CameraX
preview and image analysis to the same viewport. It forwards the latest camera frame to the
engine without saving a photo. `onBusResult` carries the same result format as the photo API,
with boxes in upright viewport coordinates. The view drops excess frames and releases the
camera and its model session when stopped.

## QA model contract

Versioned QA packs are staged under `android/.qa-models/` and selected by `active-pack.txt`.
`pack.json` contains `{version:1,packId,keyDelivery,roles,busOptions}`. Each role
(`detector`, `recognizer`, `landcover`) describes `{manifest,file,modelSha256,modelBytes}` with
`ROLE.json` and `ROLE.model` filenames. The ONNX SHA is checked after authenticated decryption.
Only manifest metadata is written to the app cache; plaintext ONNX and keys are never written.

The released model IDs, file sizes, hashes and tensor interfaces are pinned in
[`engines/models/android-qa.json`](../../../../engines/models/android-qa.json). Staging checks the
source files against these entries. Run `node infra/scripts/android/qa-model-packs.mjs` from the
repository root to check the active vision and Whisper packs before building. The Android QA release
command runs this check automatically.

The selected QA variant (`OURROAD_ANDROID_QA=1` for debug or `release` for release) packages
encrypted assets and compiles the matching generated key header into `libourroadvision.so`.
Inference works without a key service. The JNI key lookup is scoped to the installed pack
ID and requested role. Keys are disposable and generated per pack. Masking makes static
inspection less direct, and the app still has everything it needs to decrypt its models.
Standard builds do not include this QA mechanism or model pack.

Bus results are `{width,height,detections:[{box:[x,y,w,h],score,route,textConfidence}],timing}`.
Coordinates refer to the decoded source photograph. Invalid/low-confidence OCR leaves `route`
empty while preserving real detector boxes. Route numbers support 1–4 decimal digits with an
optional hyphen and 1–2 additional digits.
Segmentation uses the shared engine JSON serializer without output-image files.
Local app-cache/files `file:` URIs and granted Android `content:` URIs are supported.

`ourroadVisionEngineRoot` overrides the default `engines/ourroad-native` CMake source root.
`OURROAD_OPENCV_SOURCE` optionally supplies the pinned local OpenCV source directory.
The application selects its NDK version and ABI; this module uses CMake 4.1.2 and C++20.

The security fixture tests are `:modu-ourroad-vision:testDebugUnitTest`. They use synthetic
keys/payloads only and check authentication, mutation, hash and size failures. Real device
inference is a separate check and is not implied by compiling or passing these tests.
