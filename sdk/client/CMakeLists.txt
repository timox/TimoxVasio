cmake_minimum_required(VERSION 3.25)
project(TimoxVasioClient VERSION 1.0.0 LANGUAGES CXX)

if(NOT WIN32)
    message(FATAL_ERROR "The TimoxVasio shared-memory client requires Windows.")
endif()

add_library(timoxvasio_client STATIC ../../src/audio_transport.cpp)
add_library(TimoxVasio::Client ALIAS timoxvasio_client)
target_include_directories(timoxvasio_client PUBLIC ../../include)
target_compile_features(timoxvasio_client PUBLIC cxx_std_17)
target_compile_definitions(timoxvasio_client PUBLIC NOMINMAX WIN32_LEAN_AND_MEAN)
