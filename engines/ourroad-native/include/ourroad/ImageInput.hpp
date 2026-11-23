#pragma once

#include <cstdint>
#include <filesystem>
#include <span>

#include <opencv2/core.hpp>

namespace ourroad {

// Shared encoded-input boundary for WASM and Android hosts. Application upload
// limits may be smaller (the land-cover web UI uses 8 MiB and 4 Mi pixels).
inline constexpr std::uint64_t maxEncodedImageBytes = 64ULL * 1024 * 1024;
inline constexpr std::uint64_t maxDecodedImagePixels = 16ULL * 1024 * 1024;

void validateEncodedImageSize(std::uint64_t bytes);
cv::Size validateInputImageGeometry(std::uint64_t width, std::uint64_t height);
// PNG, JPEG and BMP headers are checked before any pixel decoder allocation.
cv::Size encodedInputImageSize(std::span<const unsigned char> bytes);
cv::Mat decodeInputImage(std::span<const unsigned char> bytes);
// Checks the file length before allocating its encoded byte buffer.
cv::Mat readInputImage(const std::filesystem::path& path);

} // namespace ourroad
