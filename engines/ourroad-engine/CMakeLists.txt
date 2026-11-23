cmake_minimum_required(VERSION 3.24)

project(OurRoadEngine VERSION 0.1.0 LANGUAGES C CXX)

set_property(GLOBAL PROPERTY USE_FOLDERS ON)
set_property(GLOBAL PROPERTY PREDEFINED_TARGETS_FOLDER "Build")

set(_ourroad_build_tests_default ${PROJECT_IS_TOP_LEVEL})
if(CMAKE_CROSSCOMPILING)
    set(_ourroad_build_tests_default OFF)
endif()
option(OURROADENGINE_BUILD_TESTS "Build the native ONNX integration test" ${_ourroad_build_tests_default})
option(OURROADENGINE_BUILD_PC_TEST "Build the PC image/model test program" ${_ourroad_build_tests_default})
option(OURROADENGINE_BUILD_WASM "Build the JavaScript/WebAssembly adapter" ${EMSCRIPTEN})
if(OURROADENGINE_BUILD_WASM AND NOT EMSCRIPTEN)
    message(FATAL_ERROR "WASM requires the Emscripten toolchain; use scripts/build-wasm.ps1.")
endif()
if(EMSCRIPTEN)
    # Apply to dependencies as well as the shared engine: native objects and
    # Emscripten exception/SIMD settings cannot be mixed in the final module.
    add_compile_options(-fexceptions -msimd128)
    add_link_options(-fexceptions -msimd128)
endif()

add_subdirectory(third_party)

# The hand-authored Visual Studio projects compile the engine themselves.
add_custom_target(OurRoadOpenCVDependencies)
add_dependencies(OurRoadOpenCVDependencies opencv_core opencv_imgproc opencv_imgcodecs opencv_dnn)

add_library(OurRoadEngine STATIC
    OurRoadEngine/src/Engine.cpp
    OurRoadEngine/include/ourroad/Engine.hpp
    OurRoadEngine/src/OnnxModel.cpp
    OurRoadEngine/include/ourroad/OnnxModel.hpp
    OurRoadEngine/src/VisionModel.cpp
    OurRoadEngine/include/ourroad/VisionModel.hpp
    OurRoadEngine/src/SegmentationModel.cpp
    OurRoadEngine/include/ourroad/SegmentationModel.hpp
)
add_library(OurRoad::Engine ALIAS OurRoadEngine)

target_compile_features(OurRoadEngine PUBLIC cxx_std_20)
set_target_properties(OurRoadEngine PROPERTIES
    CXX_EXTENSIONS OFF
    POSITION_INDEPENDENT_CODE ON
    FOLDER "Engine"
)
set_target_properties(OurRoadOpenCVDependencies PROPERTIES FOLDER "Build")
source_group(TREE "${CMAKE_CURRENT_SOURCE_DIR}/OurRoadEngine" FILES
    OurRoadEngine/src/Engine.cpp OurRoadEngine/include/ourroad/Engine.hpp
    OurRoadEngine/src/OnnxModel.cpp OurRoadEngine/include/ourroad/OnnxModel.hpp
    OurRoadEngine/src/VisionModel.cpp OurRoadEngine/include/ourroad/VisionModel.hpp
    OurRoadEngine/src/SegmentationModel.cpp OurRoadEngine/include/ourroad/SegmentationModel.hpp)
target_include_directories(OurRoadEngine PUBLIC
    "${CMAKE_CURRENT_SOURCE_DIR}/OurRoadEngine/include"
)
target_link_libraries(OurRoadEngine PUBLIC OurRoad::OpenCV)

if(MSVC)
    target_compile_options(OurRoadEngine PRIVATE /W3 /sdl /permissive- /utf-8)
else()
    target_compile_options(OurRoadEngine PRIVATE -Wall -Wextra -Wpedantic)
endif()

if(OURROADENGINE_BUILD_TESTS)
    enable_testing()
    add_executable(ourroadengine_opencv_smoke tests/opencv_smoke.cpp)
    target_link_libraries(ourroadengine_opencv_smoke PRIVATE OurRoad::Engine)
    add_test(NAME ourroadengine.opencv_onnx
        COMMAND ourroadengine_opencv_smoke "${CMAKE_CURRENT_SOURCE_DIR}/tests/data/add.onnx"
    )
    add_executable(ourroadengine_vision_tests tests/vision_model_tests.cpp)
    target_link_libraries(ourroadengine_vision_tests PRIVATE OurRoad::Engine)
    add_test(NAME ourroadengine.vision_contracts COMMAND ourroadengine_vision_tests)
    add_executable(ourroadengine_segmentation_tests tests/segmentation_model_tests.cpp)
    target_link_libraries(ourroadengine_segmentation_tests PRIVATE OurRoad::Engine)
    add_test(NAME ourroadengine.segmentation_contracts COMMAND ourroadengine_segmentation_tests)
    add_executable(ourroadengine_engine_tests tests/engine_tests.cpp)
    target_link_libraries(ourroadengine_engine_tests PRIVATE OurRoad::Engine)
    add_test(NAME ourroadengine.engine_contracts COMMAND ourroadengine_engine_tests)
    set_target_properties(ourroadengine_opencv_smoke ourroadengine_vision_tests
        ourroadengine_segmentation_tests ourroadengine_engine_tests PROPERTIES FOLDER "Tests")
endif()

if(OURROADENGINE_BUILD_PC_TEST)
    add_executable(OurRoadEngine.PCTest apps/pc_test.cpp)
    target_link_libraries(OurRoadEngine.PCTest PRIVATE OurRoad::Engine)
    set_target_properties(OurRoadEngine.PCTest PROPERTIES FOLDER "Tools")
endif()

if(OURROADENGINE_BUILD_WASM)
    add_subdirectory(platforms/wasm)
endif()
