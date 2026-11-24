cmake_minimum_required(VERSION 3.24)
project(ourroadplacewhisper LANGUAGES C CXX)

include(FetchContent)
set(CMAKE_POSITION_INDEPENDENT_CODE ON)
set(BUILD_SHARED_LIBS OFF CACHE BOOL "Package Whisper in the Expo library" FORCE)
set(WHISPER_BUILD_IS_DEV OFF CACHE BOOL "Use the pinned release version" FORCE)
set(WHISPER_BUILD_TESTS OFF CACHE BOOL "Exclude desktop tests" FORCE)
set(WHISPER_BUILD_EXAMPLES OFF CACHE BOOL "Exclude desktop examples" FORCE)
set(WHISPER_BUILD_SERVER OFF CACHE BOOL "Exclude the HTTP server" FORCE)
set(GGML_NATIVE OFF CACHE BOOL "Build for the target ABI" FORCE)
set(GGML_OPENMP OFF CACHE BOOL "Use ggml's CPU thread pool without OpenMP" FORCE)
set(GGML_CCACHE OFF CACHE BOOL "Build without host ccache" FORCE)

FetchContent_Declare(
  whisper_cpp
  URL https://codeload.github.com/ggml-org/whisper.cpp/tar.gz/refs/tags/v1.9.5
  URL_HASH SHA256=ff1a9053feb509ff9d7729703355541ae9690073a6b1c40eb692c962e0dc1720
  DOWNLOAD_EXTRACT_TIMESTAMP TRUE
)
FetchContent_MakeAvailable(whisper_cpp)

add_library(ourroadplacewhisper SHARED jni.cpp)
target_compile_features(ourroadplacewhisper PRIVATE cxx_std_17)
target_link_libraries(ourroadplacewhisper PRIVATE whisper)
if(OURROAD_WHISPER_KEY_HEADER)
  target_compile_definitions(ourroadplacewhisper PRIVATE
    OURROAD_WHISPER_KEY_HEADER="${OURROAD_WHISPER_KEY_HEADER}")
endif()
set(jni_exports "${CMAKE_CURRENT_SOURCE_DIR}/jni.exports")
target_link_options(ourroadplacewhisper PRIVATE
  "-Wl,--version-script=${jni_exports}"
  -Wl,-z,max-page-size=16384)
set_property(TARGET ourroadplacewhisper APPEND PROPERTY LINK_DEPENDS "${jni_exports}")
