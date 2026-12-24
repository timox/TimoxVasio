cmake_minimum_required(VERSION 3.25)
project(TimoxVasioClient VERSION 1.4.0 LANGUAGES CXX)

# Control works on Windows and Linux. Audio transport and MIDI use Windows shared memory and services.
add_library(timoxvasio_control INTERFACE)
add_library(TimoxVasio::Control ALIAS timoxvasio_control)
set_target_properties(timoxvasio_control PROPERTIES EXPORT_NAME Control)
target_compile_features(timoxvasio_control INTERFACE cxx_std_17)
target_include_directories(timoxvasio_control INTERFACE
    "$<BUILD_INTERFACE:${CMAKE_CURRENT_LIST_DIR}/include>"
    "$<BUILD_INTERFACE:${CMAKE_CURRENT_LIST_DIR}/../../vendor>")
if(WIN32)
    target_compile_definitions(timoxvasio_control INTERFACE NOMINMAX WIN32_LEAN_AND_MEAN)
    target_link_libraries(timoxvasio_control INTERFACE winhttp)
else()
    set(THREADS_PREFER_PTHREAD_FLAG ON)
    find_package(Threads REQUIRED)
    target_link_libraries(timoxvasio_control INTERFACE Threads::Threads)
    target_include_directories(timoxvasio_control INTERFACE
        "$<BUILD_INTERFACE:${CMAKE_CURRENT_LIST_DIR}/../../vendor/cpp-httplib>"
        "$<INSTALL_INTERFACE:include>" "$<INSTALL_INTERFACE:include/timoxvasio/vendor>")
    include(GNUInstallDirs)
    include(CMakePackageConfigHelpers)
    install(DIRECTORY include/timoxvasio DESTINATION "${CMAKE_INSTALL_INCLUDEDIR}" PATTERN transport_winhttp.h EXCLUDE)
    # Private copies: they must not collide with the distribution's own packages.
    install(DIRECTORY ../../vendor/nlohmann DESTINATION "${CMAKE_INSTALL_INCLUDEDIR}/timoxvasio/vendor")
    install(FILES ../../vendor/cpp-httplib/httplib.h DESTINATION "${CMAKE_INSTALL_INCLUDEDIR}/timoxvasio/vendor")
    install(TARGETS timoxvasio_control EXPORT TimoxVasioClientTargets)
    install(EXPORT TimoxVasioClientTargets NAMESPACE TimoxVasio:: DESTINATION lib/cmake/TimoxVasioClient)
    file(WRITE "${CMAKE_CURRENT_BINARY_DIR}/TimoxVasioClientConfig.cmake"
        "include(CMakeFindDependencyMacro)\nfind_dependency(Threads)\ninclude(\"\${CMAKE_CURRENT_LIST_DIR}/TimoxVasioClientTargets.cmake\")\n")
    write_basic_package_version_file("${CMAKE_CURRENT_BINARY_DIR}/TimoxVasioClientConfigVersion.cmake"
        VERSION ${PROJECT_VERSION} COMPATIBILITY SameMajorVersion ARCH_INDEPENDENT)
    install(FILES "${CMAKE_CURRENT_BINARY_DIR}/TimoxVasioClientConfig.cmake"
        "${CMAKE_CURRENT_BINARY_DIR}/TimoxVasioClientConfigVersion.cmake" DESTINATION lib/cmake/TimoxVasioClient)
endif()

option(TIMOX_CLIENT_TESTS "Build the control client tests" ${PROJECT_IS_TOP_LEVEL})
if(TIMOX_CLIENT_TESTS)
    enable_testing()
    find_package(Threads REQUIRED)
    add_executable(timoxvasio_control_tests tests/control_tests.cpp)
    target_include_directories(timoxvasio_control_tests PRIVATE ../../vendor ../../vendor/cpp-httplib)
    target_link_libraries(timoxvasio_control_tests PRIVATE TimoxVasio::Control Threads::Threads)
    if(WIN32)
        target_link_libraries(timoxvasio_control_tests PRIVATE ws2_32)
    endif()
    if(MSVC)
        target_compile_options(timoxvasio_control_tests PRIVATE /EHsc /utf-8)
    endif()
    add_test(NAME ControlClientTests COMMAND timoxvasio_control_tests)
    set_tests_properties(ControlClientTests PROPERTIES TIMEOUT 60)
endif()

if(NOT WIN32)
    return()
endif()

add_library(timoxvasio_client STATIC ../../src/audio_transport.cpp)
add_library(TimoxVasio::Client ALIAS timoxvasio_client)
target_include_directories(timoxvasio_client PUBLIC ../../include)
target_compile_features(timoxvasio_client PUBLIC cxx_std_17)
target_compile_definitions(timoxvasio_client PUBLIC NOMINMAX WIN32_LEAN_AND_MEAN)

option(TIMOX_CLIENT_MIDI "Build the canonical Windows MIDI Services client backend" OFF)
if(TIMOX_CLIENT_MIDI)
    set(TIMOX_ENABLE_WINDOWS_MIDI_SERVICES ON)
    add_library(timoxvasio_midi_client STATIC ../../src/windows_midi_services_backend.cpp)
    add_library(TimoxVasio::MidiClient ALIAS timoxvasio_midi_client)
    target_include_directories(timoxvasio_midi_client PUBLIC ../../include)
    target_compile_definitions(timoxvasio_midi_client PUBLIC NOMINMAX WIN32_LEAN_AND_MEAN)
    include("${CMAKE_CURRENT_LIST_DIR}/../../cmake/WindowsMidiServices.cmake")
    timox_configure_windows_midi(timoxvasio_midi_client "${CMAKE_CURRENT_LIST_DIR}/../../src/windows_midi_services_backend.cpp")
endif()
