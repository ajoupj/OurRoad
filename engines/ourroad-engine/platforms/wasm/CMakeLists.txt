if(NOT EMSCRIPTEN)
    message(FATAL_ERROR "The WASM adapter requires the Emscripten toolchain.")
endif()

add_executable(ourroadengine_wasm bindings.cpp)
target_link_libraries(ourroadengine_wasm PRIVATE OurRoad::Engine)
target_compile_features(ourroadengine_wasm PRIVATE cxx_std_20)
target_compile_options(ourroadengine_wasm PRIVATE -O3 -fexceptions -msimd128)
target_link_options(ourroadengine_wasm PRIVATE
    -O3 -fexceptions -msimd128 --bind --no-entry
    "-sMODULARIZE=1"
    "-sEXPORT_NAME=createOurRoadEngine"
    "-sENVIRONMENT=web,worker,node"
    "-sFORCE_FILESYSTEM=1"
    "-sEXPORTED_RUNTIME_METHODS=['FS']"
    "-sALLOW_MEMORY_GROWTH=1"
    "-sINITIAL_MEMORY=134217728"
    "-sMAXIMUM_MEMORY=1073741824"
    "-sSTACK_SIZE=8388608"
    "-sASSERTIONS=1"
)
set_target_properties(ourroadengine_wasm PROPERTIES
    OUTPUT_NAME ourroadengine
    SUFFIX .js
    RUNTIME_OUTPUT_DIRECTORY "${CMAKE_BINARY_DIR}/dist"
    FOLDER "Platforms/WASM"
)
foreach(_file IN ITEMS index.html worker.js test-node.cjs)
    configure_file("${CMAKE_CURRENT_SOURCE_DIR}/${_file}" "${CMAKE_BINARY_DIR}/dist/${_file}" COPYONLY)
endforeach()
