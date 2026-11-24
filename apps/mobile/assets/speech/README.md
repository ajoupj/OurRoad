# Android Whisper speech model

Android voice search uses the multilingual OpenAI Whisper Tiny model in Q4_1, with Korean selected for transcription. The release APK includes it as an authenticated, encrypted `whisper.model` asset. The app opens it in memory during recognition.

The model uses the MIT license. The upstream notice is included as `LICENSE-OpenAI.txt`. [OpenAI Whisper](https://github.com/openai/whisper#available-models-and-languages)

The [original multilingual GGML Tiny checkpoint](https://huggingface.co/ggerganov/whisper.cpp/resolve/f281eb45af861ab5e5297d23694b7d46e090c02c/ggml-tiny.bin) has SHA-256 `be07e048e1e599ad46341c8d2a135645097a538221678b7acdd1b1919c6e1b21`. Quantize it with the [whisper.cpp v1.9.5 quantizer](https://github.com/ggml-org/whisper.cpp/releases/tag/v1.9.5) and stage the result before the Android build.

```sh
whisper-quantize ggml-tiny.bin ggml-tiny-q4_1.bin q4_1
node infra/scripts/android/android-whisper-model.mjs ggml-tiny-q4_1.bin
```

The Q4_1 checkpoint is 27,598,769 bytes and has SHA-256 `ab31c56174eb98332972ed402ff486dd3b8c30143fc28719356aa7ee7de14470`. The staging script verifies those values and writes the assets and native key input to an ignored directory. Android QA builds require the staged pack. The APK carries the material needed to open the model offline.
