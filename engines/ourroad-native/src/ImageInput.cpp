#include <ourroad/ImageInput.hpp>

#include <opencv2/imgcodecs.hpp>

#include <algorithm>
#include <array>
#include <fstream>
#include <limits>
#include <stdexcept>
#include <vector>

namespace ourroad {
namespace {
using Bytes = std::span<const unsigned char>;

void available(Bytes bytes, std::size_t offset, std::size_t count) {
    if (offset > bytes.size() || count > bytes.size() - offset) {
        throw std::invalid_argument("Encoded image header is truncated.");
    }
}

std::uint32_t big32(Bytes bytes, std::size_t offset) {
    available(bytes, offset, 4);
    return (std::uint32_t{bytes[offset]} << 24) | (std::uint32_t{bytes[offset + 1]} << 16) |
        (std::uint32_t{bytes[offset + 2]} << 8) | bytes[offset + 3];
}

std::uint32_t little32(Bytes bytes, std::size_t offset) {
    available(bytes, offset, 4);
    return std::uint32_t{bytes[offset]} | (std::uint32_t{bytes[offset + 1]} << 8) |
        (std::uint32_t{bytes[offset + 2]} << 16) | (std::uint32_t{bytes[offset + 3]} << 24);
}

std::uint32_t big16(Bytes bytes, std::size_t offset) {
    available(bytes, offset, 2);
    return (std::uint32_t{bytes[offset]} << 8) | bytes[offset + 1];
}

std::uint32_t little16(Bytes bytes, std::size_t offset) {
    available(bytes, offset, 2);
    return std::uint32_t{bytes[offset]} | (std::uint32_t{bytes[offset + 1]} << 8);
}

cv::Size pngSize(Bytes bytes) {
    available(bytes, 0, 33); // Signature, length, IHDR payload and CRC.
    if (big32(bytes, 8) != 13 || bytes[12] != 'I' || bytes[13] != 'H' || bytes[14] != 'D' || bytes[15] != 'R') {
        throw std::invalid_argument("PNG must start with an IHDR header.");
    }
    return validateInputImageGeometry(big32(bytes, 16), big32(bytes, 20));
}

bool jpegFrame(unsigned marker) {
    return marker >= 0xC0 && marker <= 0xCF && marker != 0xC4 && marker != 0xC8 && marker != 0xCC;
}

cv::Size jpegSize(Bytes bytes) {
    std::size_t offset = 2;
    cv::Size size;
    bool framed = false;
    while (offset < bytes.size()) {
        if (bytes[offset++] != 0xFF) { throw std::invalid_argument("Invalid JPEG header marker."); }
        while (offset < bytes.size() && bytes[offset] == 0xFF) { ++offset; }
        available(bytes, offset, 1);
        const auto marker = bytes[offset++];
        if (marker == 0xD9 || marker == 0xDA) {
            if (!framed || marker == 0xD9) { throw std::invalid_argument("JPEG has no complete image frame."); }
            const auto scanLength = big16(bytes, offset);
            if (scanLength < 2) { throw std::invalid_argument("Invalid JPEG scan header length."); }
            available(bytes, offset, scanLength);
            return size;
        }
        if (marker == 0 || marker == 0xD8) { throw std::invalid_argument("Invalid JPEG header marker."); }
        if (marker == 0x01 || (marker >= 0xD0 && marker <= 0xD7)) { continue; }
        const auto length = big16(bytes, offset);
        if (length < 2) { throw std::invalid_argument("Invalid JPEG segment length."); }
        available(bytes, offset, length);
        if (jpegFrame(marker)) {
            if (length < 8 || framed) { throw std::invalid_argument("Invalid or repeated JPEG frame header."); }
            const auto components = bytes[offset + 7];
            if (components == 0 || length != 8 + 3 * components) {
                throw std::invalid_argument("Invalid JPEG frame component count.");
            }
            size = validateInputImageGeometry(big16(bytes, offset + 5), big16(bytes, offset + 3));
            framed = true;
        }
        offset += length;
    }
    throw std::invalid_argument("JPEG header is truncated before its scan.");
}

cv::Size bmpSize(Bytes bytes) {
    available(bytes, 0, 26);
    const auto header = little32(bytes, 14);
    if (header == 12) { // OS/2 BITMAPCOREHEADER, unsigned 16-bit dimensions.
        return validateInputImageGeometry(little16(bytes, 18), little16(bytes, 20));
    }
    if (header != 16 && header != 40 && header != 52 && header != 56 && header != 64 && header != 108 && header != 124) {
        throw std::invalid_argument("Unsupported BMP DIB header.");
    }
    available(bytes, 14, header);
    const auto width = little32(bytes, 18);
    const auto rawHeight = little32(bytes, 22);
    // Windows BMP supports top-down rows through a negative signed height.
    // OS/2 2.x headers use unsigned width/height instead.
    const bool os2 = header == 16 || header == 64;
    const std::uint64_t height = !os2 && (rawHeight & 0x80000000U) ? 0x100000000ULL - rawHeight : rawHeight;
    return validateInputImageGeometry(width, height);
}
} // namespace

void validateEncodedImageSize(std::uint64_t bytes) {
    if (bytes == 0 || bytes > maxEncodedImageBytes) {
        throw std::invalid_argument("Encoded image must contain 1 byte to 64 MiB.");
    }
}

cv::Size validateInputImageGeometry(std::uint64_t width, std::uint64_t height) {
    if (width == 0 || height == 0 || width > std::numeric_limits<int>::max() || height > std::numeric_limits<int>::max() ||
        width > maxDecodedImagePixels / height) {
        throw std::invalid_argument("Decoded image dimensions must be positive and contain at most 16 Mi pixels.");
    }
    return {static_cast<int>(width), static_cast<int>(height)};
}

cv::Size encodedInputImageSize(Bytes bytes) {
    validateEncodedImageSize(bytes.size());
    constexpr std::array<unsigned char, 8> png{137, 80, 78, 71, 13, 10, 26, 10};
    if (bytes.size() >= png.size() && std::equal(png.begin(), png.end(), bytes.begin())) { return pngSize(bytes); }
    if (bytes.size() >= 2 && bytes[0] == 0xFF && bytes[1] == 0xD8) { return jpegSize(bytes); }
    if (bytes.size() >= 2 && bytes[0] == 'B' && bytes[1] == 'M') { return bmpSize(bytes); }
    throw std::invalid_argument("Encoded input must be a PNG, JPEG or BMP image.");
}

cv::Mat decodeInputImage(Bytes bytes) {
    const auto declared = encodedInputImageSize(bytes);
    const cv::Mat encoded(1, static_cast<int>(bytes.size()), CV_8UC1, const_cast<unsigned char*>(bytes.data()));
    cv::Mat image = cv::imdecode(encoded, cv::IMREAD_COLOR_BGR);
    if (image.empty()) { throw std::runtime_error("Cannot decode the input PNG/JPEG/BMP image."); }
    validateInputImageGeometry(image.cols, image.rows);
    // EXIF orientation can swap JPEG width/height; preserve that decoder behavior.
    if (image.total() != static_cast<std::uint64_t>(declared.width) * declared.height) {
        throw std::runtime_error("Decoded image pixel count differs from its encoded header.");
    }
    return image;
}

cv::Mat readInputImage(const std::filesystem::path& path) {
    std::ifstream stream(path, std::ios::binary | std::ios::ate);
    if (!stream) { throw std::runtime_error("Cannot open the input image."); }
    const auto end = stream.tellg();
    if (end < 0) { throw std::runtime_error("Cannot read the input image length."); }
    const auto length = static_cast<std::uint64_t>(static_cast<std::streamoff>(end));
    validateEncodedImageSize(length); // Before allocating the file-sized buffer.
    std::vector<unsigned char> bytes(static_cast<std::size_t>(length));
    stream.seekg(0);
    if (!stream.read(reinterpret_cast<char*>(bytes.data()), static_cast<std::streamsize>(bytes.size())) ||
        stream.peek() != std::char_traits<char>::eof()) {
        throw std::runtime_error("Input image file changed or could not be read completely.");
    }
    return decodeInputImage(bytes);
}

} // namespace ourroad
