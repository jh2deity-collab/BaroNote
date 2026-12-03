cmake_minimum_required(VERSION 3.22)
project(baronote_whisper C CXX)

# whisper.cpp built for Android (arm64, CPU). Examples, tests and servers are not needed in the app.
set(BUILD_SHARED_LIBS OFF CACHE BOOL "" FORCE)
set(WHISPER_BUILD_EXAMPLES OFF CACHE BOOL "" FORCE)
set(WHISPER_BUILD_TESTS OFF CACHE BOOL "" FORCE)
set(WHISPER_BUILD_SERVER OFF CACHE BOOL "" FORCE)
set(GGML_NATIVE OFF CACHE BOOL "" FORCE)
set(GGML_OPENMP OFF CACHE BOOL "" FORCE)

add_subdirectory(whisper.cpp)

add_library(baronote_whisper SHARED whisper_jni.cpp)
target_include_directories(baronote_whisper PRIVATE whisper.cpp/include whisper.cpp/ggml/include)
target_compile_options(baronote_whisper PRIVATE -O3 -fvisibility=hidden)
target_link_libraries(baronote_whisper whisper log)
