cmake_minimum_required(VERSION 3.16)
project(UsbipAudioProbe CXX)

set(CMAKE_CXX_STANDARD 17)
set(CMAKE_CXX_STANDARD_REQUIRED ON)

add_executable(UsbipAudioProbe
    usbip_audio_probe.cpp
    ${CMAKE_CURRENT_LIST_DIR}/../../src/usbip_audio_device.cpp)
target_include_directories(UsbipAudioProbe PRIVATE ${CMAKE_CURRENT_LIST_DIR}/../../src)
target_compile_options(UsbipAudioProbe PRIVATE /W4 /utf-8)
target_link_libraries(UsbipAudioProbe PRIVATE ws2_32 winmm)
