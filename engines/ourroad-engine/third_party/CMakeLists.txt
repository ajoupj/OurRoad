include(FetchContent)

# OpenCV 5.1.0, released 2026-11-06. Pin the immutable release commit and archive hash.
set(OURROADENGINE_OPENCV_VERSION "5.1.0")
set(OURROADENGINE_OPENCV_COMMIT "e4f78fbcf1a773fbed69e14500e8b734963eb585")

# Defaults can be overridden with -D options before the first configure.
# OpenCV also builds the dependencies required by these modules (e.g. geometry/flann).
set(BUILD_LIST "core,imgproc,imgcodecs,dnn" CACHE STRING "OpenCV modules to build")
set(WITH_JPEG ON CACHE BOOL "Read PC test JPEG images")
set(WITH_PNG ON CACHE BOOL "Read/write PC test PNG images")
set(BUILD_SHARED_LIBS OFF CACHE BOOL "Build OpenCV as static libraries")
set(BUILD_WITH_STATIC_CRT OFF CACHE BOOL "Use the same dynamic MSVC CRT as the engine")
set(BUILD_PROTOBUF ON CACHE BOOL "Build OpenCV's bundled protobuf for ONNX")
set(WITH_PROTOBUF ON CACHE BOOL "Enable ONNX parsing")
# Keep one level of parallelism: use cmake --build --parallel instead of nesting /MP workers.
set(OPENCV_MSVC_PARALLEL OFF CACHE STRING "Use MSBuild project-level parallelism")
foreach(_option IN ITEMS
    BUILD_TESTS BUILD_PERF_TESTS BUILD_EXAMPLES BUILD_DOCS BUILD_opencv_apps
    BUILD_opencv_world BUILD_opencv_python2 BUILD_opencv_python3 BUILD_JAVA
    BUILD_KOTLIN_EXTENSIONS BUILD_ANDROID_PROJECTS BUILD_ANDROID_EXAMPLES
    WITH_IPP WITH_ITT WITH_TBB WITH_OPENCL WITH_LAPACK WITH_EIGEN WITH_HARFBUZZ WITH_KLEIDICV
    WITH_AVIF WITH_TIFF WITH_WEBP WITH_OPENJPEG WITH_JASPER
    WITH_JPEGXL WITH_OPENEXR WITH_FFMPEG WITH_GSTREAMER WITH_VTK WITH_MSMF WITH_DSHOW
    OPENCV_GENERATE_SETUPVARS
)
    set(${_option} OFF CACHE BOOL "Disabled by default for the embedded ONNX engine")
endforeach()

FetchContent_Declare(opencv
    URL "https://github.com/opencv/opencv/archive/${OURROADENGINE_OPENCV_COMMIT}.tar.gz"
    URL_HASH SHA256=9f8a6cdd7de86cd2ec48bb45e34e2347e8c5ad6e56f264003de69542838fd33e
    DOWNLOAD_EXTRACT_TIMESTAMP TRUE
    SOURCE_DIR "${CMAKE_CURRENT_SOURCE_DIR}/opencv"
)
FetchContent_MakeAvailable(opencv)

# OpenCV 5.1's ARM64 MLAS integration assumes OpenCV is the top-level project
# for these two target properties. Resolve them against the fetched source so
# both standalone NDK builds and React Native subproject builds use real paths.
if(TARGET opencv_dnn_mlas)
    foreach(_property IN ITEMS SOURCES INCLUDE_DIRECTORIES)
        get_target_property(_mlas_paths opencv_dnn_mlas ${_property})
        if(_mlas_paths)
            string(REPLACE "${CMAKE_SOURCE_DIR}/modules/" "${opencv_SOURCE_DIR}/modules/"
                _mlas_paths "${_mlas_paths}")
            set_property(TARGET opencv_dnn_mlas PROPERTY ${_property} "${_mlas_paths}")
        endif()
    endforeach()
endif()

foreach(_module IN ITEMS core imgproc imgcodecs dnn)
    if(NOT TARGET opencv_${_module})
        message(FATAL_ERROR "OpenCV module ${_module} is required by OurRoadEngine. Check BUILD_LIST.")
    endif()
endforeach()

# OpenCV's in-tree targets do not publish all their header directories as usage
# requirements. Collect the selected modules here so consumers only link one target.
add_library(OurRoadOpenCV INTERFACE)
add_library(OurRoad::OpenCV ALIAS OurRoadOpenCV)
target_include_directories(OurRoadOpenCV SYSTEM INTERFACE
    "${opencv_SOURCE_DIR}/include"
    "${opencv_BINARY_DIR}"
    "${OPENCV_CONFIG_FILE_INCLUDE_DIR}"
)
foreach(_module IN LISTS OPENCV_MODULES_PUBLIC)
    target_include_directories(OurRoadOpenCV SYSTEM INTERFACE
        "${OPENCV_MODULE_${_module}_LOCATION}/include"
    )
endforeach()
target_link_libraries(OurRoadOpenCV INTERFACE opencv_core opencv_imgproc opencv_imgcodecs opencv_dnn)
