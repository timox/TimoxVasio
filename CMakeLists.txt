cmake_minimum_required(VERSION 3.16)
project(VirtualASIODrivers)

include("${CMAKE_SOURCE_DIR}/cmake/EngineVersion.cmake")
include("${CMAKE_SOURCE_DIR}/cmake/PwarClient.cmake")
option(TIMOX_MIDI_COMPANION "Host MIDI in the optional Windows process" OFF)
option(TIMOX_ENABLE_WINDOWS_MIDI_SERVICES "Build Windows MIDI Services into the canonical engine" OFF)
option(TIMOX_ENABLE_LINK "Enable standalone Ableton Link without Windows MIDI Services" OFF)
find_package(Git REQUIRED)
execute_process(COMMAND "${GIT_EXECUTABLE}" -C "${CMAKE_SOURCE_DIR}" rev-parse HEAD
    OUTPUT_VARIABLE TIMOX_ENGINE_REVISION OUTPUT_STRIP_TRAILING_WHITESPACE
    RESULT_VARIABLE TIMOX_GIT_RESULT)
string(LENGTH "${TIMOX_ENGINE_REVISION}" TIMOX_ENGINE_REVISION_LENGTH)
if(NOT TIMOX_GIT_RESULT EQUAL 0 OR NOT TIMOX_ENGINE_REVISION_LENGTH EQUAL 40)
    message(FATAL_ERROR "Cannot identify the exact Git revision for the engine build")
endif()
add_compile_definitions(TIMOX_ENGINE_VERSION=\"${TIMOX_ENGINE_VERSION}\"
    TIMOX_ENGINE_REVISION=\"${TIMOX_ENGINE_REVISION}\")

if(WIN32)
    enable_language(RC)
endif()

set(CMAKE_CXX_STANDARD 17)
set(CMAKE_CXX_STANDARD_REQUIRED ON)

option(VASIO_BUILD_DRIVERS "Build the TimoxVasio ASIO driver DLL" OFF)
option(VASIO_ENABLE_CRASH_DUMP "Write a local minidump when the engine terminates on an unhandled exception" OFF)
option(VASIO_BUILD_PURE_TESTS "Build portable audio algorithm tests only" OFF)
option(VASIO_BUILD_NATIVE_TRANSPORT_TESTS_ONLY "Build isolated native Windows transport tests (no ASIO SDK)" OFF)
option(VASIO_BUILD_NATIVE_PRODUCTION_TESTS_ONLY "Build isolated native admission tests (no ASIO SDK or WDK)" OFF)

if(VASIO_BUILD_NATIVE_PRODUCTION_TESTS_ONLY)
    enable_testing()
    add_executable(NativeAudioSocketDiscoveryTests tests/native_audio_socket_discovery_tests.cpp
        native-windows-audio/broker/socket_discovery.cpp)
    target_include_directories(NativeAudioSocketDiscoveryTests PRIVATE native-windows-audio/broker)
    if(MSVC)
        target_compile_options(NativeAudioSocketDiscoveryTests PRIVATE /W4 /WX /EHsc)
    endif()
    add_test(NAME NativeAudioSocketDiscoveryTests COMMAND NativeAudioSocketDiscoveryTests)
    set_tests_properties(NativeAudioSocketDiscoveryTests PROPERTIES TIMEOUT 15)
    if(WIN32)
        add_executable(NativeAudioServiceIdentityTests tests/native_audio_service_identity_tests.cpp
            native-windows-audio/broker/service_identity_win32.cpp)
        target_include_directories(NativeAudioServiceIdentityTests PRIVATE native-windows-audio/broker)
        target_compile_definitions(NativeAudioServiceIdentityTests PRIVATE NOMINMAX WIN32_LEAN_AND_MEAN)
        target_link_libraries(NativeAudioServiceIdentityTests PRIVATE advapi32)
        if(MSVC)
            target_compile_options(NativeAudioServiceIdentityTests PRIVATE /W4 /WX /EHsc)
        endif()
        add_test(NAME NativeAudioServiceIdentityTests COMMAND NativeAudioServiceIdentityTests)
        set_tests_properties(NativeAudioServiceIdentityTests PROPERTIES TIMEOUT 15)
        add_executable(NativeAudioSocketPublicationTests tests/native_audio_socket_publication_tests.cpp
            native-windows-audio/broker/socket_publication_win32.cpp
            native-windows-audio/broker/socket_discovery.cpp native-windows-audio/broker/socket_discovery_win32.cpp)
        target_include_directories(NativeAudioSocketPublicationTests PRIVATE native-windows-audio/broker)
        target_compile_definitions(NativeAudioSocketPublicationTests PRIVATE NOMINMAX WIN32_LEAN_AND_MEAN TIMOX_NATIVE_DISCOVERY_TESTS)
        target_link_libraries(NativeAudioSocketPublicationTests PRIVATE advapi32 ntdll bcrypt)
        if(MSVC)
            target_compile_options(NativeAudioSocketPublicationTests PRIVATE /W4 /WX /EHsc)
        endif()
        add_test(NAME NativeAudioSocketPublicationTests COMMAND NativeAudioSocketPublicationTests)
        set_tests_properties(NativeAudioSocketPublicationTests PROPERTIES TIMEOUT 15)
        add_executable(NativeAudioSocketDiscoveryWindowsTests tests/native_audio_socket_discovery_win32_tests.cpp
            native-windows-audio/broker/socket_discovery_root_win32.cpp
            native-windows-audio/broker/socket_discovery.cpp native-windows-audio/broker/socket_discovery_win32.cpp)
        target_include_directories(NativeAudioSocketDiscoveryWindowsTests PRIVATE native-windows-audio/broker)
        target_compile_definitions(NativeAudioSocketDiscoveryWindowsTests PRIVATE NOMINMAX WIN32_LEAN_AND_MEAN)
        target_link_libraries(NativeAudioSocketDiscoveryWindowsTests PRIVATE advapi32 ntdll shell32 ole32)
        if(MSVC)
            target_compile_options(NativeAudioSocketDiscoveryWindowsTests PRIVATE /W4 /WX /EHsc)
        endif()
        add_test(NAME NativeAudioSocketDiscoveryWindowsTests COMMAND NativeAudioSocketDiscoveryWindowsTests)
        set_tests_properties(NativeAudioSocketDiscoveryWindowsTests PROPERTIES TIMEOUT 15)
        add_executable(NativeAudioUnixSocketTests tests/native_audio_unix_socket_tests.cpp
            native-windows-audio/broker/unix_socket_stream_win32.cpp)
        target_include_directories(NativeAudioUnixSocketTests PRIVATE include native-windows-audio/include native-windows-audio/broker)
        target_compile_definitions(NativeAudioUnixSocketTests PRIVATE NOMINMAX WIN32_LEAN_AND_MEAN)
        target_link_libraries(NativeAudioUnixSocketTests PRIVATE ws2_32)
        if(MSVC)
            target_compile_options(NativeAudioUnixSocketTests PRIVATE /W4 /WX /EHsc)
        endif()
        add_test(NAME NativeAudioUnixSocketTests COMMAND NativeAudioUnixSocketTests)
        set_tests_properties(NativeAudioUnixSocketTests PROPERTIES TIMEOUT 15)
    endif()
    add_executable(NativeAudioBrokerDispatcherTests tests/native_audio_broker_dispatcher_tests.cpp
        native-windows-audio/broker/broker_dispatcher.cpp native-windows-audio/broker/broker_session.cpp src/native_audio_access_policy.cpp)
    target_include_directories(NativeAudioBrokerDispatcherTests PRIVATE include native-windows-audio/include native-windows-audio/broker)
    if(MSVC)
        target_compile_options(NativeAudioBrokerDispatcherTests PRIVATE /W4 /WX /EHsc)
    endif()
    add_test(NAME NativeAudioBrokerDispatcherTests COMMAND NativeAudioBrokerDispatcherTests)
    set_tests_properties(NativeAudioBrokerDispatcherTests PROPERTIES TIMEOUT 30)
    add_executable(NativeAudioChannelFramesTests tests/native_audio_channel_frames_tests.cpp
        native-windows-audio/broker/channel_binding.cpp)
    target_include_directories(NativeAudioChannelFramesTests PRIVATE include native-windows-audio/include native-windows-audio/broker)
    if(MSVC)
        target_compile_options(NativeAudioChannelFramesTests PRIVATE /W4 /WX /EHsc)
    endif()
    add_test(NAME NativeAudioChannelFramesTests COMMAND NativeAudioChannelFramesTests)
    set_tests_properties(NativeAudioChannelFramesTests PROPERTIES TIMEOUT 30)
    add_executable(NativeAudioChannelBindingTests tests/native_audio_channel_binding_tests.cpp
        native-windows-audio/broker/channel_binding.cpp)
    target_include_directories(NativeAudioChannelBindingTests PRIVATE native-windows-audio/broker)
    if(MSVC)
        target_compile_options(NativeAudioChannelBindingTests PRIVATE /W4 /WX /EHsc)
    endif()
    add_test(NAME NativeAudioChannelBindingTests COMMAND NativeAudioChannelBindingTests)
    set_tests_properties(NativeAudioChannelBindingTests PROPERTIES TIMEOUT 30)
    add_executable(NativeAudioAccessPolicyTests tests/native_audio_access_policy_tests.cpp
        src/native_audio_access_policy.cpp)
    target_include_directories(NativeAudioAccessPolicyTests PRIVATE include)
    if(MSVC)
        target_compile_options(NativeAudioAccessPolicyTests PRIVATE /W4 /WX /EHsc)
    endif()
    add_test(NAME NativeAudioAccessPolicyTests COMMAND NativeAudioAccessPolicyTests)
    set_tests_properties(NativeAudioAccessPolicyTests PROPERTIES TIMEOUT 30)
    add_executable(NativeAudioBrokerTests tests/native_audio_broker_tests.cpp
        native-windows-audio/broker/broker_session.cpp src/native_audio_access_policy.cpp)
    target_include_directories(NativeAudioBrokerTests PRIVATE include native-windows-audio/include
        native-windows-audio/broker)
    if(MSVC)
        target_compile_options(NativeAudioBrokerTests PRIVATE /W4 /WX /EHsc)
    endif()
    add_test(NAME NativeAudioBrokerTests COMMAND NativeAudioBrokerTests)
    set_tests_properties(NativeAudioBrokerTests PROPERTIES TIMEOUT 30)
    add_executable(NativeAudioBrokerTransportTests tests/native_audio_broker_transport_tests.cpp
        src/native_audio_broker_transport.cpp native-windows-audio/broker/broker_session.cpp
        src/native_audio_access_policy.cpp)
    target_include_directories(NativeAudioBrokerTransportTests PRIVATE include native-windows-audio/include
        native-windows-audio/broker)
    if(MSVC)
        target_compile_options(NativeAudioBrokerTransportTests PRIVATE /W4 /WX /EHsc)
    endif()
    add_test(NAME NativeAudioBrokerTransportTests COMMAND NativeAudioBrokerTransportTests)
    set_tests_properties(NativeAudioBrokerTransportTests PROPERTIES TIMEOUT 30)
    if(WIN32)
        # Compile the production surface without the test endpoint override.
        add_library(NativeAudioWindowsChannel STATIC src/native_audio_authenticated_channel_win32.cpp
            src/native_audio_socket_channel_win32.cpp native-windows-audio/broker/unix_socket_stream_win32.cpp
            native-windows-audio/broker/socket_discovery.cpp
            native-windows-audio/broker/socket_discovery_win32.cpp
            native-windows-audio/broker/socket_discovery_root_win32.cpp
            native-windows-audio/broker/channel_binding.cpp native-windows-audio/broker/pipe_identity_win32.cpp
            native-windows-audio/broker/pipe_stream_win32.cpp native-windows-audio/broker/schannel_stream_win32.cpp)
        target_include_directories(NativeAudioWindowsChannel PUBLIC include PRIVATE native-windows-audio/include native-windows-audio/broker)
        target_compile_definitions(NativeAudioWindowsChannel PRIVATE NOMINMAX WIN32_LEAN_AND_MEAN SECURITY_WIN32)
        if(MSVC)
            target_compile_options(NativeAudioWindowsChannel PRIVATE /W4 /WX /EHsc)
        endif()
        target_link_libraries(NativeAudioWindowsChannel PRIVATE secur32 crypt32 advapi32 bcrypt ws2_32 ntdll shell32 ole32)
        add_library(NativeAudioWindowsBroker STATIC
            native-windows-audio/broker/socket_publication_win32.cpp
            native-windows-audio/broker/socket_server_win32.cpp
            native-windows-audio/broker/socket_session_win32.cpp
            native-windows-audio/broker/socket_enrollment_registry_win32.cpp
            native-windows-audio/broker/session_observation_win32.cpp
            native-windows-audio/broker/broker_dispatcher.cpp
            native-windows-audio/broker/broker_session.cpp src/native_audio_access_policy.cpp)
        target_include_directories(NativeAudioWindowsBroker PUBLIC include native-windows-audio/include native-windows-audio/broker)
        target_compile_definitions(NativeAudioWindowsBroker PRIVATE NOMINMAX WIN32_LEAN_AND_MEAN SECURITY_WIN32)
        if(MSVC)
            target_compile_options(NativeAudioWindowsBroker PRIVATE /W4 /WX /EHsc)
        endif()
        target_link_libraries(NativeAudioWindowsBroker PUBLIC NativeAudioWindowsChannel PRIVATE bcrypt advapi32 ntdll wtsapi32)
        add_executable(TimoxNativeAudioServiceProbe native-windows-audio/broker/service_probe_win32.cpp
            native-windows-audio/broker/service_identity_win32.cpp)
        target_compile_definitions(TimoxNativeAudioServiceProbe PRIVATE NOMINMAX WIN32_LEAN_AND_MEAN)
        target_link_libraries(TimoxNativeAudioServiceProbe PRIVATE NativeAudioWindowsBroker)
        if(MSVC)
            target_compile_options(TimoxNativeAudioServiceProbe PRIVATE /W4 /WX /EHsc)
        endif()
        add_test(NAME NativeAudioServiceProbeHelp COMMAND TimoxNativeAudioServiceProbe --help)
        add_test(NAME NativeAudioServiceProbeInspect COMMAND TimoxNativeAudioServiceProbe --inspect)
        add_test(NAME NativeAudioServiceProbeDryRun COMMAND TimoxNativeAudioServiceProbe --prepare-qualification-root)
        add_executable(NativeAudioPipeIdentityTests tests/native_audio_pipe_identity_tests.cpp
            native-windows-audio/broker/pipe_identity_win32.cpp
            native-windows-audio/broker/channel_binding.cpp
            native-windows-audio/broker/pipe_stream_win32.cpp)
        target_include_directories(NativeAudioPipeIdentityTests PRIVATE include native-windows-audio/include
            native-windows-audio/broker)
        target_compile_definitions(NativeAudioPipeIdentityTests PRIVATE NOMINMAX WIN32_LEAN_AND_MEAN)
        if(MSVC)
            target_compile_options(NativeAudioPipeIdentityTests PRIVATE /W4 /WX /EHsc)
        endif()
        target_link_libraries(NativeAudioPipeIdentityTests PRIVATE advapi32 bcrypt)
        add_test(NAME NativeAudioPipeIdentityTests COMMAND NativeAudioPipeIdentityTests)
        set_tests_properties(NativeAudioPipeIdentityTests PROPERTIES TIMEOUT 30)
        add_executable(NativeAudioPipeStreamTests tests/native_audio_pipe_stream_tests.cpp
            native-windows-audio/broker/pipe_stream_win32.cpp)
        target_include_directories(NativeAudioPipeStreamTests PRIVATE include native-windows-audio/include
            native-windows-audio/broker)
        target_compile_definitions(NativeAudioPipeStreamTests PRIVATE NOMINMAX WIN32_LEAN_AND_MEAN)
        if(MSVC)
            target_compile_options(NativeAudioPipeStreamTests PRIVATE /W4 /WX /EHsc)
        endif()
        target_link_libraries(NativeAudioPipeStreamTests PRIVATE bcrypt)
        add_test(NAME NativeAudioPipeStreamTests COMMAND NativeAudioPipeStreamTests)
        set_tests_properties(NativeAudioPipeStreamTests PROPERTIES TIMEOUT 30)
        add_executable(NativeAudioSchannelPipeTests tests/native_audio_schannel_pipe_tests.cpp
            native-windows-audio/broker/socket_server_win32.cpp
            src/native_audio_socket_channel_win32.cpp
            native-windows-audio/broker/socket_session_win32.cpp
            native-windows-audio/broker/unix_socket_stream_win32.cpp
            native-windows-audio/broker/broker_dispatcher.cpp
            native-windows-audio/broker/broker_session.cpp src/native_audio_access_policy.cpp
            src/native_audio_authenticated_channel_win32.cpp src/native_audio_broker_transport.cpp
            native-windows-audio/broker/pipe_identity_win32.cpp
            native-windows-audio/broker/channel_binding.cpp
            native-windows-audio/broker/schannel_stream_win32.cpp
            native-windows-audio/broker/pipe_stream_win32.cpp)
        target_include_directories(NativeAudioSchannelPipeTests PRIVATE include native-windows-audio/include
            native-windows-audio/broker)
        target_compile_definitions(NativeAudioSchannelPipeTests PRIVATE NOMINMAX WIN32_LEAN_AND_MEAN SECURITY_WIN32 TIMOX_NATIVE_CHANNEL_TEST_ENDPOINT)
        if(MSVC)
            target_compile_options(NativeAudioSchannelPipeTests PRIVATE /W4 /WX /EHsc)
        endif()
        target_link_libraries(NativeAudioSchannelPipeTests PRIVATE secur32 crypt32 ncrypt bcrypt advapi32 ws2_32)
        add_test(NAME NativeAudioSchannelPipeTests COMMAND NativeAudioSchannelPipeTests)
        set_tests_properties(NativeAudioSchannelPipeTests PROPERTIES TIMEOUT 90 SKIP_RETURN_CODE 77)
        add_test(NAME NativeAudioSchannelAccountingTests COMMAND NativeAudioSchannelPipeTests --completion-accounting-only)
        set_tests_properties(NativeAudioSchannelAccountingTests PROPERTIES TIMEOUT 30)
    endif()
    return()
endif()

if(VASIO_BUILD_NATIVE_TRANSPORT_TESTS_ONLY)
    if(NOT WIN32)
        message(FATAL_ERROR "Native transport OS boundary requires Windows")
    endif()
    enable_testing()
    add_executable(NativeAudioBrokerProtocolTests tests/native_audio_broker_protocol_tests.cpp)
    target_include_directories(NativeAudioBrokerProtocolTests PRIVATE include native-windows-audio/include)
    if(MSVC)
        target_compile_options(NativeAudioBrokerProtocolTests PRIVATE /W4 /WX /EHsc)
    endif()
    add_test(NAME NativeAudioBrokerProtocolTests COMMAND NativeAudioBrokerProtocolTests)
    set_tests_properties(NativeAudioBrokerProtocolTests PROPERTIES TIMEOUT 30)
    add_executable(NativeAudioTransportTests tests/native_audio_transport_tests.cpp src/native_audio_transport_win32.cpp)
    target_include_directories(NativeAudioTransportTests PRIVATE include native-windows-audio/include)
    if(MSVC)
        target_compile_options(NativeAudioTransportTests PRIVATE /W4 /WX /EHsc)
    endif()
    add_test(NAME NativeAudioTransportTests COMMAND NativeAudioTransportTests)
    set_tests_properties(NativeAudioTransportTests PROPERTIES TIMEOUT 30)
    add_executable(NativeAudioBackendTests tests/native_audio_backend_tests.cpp
        src/native_audio_backend.cpp src/drift_resampler.cpp)
    target_include_directories(NativeAudioBackendTests PRIVATE include src native-windows-audio/include)
    if(MSVC)
        # SPSC cursor cache-line padding is intentional.
        target_compile_options(NativeAudioBackendTests PRIVATE /W4 /WX /wd4324 /EHsc)
    endif()
    add_test(NAME NativeAudioBackendTests COMMAND NativeAudioBackendTests)
    set_tests_properties(NativeAudioBackendTests PROPERTIES TIMEOUT 180)
    add_executable(NativeAudioManagerTests tests/native_audio_manager_tests.cpp
        src/native_audio_manager.cpp src/native_audio_backend.cpp src/drift_resampler.cpp)
    target_include_directories(NativeAudioManagerTests PRIVATE include src native-windows-audio/include)
    if(MSVC)
        target_compile_options(NativeAudioManagerTests PRIVATE /W4 /WX /wd4324 /EHsc)
    endif()
    add_test(NAME NativeAudioManagerTests COMMAND NativeAudioManagerTests)
    set_tests_properties(NativeAudioManagerTests PROPERTIES TIMEOUT 30)
    add_executable(NativeAudioRoutingTests tests/native_audio_routing_tests.cpp
        src/audio_routing_runtime.cpp src/routing_graph.cpp src/audio_transport.cpp)
    target_include_directories(NativeAudioRoutingTests PRIVATE include src)
    target_link_libraries(NativeAudioRoutingTests PRIVATE ole32)
    if(MSVC)
        target_compile_options(NativeAudioRoutingTests PRIVATE /EHsc)
    endif()
    add_test(NAME NativeAudioRoutingTests COMMAND NativeAudioRoutingTests)
    set_tests_properties(NativeAudioRoutingTests PROPERTIES TIMEOUT 30)
    set(NATIVE_LAB_SOURCES src/native_audio_backend.cpp src/software_clock_host.cpp
        src/drift_resampler.cpp src/audio_routing_runtime.cpp src/routing_graph.cpp
        src/audio_transport.cpp src/vasio_client_manager.cpp)
    add_executable(NativeAudioLabSessionTests tests/native_audio_lab_session_tests.cpp ${NATIVE_LAB_SOURCES})
    add_executable(NativeAudioLabProbe tests/native_audio_lab_probe.cpp
        src/native_audio_transport_win32.cpp ${NATIVE_LAB_SOURCES})
    foreach(target NativeAudioLabSessionTests NativeAudioLabProbe)
        target_include_directories(${target} PRIVATE include src native-windows-audio/include)
        target_link_libraries(${target} PRIVATE ole32 user32 avrt winmm)
        if(MSVC)
            target_compile_options(${target} PRIVATE /EHsc)
        endif()
    endforeach()
    add_test(NAME NativeAudioLabSessionTests COMMAND NativeAudioLabSessionTests)
    add_test(NAME NativeAudioLabProbeHelp COMMAND NativeAudioLabProbe --help)
    add_test(NAME NativeAudioLabProbeFake COMMAND NativeAudioLabProbe --fake --seconds 2)
    set_tests_properties(NativeAudioLabSessionTests NativeAudioLabProbeHelp NativeAudioLabProbeFake PROPERTIES TIMEOUT 30)
    return()
endif()

if(VASIO_BUILD_PURE_TESTS)
    enable_testing()
    find_package(Threads REQUIRED)
    add_executable(SpscAudioRingTests tests/spsc_audio_ring_tests.cpp)
    target_include_directories(SpscAudioRingTests PRIVATE ${CMAKE_SOURCE_DIR}/src)
    target_link_libraries(SpscAudioRingTests PRIVATE Threads::Threads)
    add_test(NAME SpscAudioRingTests COMMAND SpscAudioRingTests)
    set_tests_properties(SpscAudioRingTests PROPERTIES TIMEOUT 30)
    add_executable(MeterTapTests tests/meter_tap_tests.cpp)
    target_include_directories(MeterTapTests PRIVATE ${CMAKE_SOURCE_DIR}/include)
    target_link_libraries(MeterTapTests PRIVATE Threads::Threads)
    add_test(NAME MeterTapTests COMMAND MeterTapTests)
    set_tests_properties(MeterTapTests PROPERTIES TIMEOUT 30)
    add_executable(DriftResamplerTests tests/drift_resampler_tests.cpp src/drift_resampler.cpp)
    target_include_directories(DriftResamplerTests PRIVATE ${CMAKE_SOURCE_DIR}/src)
    add_test(NAME DriftResamplerTests COMMAND DriftResamplerTests)
    set_tests_properties(DriftResamplerTests PROPERTIES TIMEOUT 60)
    add_executable(VasioBenchStatsTests tests/vasio_bench_stats_tests.cpp)
    target_include_directories(VasioBenchStatsTests PRIVATE ${CMAKE_SOURCE_DIR}/vendor
        ${CMAKE_SOURCE_DIR}/tools/vasio-bench ${CMAKE_SOURCE_DIR}/tools/vasio-probe)
    add_test(NAME VasioBenchStatsTests COMMAND VasioBenchStatsTests)
    set_tests_properties(VasioBenchStatsTests PROPERTIES TIMEOUT 30)
    add_executable(WasapiOutputTests tests/wasapi_output_tests.cpp)
    target_include_directories(WasapiOutputTests PRIVATE ${CMAKE_SOURCE_DIR}/include)
    add_test(NAME WasapiOutputTests COMMAND WasapiOutputTests)
    add_executable(WasapiBridgeIoTests tests/wasapi_bridge_io_tests.cpp)
    target_include_directories(WasapiBridgeIoTests PRIVATE ${CMAKE_SOURCE_DIR}/include ${CMAKE_SOURCE_DIR}/src)
    add_test(NAME WasapiBridgeIoTests COMMAND WasapiBridgeIoTests)
    set_tests_properties(WasapiBridgeIoTests PROPERTIES TIMEOUT 30)
    add_executable(WasapiSampleConversionTests tests/wasapi_sample_conversion_tests.cpp src/wasapi_sample_conversion.cpp)
    target_include_directories(WasapiSampleConversionTests PRIVATE ${CMAKE_SOURCE_DIR}/include)
    add_test(NAME WasapiSampleConversionTests COMMAND WasapiSampleConversionTests)
    set_tests_properties(WasapiSampleConversionTests PROPERTIES TIMEOUT 30)
    if(MSVC)
        target_compile_options(SpscAudioRingTests PRIVATE /EHsc)
        target_compile_options(DriftResamplerTests PRIVATE /EHsc)
        target_compile_options(WasapiBridgeIoTests PRIVATE /EHsc)
        target_compile_options(WasapiSampleConversionTests PRIVATE /EHsc)
    endif()
    return()
endif()

if(VASIO_BUILD_DRIVERS)
    include(${CMAKE_CURRENT_SOURCE_DIR}/cmake/CMakeLists_VASIO_Drivers.txt)
    return()
endif()

# Repertoires
set(ASIO_SDK_PATH "${CMAKE_SOURCE_DIR}/asiosdk" CACHE PATH "Chemin vers ASIO SDK")
set(SRC_DIR "${CMAKE_SOURCE_DIR}/src")
set(INCLUDE_DIR "${CMAKE_SOURCE_DIR}/include")

# Headers ASIO SDK
if(NOT EXISTS "${ASIO_SDK_PATH}/common/asio.h")
    message(WARNING "ASIO SDK non trouve a ${ASIO_SDK_PATH}")
    message(FATAL_ERROR "Telechargez ASIO SDK depuis https://www.steinberg.net/asiosdk")
endif()

include_directories(${INCLUDE_DIR})
include_directories(${ASIO_SDK_PATH}/common)
include_directories(${ASIO_SDK_PATH}/host)
include_directories(${ASIO_SDK_PATH}/host/pc)

# Sources
set(SOURCES
    ${SRC_DIR}/main.cpp
    ${SRC_DIR}/control_api_server.cpp
    ${SRC_DIR}/pwar_client_supervisor.cpp
    ${SRC_DIR}/audio_transport.cpp
    ${SRC_DIR}/audio_transport_status_reader.cpp
    ${SRC_DIR}/physical_asio_host.cpp
    ${SRC_DIR}/vasio_client_manager.cpp
    ${SRC_DIR}/asio_sample_conversion.cpp
    ${SRC_DIR}/audio_routing_runtime.cpp
    ${SRC_DIR}/routing_graph.cpp
    ${SRC_DIR}/audio_controller.cpp
    ${SRC_DIR}/audio_configuration_store.cpp
    ${SRC_DIR}/profile_graph_store.cpp
    ${SRC_DIR}/profile_graph_apply.cpp
    ${SRC_DIR}/engine_diagnostics.cpp
    ${SRC_DIR}/engine_version.rc
)
# Windows-specific
if(WIN32)
    string(TOLOWER "${TIMOX_PWAR_CLIENT_SHA256}" pwar_supervisor_sha256)
    set_source_files_properties(${SRC_DIR}/pwar_client_supervisor.cpp PROPERTIES COMPILE_DEFINITIONS
        "TIMOX_PWAR_CLIENT_SHA256=\"${pwar_supervisor_sha256}\";TIMOX_PWAR_CLIENT_REVISION=\"${TIMOX_PWAR_CLIENT_REVISION}\"")
    # Kernel IOCTL ownership belongs to the future broker service. This library
    # is not linked into TimoxVirtualAsioEngine or TimoxVasio.dll.
    add_library(NativeAudioWindowsDriverTransport STATIC ${SRC_DIR}/native_audio_transport_win32.cpp)
    target_include_directories(NativeAudioWindowsDriverTransport PUBLIC ${INCLUDE_DIR}
        ${CMAKE_SOURCE_DIR}/native-windows-audio/include)
    target_compile_definitions(NativeAudioWindowsDriverTransport PRIVATE NOMINMAX WIN32_LEAN_AND_MEAN)
    if(MSVC)
        target_compile_options(NativeAudioWindowsDriverTransport PRIVATE /W4 /WX /EHsc)
    endif()

    set(SOURCES ${SOURCES}
        ${ASIO_SDK_PATH}/host/pc/asiolist.cpp
        ${SRC_DIR}/native_audio_installed_transport_win32.cpp
        ${SRC_DIR}/native_audio_broker_transport.cpp
        ${SRC_DIR}/native_audio_socket_channel_win32.cpp
        ${CMAKE_SOURCE_DIR}/native-windows-audio/broker/unix_socket_stream_win32.cpp
        ${CMAKE_SOURCE_DIR}/native-windows-audio/broker/channel_binding.cpp
        ${CMAKE_SOURCE_DIR}/native-windows-audio/broker/pipe_identity_win32.cpp
        ${CMAKE_SOURCE_DIR}/native-windows-audio/broker/schannel_stream_win32.cpp
        ${CMAKE_SOURCE_DIR}/native-windows-audio/broker/socket_discovery.cpp
        ${CMAKE_SOURCE_DIR}/native-windows-audio/broker/socket_discovery_win32.cpp
        ${CMAKE_SOURCE_DIR}/native-windows-audio/broker/socket_discovery_root_win32.cpp
        ${SRC_DIR}/usbip_audio_device.cpp
        ${SRC_DIR}/virtual_sound_card.cpp
        ${SRC_DIR}/usbip_native_transport.cpp
    )

    add_executable(TimoxVirtualAsioEngine ${SOURCES})
    set(MIDI_SOURCE_DIR "${CMAKE_SOURCE_DIR}/src")
    add_library(TimoxMidiPatchbay STATIC
        "${MIDI_SOURCE_DIR}/audio_timebase.cpp"
        "${MIDI_SOURCE_DIR}/midi_patchbay.cpp"
        "${MIDI_SOURCE_DIR}/midi_routing_graph.cpp")
    target_include_directories(TimoxMidiPatchbay PUBLIC "${CMAKE_SOURCE_DIR}/include"
        PRIVATE "${CMAKE_SOURCE_DIR}/vendor")
    target_compile_definitions(TimoxVirtualAsioEngine PRIVATE TIMOX_ENGINE_AUDIO_CLOCK)
    if(NOT TIMOX_ENABLE_WINDOWS_MIDI_SERVICES)
        target_sources(TimoxVirtualAsioEngine PRIVATE src/audio_timebase.cpp)
    endif()
    if(TIMOX_ENABLE_LINK OR TIMOX_ENABLE_WINDOWS_MIDI_SERVICES)
        include(cmake/MidiLink.cmake)
        add_subdirectory(link-audio)
        add_dependencies(TimoxVirtualAsioEngine TimoxLinkClient)
        set(link_audio_pin "${CMAKE_CURRENT_BINARY_DIR}/generated/link_audio_client_pin.h")
        add_custom_command(OUTPUT "${link_audio_pin}" COMMAND "${CMAKE_COMMAND}"
            "-DEXE=$<TARGET_FILE:TimoxLinkClient>" "-DOUT=${link_audio_pin}"
            -P "${CMAKE_SOURCE_DIR}/cmake/ClientPin.cmake"
            DEPENDS TimoxLinkClient cmake/ClientPin.cmake VERBATIM)
        add_library(TimoxLinkAudioHost STATIC src/link_audio_host.cpp)
        target_include_directories(TimoxLinkAudioHost PUBLIC include vendor)
        target_compile_features(TimoxLinkAudioHost PUBLIC cxx_std_17)
        target_compile_definitions(TimoxLinkAudioHost PRIVATE NOMINMAX WIN32_LEAN_AND_MEAN)
        target_link_libraries(TimoxLinkAudioHost PUBLIC bcrypt)
        target_sources(TimoxVirtualAsioEngine PRIVATE "${link_audio_pin}")
        target_include_directories(TimoxVirtualAsioEngine PRIVATE "${CMAKE_CURRENT_BINARY_DIR}/generated")
        target_link_libraries(TimoxVirtualAsioEngine PRIVATE TimoxLinkAudioHost)
        add_library(TimoxLink STATIC src/link_control.cpp)
        target_compile_features(TimoxLink PRIVATE cxx_std_20)
        target_include_directories(TimoxLink PUBLIC include PRIVATE vendor)
        timox_enable_link(TimoxLink)
        target_link_libraries(TimoxVirtualAsioEngine PRIVATE TimoxLink)
        target_compile_definitions(TimoxVirtualAsioEngine PRIVATE TIMOX_STANDALONE_LINK)
    endif()
    if(TIMOX_ENABLE_WINDOWS_MIDI_SERVICES)
        target_link_libraries(TimoxMidiPatchbay PUBLIC TimoxLink)
        timox_enable_link(TimoxMidiPatchbay)
        include(cmake/WindowsMidiServices.cmake)
        if(TIMOX_MIDI_COMPANION)
            add_executable(TimoxMidiModule src/midi_module_main.cpp src/engine_diagnostics.cpp
                src/windows_midi_services_backend.cpp)
            set_target_properties(TimoxMidiModule PROPERTIES RUNTIME_OUTPUT_DIRECTORY "${CMAKE_BINARY_DIR}/$<CONFIG>/midi")
            target_compile_definitions(TimoxMidiModule PRIVATE NOMINMAX TIMOX_MIDI_GROUPS)
            target_include_directories(TimoxMidiModule PRIVATE vendor vendor/cpp-httplib)
            target_link_libraries(TimoxMidiModule PRIVATE TimoxMidiPatchbay ws2_32 ole32 winmm)
            timox_configure_windows_midi(TimoxMidiModule "${MIDI_SOURCE_DIR}/windows_midi_services_backend.cpp")
            set(pins "${CMAKE_CURRENT_BINARY_DIR}/generated/midi_pins.h")
            add_custom_command(OUTPUT "${pins}" COMMAND "${CMAKE_COMMAND}"
                "-DDIR=$<TARGET_FILE_DIR:TimoxMidiModule>" "-DOUT=${pins}"
                -P "${CMAKE_SOURCE_DIR}/cmake/MidiPins.cmake"
                DEPENDS TimoxMidiModule cmake/MidiPins.cmake VERBATIM)
            add_library(TimoxMidiHost STATIC src/midi_module_host.cpp src/audio_timebase.cpp "${pins}")
            target_include_directories(TimoxMidiHost PUBLIC include PRIVATE "${CMAKE_CURRENT_BINARY_DIR}/generated")
            target_link_libraries(TimoxMidiHost PUBLIC bcrypt)
            target_compile_definitions(TimoxVirtualAsioEngine PRIVATE TIMOX_MIDI_COMPANION)
            target_link_libraries(TimoxVirtualAsioEngine PRIVATE TimoxMidiHost)
            add_executable(MidiModuleTests tests/midi_module_tests.cpp)
            target_link_libraries(MidiModuleTests PRIVATE TimoxMidiHost)
        else()
            target_sources(TimoxVirtualAsioEngine PRIVATE "${MIDI_SOURCE_DIR}/windows_midi_services_backend.cpp")
            target_link_libraries(TimoxVirtualAsioEngine PRIVATE TimoxMidiPatchbay)
            target_compile_definitions(TimoxVirtualAsioEngine PRIVATE TIMOX_ENGINE_MIDI)
            timox_configure_windows_midi(TimoxVirtualAsioEngine "${MIDI_SOURCE_DIR}/windows_midi_services_backend.cpp")
        endif()
    else()
        include(cmake/WindowsMidiServices.cmake)
    endif()

    add_executable(MidiRoutingGraphTests tests/midi_routing_graph_tests.cpp)
    add_executable(MidiPatchbayTests tests/midi_patchbay_tests.cpp)
    target_compile_features(TimoxMidiPatchbay PRIVATE cxx_std_20)
    target_compile_features(MidiPatchbayTests PRIVATE cxx_std_20)
    target_compile_definitions(MidiPatchbayTests PRIVATE TIMOX_FANOUT_TEST)
    target_include_directories(MidiPatchbayTests PRIVATE "${CMAKE_SOURCE_DIR}/vendor")
    if(TIMOX_ENABLE_WINDOWS_MIDI_SERVICES)
        target_compile_definitions(MidiPatchbayTests PRIVATE TIMOX_TEST_MIDI_LINK)
    endif()
    add_executable(AudioTimebaseTests tests/audio_timebase_tests.cpp)
    enable_testing()
    foreach(midi_test MidiRoutingGraphTests MidiPatchbayTests AudioTimebaseTests)
        target_link_libraries(${midi_test} PRIVATE TimoxMidiPatchbay)
        add_test(NAME ${midi_test} COMMAND ${midi_test})
    endforeach()
    add_executable(TimoxSsl12Module
        ${SRC_DIR}/ssl12_module_main.cpp
        ${SRC_DIR}/ssl12_module_api.cpp
        ${SRC_DIR}/ssl12_control.cpp
        ${SRC_DIR}/ssl12_protocol.cpp
        ${SRC_DIR}/ssl12_transport_win32.cpp)
    target_include_directories(TimoxSsl12Module PRIVATE
        ${INCLUDE_DIR}
        ${CMAKE_SOURCE_DIR}/vendor
        ${CMAKE_SOURCE_DIR}/vendor/cpp-httplib)
    target_compile_definitions(TimoxSsl12Module PRIVATE NOMINMAX)
    target_link_libraries(TimoxSsl12Module PRIVATE ws2_32)
    if(MSVC)
        target_compile_options(TimoxVirtualAsioEngine PRIVATE /EHsc)
        target_compile_options(TimoxSsl12Module PRIVATE /EHsc)
    endif()
    add_executable(Ssl12ProtocolTests tests/ssl12_protocol_tests.cpp src/ssl12_protocol.cpp)
    target_include_directories(Ssl12ProtocolTests PRIVATE ${INCLUDE_DIR})
    if(MSVC)
        target_compile_options(Ssl12ProtocolTests PRIVATE /EHsc)
    endif()
    add_test(NAME Ssl12ProtocolTests COMMAND Ssl12ProtocolTests)
    add_executable(Ssl12ControlTests tests/ssl12_control_tests.cpp src/ssl12_control.cpp
        src/ssl12_protocol.cpp src/ssl12_transport_win32.cpp)
    target_include_directories(Ssl12ControlTests PRIVATE ${INCLUDE_DIR} ${SRC_DIR} ${CMAKE_SOURCE_DIR}/vendor)
    target_compile_definitions(Ssl12ControlTests PRIVATE NOMINMAX)
    if(MSVC)
        target_compile_options(Ssl12ControlTests PRIVATE /EHsc)
    endif()
    add_test(NAME Ssl12ControlTests COMMAND Ssl12ControlTests)
    set_tests_properties(Ssl12ControlTests PROPERTIES TIMEOUT 10)
    add_executable(EngineInstanceGuardTests tests/engine_instance_guard_tests.cpp)
    target_include_directories(EngineInstanceGuardTests PRIVATE ${SRC_DIR})
    add_executable(PwarConfigurationStoreTests tests/pwar_configuration_store_tests.cpp)
    add_executable(AsioErrorTests tests/asio_error_tests.cpp)
    target_include_directories(AsioErrorTests PRIVATE ${SRC_DIR})
    target_include_directories(PwarConfigurationStoreTests PRIVATE ${SRC_DIR})
    add_executable(PwarStartRequestTests tests/pwar_start_request_tests.cpp)
    target_include_directories(PwarStartRequestTests PRIVATE ${SRC_DIR} ${INCLUDE_DIR} ${CMAKE_SOURCE_DIR}/vendor)
    add_test(NAME PwarStartRequestTests COMMAND PwarStartRequestTests)

    add_executable(SoftwareClockHostTests
        tests/software_clock_host_tests.cpp
        src/software_clock_host.cpp)
    target_include_directories(SoftwareClockHostTests PRIVATE ${INCLUDE_DIR})
    target_link_libraries(SoftwareClockHostTests PRIVATE avrt)

    add_executable(WasapiDeviceEnumeratorTests
        tests/wasapi_device_enumerator_tests.cpp
        src/wasapi_device_enumerator.cpp)
    target_include_directories(WasapiDeviceEnumeratorTests PRIVATE ${INCLUDE_DIR})
    target_link_libraries(WasapiDeviceEnumeratorTests PRIVATE ole32 propsys uuid)
    add_executable(WasapiDeviceNotificationsTests tests/wasapi_device_notifications_tests.cpp
        src/wasapi_device_notifications.cpp)
    target_include_directories(WasapiDeviceNotificationsTests PRIVATE ${INCLUDE_DIR})
    target_link_libraries(WasapiDeviceNotificationsTests PRIVATE ole32 uuid)
    if(MSVC)
        target_compile_options(WasapiDeviceNotificationsTests PRIVATE /W4 /WX /EHsc)
    endif()

    add_executable(WasapiBackendTests tests/wasapi_backend_tests.cpp
        src/wasapi_backend.cpp src/wasapi_device_enumerator.cpp)
    target_include_directories(WasapiBackendTests PRIVATE ${INCLUDE_DIR})
    target_compile_definitions(WasapiBackendTests PRIVATE NOMINMAX)
    target_link_libraries(WasapiBackendTests PRIVATE mmdevapi ole32 propsys uuid)

    add_executable(WasapiBridgeTests tests/wasapi_bridge_tests.cpp
        src/wasapi_bridge.cpp src/wasapi_sample_conversion.cpp src/drift_resampler.cpp
        src/wasapi_backend.cpp src/wasapi_device_enumerator.cpp)
    target_include_directories(WasapiBridgeTests PRIVATE ${INCLUDE_DIR} ${SRC_DIR})
    target_compile_definitions(WasapiBridgeTests PRIVATE NOMINMAX)
    target_link_libraries(WasapiBridgeTests PRIVATE avrt mmdevapi ole32 propsys uuid)

    add_executable(WasapiBridgeProbe tests/wasapi_bridge_probe.cpp
        src/wasapi_bridge.cpp src/wasapi_sample_conversion.cpp src/drift_resampler.cpp
        src/wasapi_backend.cpp src/wasapi_device_enumerator.cpp src/software_clock_host.cpp)
    target_include_directories(WasapiBridgeProbe PRIVATE ${INCLUDE_DIR} ${SRC_DIR})
    target_compile_definitions(WasapiBridgeProbe PRIVATE NOMINMAX)
    target_link_libraries(WasapiBridgeProbe PRIVATE avrt mmdevapi ole32 propsys uuid)

    # Opt-in hosts load the real virtual ASIO DLL; they never emulate its transport.
    add_executable(AsioEngineSignalProbe tests/asio_engine_signal_probe.cpp)
    target_include_directories(AsioEngineSignalProbe PRIVATE ${CMAKE_SOURCE_DIR}/asiosdk/common)
    target_link_libraries(AsioEngineSignalProbe PRIVATE ole32)

    add_executable(WasapiOutputTests tests/wasapi_output_tests.cpp)
    target_include_directories(WasapiOutputTests PRIVATE ${CMAKE_SOURCE_DIR}/include)
    add_test(NAME WasapiOutputTests COMMAND WasapiOutputTests)
    add_executable(WasapiBridgeIoTests tests/wasapi_bridge_io_tests.cpp)
    target_include_directories(WasapiBridgeIoTests PRIVATE ${INCLUDE_DIR} ${SRC_DIR})

    add_executable(WasapiSampleConversionTests tests/wasapi_sample_conversion_tests.cpp src/wasapi_sample_conversion.cpp)
    target_include_directories(WasapiSampleConversionTests PRIVATE ${INCLUDE_DIR})

    add_executable(SpscAudioRingTests tests/spsc_audio_ring_tests.cpp)
    target_include_directories(SpscAudioRingTests PRIVATE ${SRC_DIR})

    add_executable(MeterTapTests tests/meter_tap_tests.cpp)
    target_include_directories(MeterTapTests PRIVATE ${CMAKE_SOURCE_DIR}/include)
    add_test(NAME MeterTapTests COMMAND MeterTapTests)
    set_tests_properties(MeterTapTests PROPERTIES TIMEOUT 30)
    add_executable(DriftResamplerTests tests/drift_resampler_tests.cpp src/drift_resampler.cpp)
    target_include_directories(DriftResamplerTests PRIVATE ${SRC_DIR})

    add_executable(SoftwareClockRoutingTests
        tests/software_clock_routing_tests.cpp
        src/software_clock_host.cpp
        src/audio_routing_runtime.cpp
        src/routing_graph.cpp
        src/audio_transport.cpp)
    target_include_directories(SoftwareClockRoutingTests PRIVATE ${INCLUDE_DIR} ${SRC_DIR})
    target_link_libraries(SoftwareClockRoutingTests PRIVATE avrt ole32)

    target_include_directories(TimoxVirtualAsioEngine PRIVATE
        ${CMAKE_SOURCE_DIR}/vendor/cpp-httplib
        ${CMAKE_SOURCE_DIR}/vendor
    )
    target_compile_definitions(TimoxVirtualAsioEngine PRIVATE CPPHTTPLIB_WEBSOCKET_MAX_PAYLOAD_LENGTH=1048576
        TIMOX_ENGINE_VIRTUAL_SOUND_CARD)

    if(VASIO_ENABLE_CRASH_DUMP)
        target_compile_definitions(TimoxVirtualAsioEngine PRIVATE VASIO_ENABLE_CRASH_DUMP=1)
    endif()

    target_link_libraries(TimoxVirtualAsioEngine PRIVATE
        ole32
        oleaut32
        mmdevapi
        winmm
        user32
        ws2_32
        secur32
        crypt32
        ncrypt
        bcrypt
        advapi32
        ntdll
        shell32
    )
    target_include_directories(TimoxVirtualAsioEngine PRIVATE
        ${CMAKE_SOURCE_DIR}/native-windows-audio/include
        ${CMAKE_SOURCE_DIR}/native-windows-audio/broker
    )
    target_compile_definitions(TimoxVirtualAsioEngine PRIVATE SECURITY_WIN32)
    if(VASIO_ENABLE_CRASH_DUMP)
        target_link_libraries(TimoxVirtualAsioEngine PRIVATE dbghelp)
    endif()

    add_executable(AudioTransportProbe
        ${CMAKE_SOURCE_DIR}/tests/audio_transport_probe.cpp
        ${SRC_DIR}/audio_transport.cpp
        ${SRC_DIR}/audio_transport_status_reader.cpp
    )
    target_include_directories(AudioTransportProbe PRIVATE ${INCLUDE_DIR})
    target_link_libraries(AudioTransportProbe PRIVATE ole32)

    add_executable(vasio-status
        ${CMAKE_SOURCE_DIR}/tools/vasio-status/main.cpp
        ${SRC_DIR}/audio_transport_status_reader.cpp
    )
    target_include_directories(vasio-status PRIVATE ${INCLUDE_DIR}
        ${CMAKE_SOURCE_DIR}/vendor ${CMAKE_SOURCE_DIR}/vendor/cpp-httplib)
    target_compile_options(vasio-status PRIVATE /EHsc)
    target_link_libraries(vasio-status PRIVATE ws2_32)

    add_executable(PhysicalAsioProbe
        ${CMAKE_SOURCE_DIR}/tests/physical_asio_probe.cpp
        ${SRC_DIR}/physical_asio_host.cpp
        ${SRC_DIR}/asio_sample_conversion.cpp
        ${ASIO_SDK_PATH}/host/pc/asiolist.cpp
    )
    target_include_directories(PhysicalAsioProbe PRIVATE
        ${INCLUDE_DIR}
        ${ASIO_SDK_PATH}/common
        ${ASIO_SDK_PATH}/host/pc
    )
    target_link_libraries(PhysicalAsioProbe PRIVATE ole32)

    if(CMAKE_SIZEOF_VOID_P EQUAL 8)
        add_executable(vasio-clock-compare
            ${CMAKE_SOURCE_DIR}/tools/vasio-doctor/clock_compare.cpp)
        target_include_directories(vasio-clock-compare PRIVATE
            ${CMAKE_SOURCE_DIR}/vendor
            ${CMAKE_SOURCE_DIR}/tools/vasio-probe)
        target_compile_options(vasio-clock-compare PRIVATE /EHsc)

        add_executable(vasio-usb-descriptors
            ${CMAKE_SOURCE_DIR}/tools/vasio-doctor/usb_audio_descriptors.cpp)
        target_include_directories(vasio-usb-descriptors PRIVATE ${CMAKE_SOURCE_DIR}/vendor)
        target_compile_options(vasio-usb-descriptors PRIVATE /EHsc)
        target_link_libraries(vasio-usb-descriptors PRIVATE setupapi)

        set(VASIO_PROBE_ASIO_LIST "${ASIO_SDK_PATH}/host/pc/asiolist.cpp")
        if(EXISTS "${ASIO_SDK_PATH}/host/pc/patched_asiolist.cpp")
            set(VASIO_PROBE_ASIO_LIST "${ASIO_SDK_PATH}/host/pc/patched_asiolist.cpp")
        endif()
        add_executable(ssl-rtl EXCLUDE_FROM_ALL tools/vasio-probe/rtl.cpp src/asio_sample_conversion.cpp ${VASIO_PROBE_ASIO_LIST})
        target_include_directories(ssl-rtl PRIVATE include vendor vendor/cpp-httplib tools/vasio-bench)
        target_compile_definitions(ssl-rtl PRIVATE NOMINMAX)
        target_compile_options(ssl-rtl PRIVATE /EHsc /utf-8)
        target_link_libraries(ssl-rtl PRIVATE ws2_32 crypt32 user32 ole32 advapi32)
        add_executable(vasio-probe
            ${CMAKE_SOURCE_DIR}/tools/vasio-probe/main.cpp
            ${CMAKE_SOURCE_DIR}/tools/vasio-probe/lifecycle.cpp
            ${CMAKE_SOURCE_DIR}/tools/vasio-probe/cadence.cpp
            ${CMAKE_SOURCE_DIR}/tools/vasio-probe/loopback.cpp
            ${VASIO_PROBE_ASIO_LIST}
        )
        target_include_directories(vasio-probe PRIVATE
            ${ASIO_SDK_PATH}/common
            ${ASIO_SDK_PATH}/host/pc
            ${CMAKE_SOURCE_DIR}/vendor
            ${CMAKE_SOURCE_DIR}/tools/vasio-probe
        )
        target_compile_options(vasio-probe PRIVATE /EHsc)
        target_link_libraries(vasio-probe PRIVATE ole32 user32 advapi32 psapi)
        # One-shot latency and performance benchmark of the TimoxVasio driver.
        add_executable(vasio-bench
            ${CMAKE_SOURCE_DIR}/tools/vasio-bench/main.cpp
            ${VASIO_PROBE_ASIO_LIST}
        )
        target_include_directories(vasio-bench PRIVATE
            ${ASIO_SDK_PATH}/common
            ${ASIO_SDK_PATH}/host/pc
            ${CMAKE_SOURCE_DIR}/vendor
            ${CMAKE_SOURCE_DIR}/vendor/cpp-httplib
            ${CMAKE_SOURCE_DIR}/tools/vasio-bench
            ${CMAKE_SOURCE_DIR}/tools/vasio-probe
        )
        target_compile_definitions(vasio-bench PRIVATE NOMINMAX)
        target_compile_options(vasio-bench PRIVATE /EHsc /utf-8)
        target_link_libraries(vasio-bench PRIVATE ole32 user32 advapi32 ws2_32 crypt32 powrprof)
        add_executable(VasioBenchStatsTests tests/vasio_bench_stats_tests.cpp)
        target_include_directories(VasioBenchStatsTests PRIVATE
            ${CMAKE_SOURCE_DIR}/vendor
            ${CMAKE_SOURCE_DIR}/tools/vasio-bench
            ${CMAKE_SOURCE_DIR}/tools/vasio-probe)
        target_compile_options(VasioBenchStatsTests PRIVATE /EHsc /utf-8)
        add_executable(VasioProbeRingTests tests/vasio_probe_ring_tests.cpp)
        target_include_directories(VasioProbeRingTests PRIVATE ${CMAKE_SOURCE_DIR}/tools/vasio-probe)
        add_executable(VasioCadenceStatsTests tests/vasio_cadence_stats_tests.cpp)
        target_include_directories(VasioCadenceStatsTests PRIVATE ${CMAKE_SOURCE_DIR}/tools/vasio-probe)
        add_executable(VasioLoopbackPatternTests tests/vasio_loopback_pattern_tests.cpp)
        target_include_directories(VasioLoopbackPatternTests PRIVATE ${CMAKE_SOURCE_DIR}/tools/vasio-probe)
        add_executable(VasioLifecycleCycleSinkTests tests/vasio_lifecycle_cycle_sink_tests.cpp)
        target_include_directories(VasioLifecycleCycleSinkTests PRIVATE
            ${CMAKE_SOURCE_DIR}/vendor
            ${CMAKE_SOURCE_DIR}/tools/vasio-probe)
        target_compile_options(VasioLifecycleCycleSinkTests PRIVATE /EHsc)
    endif()

    add_executable(AsioBufferHealthTests tests/asio_buffer_health_tests.cpp)
    target_include_directories(AsioBufferHealthTests PRIVATE ${INCLUDE_DIR})

    add_executable(AsioSampleConversionTests
        ${CMAKE_SOURCE_DIR}/tests/asio_sample_conversion_tests.cpp
        ${SRC_DIR}/asio_sample_conversion.cpp
    )
    target_include_directories(AsioSampleConversionTests PRIVATE
        ${INCLUDE_DIR}
        ${ASIO_SDK_PATH}/common
    )

    add_executable(AsioSampleConversionBlockTests
        ${CMAKE_SOURCE_DIR}/tests/asio_sample_conversion_block_tests.cpp
        ${SRC_DIR}/asio_sample_conversion.cpp
    )
    target_include_directories(AsioSampleConversionBlockTests PRIVATE
        ${INCLUDE_DIR}
        ${ASIO_SDK_PATH}/common
    )

    add_executable(RoutingGraphTests
        ${CMAKE_SOURCE_DIR}/tests/routing_graph_tests.cpp
        ${SRC_DIR}/routing_graph.cpp
    )
    target_include_directories(RoutingGraphTests PRIVATE ${INCLUDE_DIR})

    add_executable(RoutingGraphBenchmark
        ${CMAKE_SOURCE_DIR}/tests/routing_graph_benchmark.cpp
        ${SRC_DIR}/routing_graph.cpp
    )
    target_include_directories(RoutingGraphBenchmark PRIVATE ${INCLUDE_DIR})

    add_executable(AudioRoutingRuntimeTests
        ${CMAKE_SOURCE_DIR}/tests/audio_routing_runtime_tests.cpp
        ${SRC_DIR}/audio_routing_runtime.cpp
        ${SRC_DIR}/routing_graph.cpp
        ${SRC_DIR}/audio_transport.cpp
    )
    target_include_directories(AudioRoutingRuntimeTests PRIVATE ${INCLUDE_DIR})
    target_link_libraries(AudioRoutingRuntimeTests PRIVATE ole32)

    add_executable(WasapiRoutingRuntimeTests tests/wasapi_routing_runtime_tests.cpp
        src/audio_routing_runtime.cpp src/routing_graph.cpp src/audio_transport.cpp)
    target_include_directories(WasapiRoutingRuntimeTests PRIVATE ${INCLUDE_DIR} ${SRC_DIR})
    target_link_libraries(WasapiRoutingRuntimeTests PRIVATE ole32)

    add_executable(AudioPathBenchmark
        tests/audio_path_benchmark.cpp
        ${SRC_DIR}/audio_routing_runtime.cpp
        ${SRC_DIR}/routing_graph.cpp
        ${SRC_DIR}/audio_transport.cpp
        ${SRC_DIR}/asio_sample_conversion.cpp)
    target_include_directories(AudioPathBenchmark PRIVATE ${INCLUDE_DIR} ${ASIO_SDK_PATH}/common)
    target_link_libraries(AudioPathBenchmark PRIVATE ole32)

    add_executable(PerformanceStageMeasurementsTests
        tests/performance_stage_measurements_tests.cpp)
    target_include_directories(PerformanceStageMeasurementsTests PRIVATE ${INCLUDE_DIR})

    add_executable(RealtimeCallbackSlotTests tests/realtime_callback_slot_tests.cpp)
    target_include_directories(RealtimeCallbackSlotTests PRIVATE ${INCLUDE_DIR})

    add_executable(AudioRoutingHotSwapTests
        tests/audio_routing_hot_swap_tests.cpp
        ${SRC_DIR}/audio_routing_runtime.cpp
        ${SRC_DIR}/routing_graph.cpp
        ${SRC_DIR}/audio_transport.cpp)
    target_include_directories(AudioRoutingHotSwapTests PRIVATE ${INCLUDE_DIR})
    target_link_libraries(AudioRoutingHotSwapTests PRIVATE ole32)

    add_executable(AudioConfigurationStoreTests
        ${CMAKE_SOURCE_DIR}/tests/audio_configuration_store_tests.cpp
        ${SRC_DIR}/audio_configuration_store.cpp
    )
    target_include_directories(AudioConfigurationStoreTests PRIVATE
        ${INCLUDE_DIR}
        ${SRC_DIR}
        ${CMAKE_SOURCE_DIR}/vendor
    )

    add_executable(PersistentRoutesTests
        ${CMAKE_SOURCE_DIR}/tests/persistent_routes_tests.cpp
        ${SRC_DIR}/audio_transport.cpp
    )
    target_include_directories(PersistentRoutesTests PRIVATE ${INCLUDE_DIR} ${SRC_DIR})
    target_link_libraries(PersistentRoutesTests PRIVATE ole32)

    add_executable(GraphHealthTests
        ${CMAKE_SOURCE_DIR}/tests/graph_health_tests.cpp
        ${SRC_DIR}/audio_transport.cpp
    )
    target_include_directories(GraphHealthTests PRIVATE ${INCLUDE_DIR} ${SRC_DIR})
    target_link_libraries(GraphHealthTests PRIVATE ole32)
    add_test(NAME GraphHealthTests COMMAND GraphHealthTests)

    add_executable(DeclaredCablesTests
        ${CMAKE_SOURCE_DIR}/tests/declared_cables_tests.cpp
        ${SRC_DIR}/audio_transport.cpp
    )
    target_include_directories(DeclaredCablesTests PRIVATE ${INCLUDE_DIR} ${SRC_DIR})
    target_link_libraries(DeclaredCablesTests PRIVATE ole32)
    add_test(NAME DeclaredCablesTests COMMAND DeclaredCablesTests)

    add_executable(GraphLoopsTests
        ${CMAKE_SOURCE_DIR}/tests/graph_loops_tests.cpp
        ${SRC_DIR}/audio_transport.cpp
    )
    target_include_directories(GraphLoopsTests PRIVATE ${INCLUDE_DIR} ${SRC_DIR})
    target_link_libraries(GraphLoopsTests PRIVATE ole32)
    add_test(NAME GraphLoopsTests COMMAND GraphLoopsTests)

    add_executable(ConnectionChurnTests
        ${CMAKE_SOURCE_DIR}/tests/connection_churn_tests.cpp
        ${SRC_DIR}/audio_transport.cpp
    )
    target_include_directories(ConnectionChurnTests PRIVATE ${INCLUDE_DIR} ${SRC_DIR})
    target_link_libraries(ConnectionChurnTests PRIVATE ole32)
    add_test(NAME ConnectionChurnTests COMMAND ConnectionChurnTests)

    add_executable(EngineDiagnosticsTests
        ${CMAKE_SOURCE_DIR}/tests/engine_diagnostics_tests.cpp
        ${SRC_DIR}/engine_diagnostics.cpp
    )
    target_include_directories(EngineDiagnosticsTests PRIVATE
        ${INCLUDE_DIR}
        ${SRC_DIR}
        ${CMAKE_SOURCE_DIR}/vendor
    )

    add_executable(ProfileGraphStoreTests
        ${CMAKE_SOURCE_DIR}/tests/profile_graph_store_tests.cpp
        ${SRC_DIR}/profile_graph_store.cpp
    )
    target_include_directories(ProfileGraphStoreTests PRIVATE
        ${INCLUDE_DIR}
        ${SRC_DIR}
        ${CMAKE_SOURCE_DIR}/vendor
    )
    add_test(NAME ProfileGraphStoreTests COMMAND ProfileGraphStoreTests)

    add_executable(AudioControllerPersistenceTests
        ${CMAKE_SOURCE_DIR}/tests/audio_controller_persistence_tests.cpp
        ${SRC_DIR}/audio_controller.cpp
        ${SRC_DIR}/audio_configuration_store.cpp
        ${SRC_DIR}/profile_graph_store.cpp
        ${SRC_DIR}/profile_graph_apply.cpp
        ${SRC_DIR}/physical_asio_host.cpp
        ${SRC_DIR}/asio_sample_conversion.cpp
        ${SRC_DIR}/audio_routing_runtime.cpp
        ${SRC_DIR}/routing_graph.cpp
        ${SRC_DIR}/audio_transport.cpp
        ${SRC_DIR}/vasio_client_manager.cpp
        ${ASIO_SDK_PATH}/host/pc/asiolist.cpp
    )
    target_include_directories(AudioControllerPersistenceTests PRIVATE
        ${INCLUDE_DIR}
        ${SRC_DIR}
        ${ASIO_SDK_PATH}/common
        ${ASIO_SDK_PATH}/host
        ${ASIO_SDK_PATH}/host/pc
        ${CMAKE_SOURCE_DIR}/vendor
    )
    target_link_libraries(AudioControllerPersistenceTests PRIVATE
        ole32 oleaut32 winmm user32
    )

    add_executable(LegacyProfileBackupsTests
        ${CMAKE_SOURCE_DIR}/tests/legacy_profile_backups_tests.cpp
        ${SRC_DIR}/audio_controller.cpp
        ${SRC_DIR}/audio_configuration_store.cpp
        ${SRC_DIR}/profile_graph_store.cpp
        ${SRC_DIR}/profile_graph_apply.cpp
        ${SRC_DIR}/physical_asio_host.cpp
        ${SRC_DIR}/asio_sample_conversion.cpp
        ${SRC_DIR}/audio_routing_runtime.cpp
        ${SRC_DIR}/routing_graph.cpp
        ${SRC_DIR}/audio_transport.cpp
        ${SRC_DIR}/vasio_client_manager.cpp
        ${ASIO_SDK_PATH}/host/pc/asiolist.cpp
    )
    target_include_directories(LegacyProfileBackupsTests PRIVATE
        ${INCLUDE_DIR}
        ${SRC_DIR}
        ${ASIO_SDK_PATH}/common
        ${ASIO_SDK_PATH}/host
        ${ASIO_SDK_PATH}/host/pc
        ${CMAKE_SOURCE_DIR}/vendor
    )
    target_link_libraries(LegacyProfileBackupsTests PRIVATE
        ole32 oleaut32 winmm user32
    )
    add_test(NAME LegacyProfileBackupsTests COMMAND LegacyProfileBackupsTests)

    add_executable(AudioControllerClockTests
        ${CMAKE_SOURCE_DIR}/tests/audio_controller_clock_tests.cpp
        ${SRC_DIR}/audio_controller.cpp
        ${SRC_DIR}/audio_configuration_store.cpp
        ${SRC_DIR}/profile_graph_store.cpp
        ${SRC_DIR}/profile_graph_apply.cpp
        ${SRC_DIR}/physical_asio_host.cpp
        ${SRC_DIR}/asio_sample_conversion.cpp
        ${SRC_DIR}/audio_routing_runtime.cpp
        ${SRC_DIR}/routing_graph.cpp
        ${SRC_DIR}/audio_transport.cpp
        ${SRC_DIR}/vasio_client_manager.cpp
        ${ASIO_SDK_PATH}/host/pc/asiolist.cpp
    )
    target_include_directories(AudioControllerClockTests PRIVATE
        ${INCLUDE_DIR}
        ${SRC_DIR}
        ${ASIO_SDK_PATH}/common
        ${ASIO_SDK_PATH}/host
        ${ASIO_SDK_PATH}/host/pc
        ${CMAKE_SOURCE_DIR}/vendor
    )
    target_link_libraries(AudioControllerClockTests PRIVATE
        ole32 oleaut32 winmm user32
    )

    add_executable(AudioChangeDescriptionTests ${CMAKE_SOURCE_DIR}/tests/audio_change_description_tests.cpp)
    target_include_directories(AudioChangeDescriptionTests PRIVATE ${INCLUDE_DIR} ${SRC_DIR}
        ${ASIO_SDK_PATH}/common ${ASIO_SDK_PATH}/host ${ASIO_SDK_PATH}/host/pc ${CMAKE_SOURCE_DIR}/vendor
        ${CMAKE_SOURCE_DIR}/native-windows-audio/include)
    target_compile_definitions(AudioChangeDescriptionTests PRIVATE NOMINMAX)
    add_test(NAME AudioChangeDescriptionTests COMMAND AudioChangeDescriptionTests)

    add_executable(ApplicationProfilesApiTests
        ${CMAKE_SOURCE_DIR}/tests/application_profiles_api_tests.cpp
        ${SRC_DIR}/control_api_server.cpp
        ${SRC_DIR}/engine_diagnostics.cpp
        ${SRC_DIR}/audio_controller.cpp
        ${SRC_DIR}/audio_configuration_store.cpp
        ${SRC_DIR}/profile_graph_store.cpp
        ${SRC_DIR}/profile_graph_apply.cpp
        ${SRC_DIR}/physical_asio_host.cpp
        ${SRC_DIR}/asio_sample_conversion.cpp
        ${SRC_DIR}/audio_routing_runtime.cpp
        ${SRC_DIR}/routing_graph.cpp
        ${SRC_DIR}/audio_transport.cpp
        ${SRC_DIR}/vasio_client_manager.cpp
        ${ASIO_SDK_PATH}/host/pc/asiolist.cpp
    )
    target_include_directories(ApplicationProfilesApiTests PRIVATE
        ${INCLUDE_DIR}
        ${SRC_DIR}
        ${ASIO_SDK_PATH}/common
        ${ASIO_SDK_PATH}/host
        ${ASIO_SDK_PATH}/host/pc
        ${CMAKE_SOURCE_DIR}/vendor
        ${CMAKE_SOURCE_DIR}/vendor/cpp-httplib
    )
    target_compile_definitions(ApplicationProfilesApiTests PRIVATE CPPHTTPLIB_WEBSOCKET_MAX_PAYLOAD_LENGTH=1048576 TIMOX_ISOLATED_API_TESTS)
    target_link_libraries(ApplicationProfilesApiTests PRIVATE
        ole32 oleaut32 winmm user32 ws2_32 bcrypt TimoxMidiPatchbay
    )
    target_include_directories(ApplicationProfilesApiTests PRIVATE ${CMAKE_SOURCE_DIR}/native-windows-audio/include)
    target_sources(ApplicationProfilesApiTests PRIVATE
        ${SRC_DIR}/pwar_client_supervisor.cpp
        ${SRC_DIR}/audio_transport_status_reader.cpp
        ${SRC_DIR}/usbip_audio_device.cpp
        ${SRC_DIR}/virtual_sound_card.cpp
        ${SRC_DIR}/usbip_native_transport.cpp
    )
    if(TARGET TimoxLinkAudioHost)
        target_sources(ApplicationProfilesApiTests PRIVATE "${link_audio_pin}")
        target_include_directories(ApplicationProfilesApiTests PRIVATE "${CMAKE_CURRENT_BINARY_DIR}/generated")
        target_compile_definitions(ApplicationProfilesApiTests PRIVATE TIMOX_STANDALONE_LINK)
        target_link_libraries(ApplicationProfilesApiTests PRIVATE TimoxLink TimoxLinkAudioHost)
    endif()

    get_target_property(controller_test_sources AudioControllerClockTests SOURCES)
    list(REMOVE_ITEM controller_test_sources "${CMAKE_SOURCE_DIR}/tests/audio_controller_clock_tests.cpp")
    add_executable(AudioControllerWasapiTests tests/audio_controller_wasapi_tests.cpp ${controller_test_sources})
    target_sources(AudioControllerWasapiTests PRIVATE src/audio_timebase.cpp)
    target_compile_definitions(AudioControllerWasapiTests PRIVATE TIMOX_ENGINE_AUDIO_CLOCK)
    target_include_directories(AudioControllerWasapiTests PRIVATE ${INCLUDE_DIR} ${SRC_DIR} ${CMAKE_SOURCE_DIR}/vendor)
    target_link_libraries(AudioControllerWasapiTests PRIVATE ole32 oleaut32 winmm user32)
    add_executable(AudioControllerNativeTests tests/audio_controller_native_tests.cpp ${controller_test_sources})
    target_include_directories(AudioControllerNativeTests PRIVATE ${INCLUDE_DIR} ${SRC_DIR} ${CMAKE_SOURCE_DIR}/vendor)
    target_link_libraries(AudioControllerNativeTests PRIVATE ole32 oleaut32 winmm user32)
    add_executable(ProfileGraphApplyTests tests/profile_graph_apply_tests.cpp ${controller_test_sources})
    target_include_directories(ProfileGraphApplyTests PRIVATE ${INCLUDE_DIR} ${SRC_DIR} ${CMAKE_SOURCE_DIR}/vendor)
    target_link_libraries(ProfileGraphApplyTests PRIVATE ole32 oleaut32 winmm user32)
    add_test(NAME ProfileGraphApplyTests COMMAND ProfileGraphApplyTests)

    get_target_property(api_test_sources ApplicationProfilesApiTests SOURCES)
    list(REMOVE_ITEM api_test_sources "${CMAKE_SOURCE_DIR}/tests/application_profiles_api_tests.cpp")
    add_executable(WasapiBridgeApiTests tests/wasapi_bridge_api_tests.cpp ${api_test_sources})
    target_include_directories(WasapiBridgeApiTests PRIVATE ${INCLUDE_DIR} ${SRC_DIR}
        ${CMAKE_SOURCE_DIR}/vendor ${CMAKE_SOURCE_DIR}/vendor/cpp-httplib)
    target_compile_definitions(WasapiBridgeApiTests PRIVATE CPPHTTPLIB_WEBSOCKET_MAX_PAYLOAD_LENGTH=1048576)
    target_link_libraries(WasapiBridgeApiTests PRIVATE ole32 oleaut32 winmm user32 ws2_32 bcrypt TimoxMidiPatchbay)

    add_executable(SdkProofEngineHarness tests/sdk_proof_engine_harness.cpp ${api_test_sources}
        ${SRC_DIR}/windows_midi_services_backend.cpp)
    target_include_directories(SdkProofEngineHarness PRIVATE ${INCLUDE_DIR} ${SRC_DIR}
        ${CMAKE_SOURCE_DIR}/vendor ${CMAKE_SOURCE_DIR}/vendor/cpp-httplib)
    target_compile_definitions(SdkProofEngineHarness PRIVATE CPPHTTPLIB_WEBSOCKET_MAX_PAYLOAD_LENGTH=1048576
        NOMINMAX TIMOX_ENGINE_MIDI TIMOX_ENGINE_AUDIO_CLOCK)
    if(MSVC)
        target_compile_options(SdkProofEngineHarness PRIVATE /MP2 /bigobj)
    endif()
    target_link_libraries(SdkProofEngineHarness PRIVATE ole32 oleaut32 winmm user32 ws2_32 bcrypt TimoxMidiPatchbay)
    target_compile_definitions(SdkProofEngineHarness PRIVATE TIMOX_SDK_TEST_PEER)
    timox_configure_windows_midi(SdkProofEngineHarness "${SRC_DIR}/windows_midi_services_backend.cpp")


    add_executable(VasioClientManagerProbe
        ${CMAKE_SOURCE_DIR}/tests/vasio_client_manager_probe.cpp
        ${SRC_DIR}/vasio_client_manager.cpp
        ${SRC_DIR}/audio_transport.cpp
    )
    target_include_directories(VasioClientManagerProbe PRIVATE ${INCLUDE_DIR})
    target_include_directories(VasioClientManagerProbe PRIVATE
        ${SRC_DIR}
        ${ASIO_SDK_PATH}/common
    )
    target_link_libraries(VasioClientManagerProbe PRIVATE ole32 oleaut32 winmm user32)

    add_executable(VasioExternalHostProbe
        ${CMAKE_SOURCE_DIR}/tests/vasio_external_host_probe.cpp
        ${ASIO_SDK_PATH}/host/pc/patched_asiolist.cpp
    )
    target_include_directories(VasioExternalHostProbe PRIVATE
        ${INCLUDE_DIR}
        ${ASIO_SDK_PATH}/common
        ${ASIO_SDK_PATH}/host/pc
    )
    target_link_libraries(VasioExternalHostProbe PRIVATE ole32)

    add_executable(JsonRuntimeProbe ${CMAKE_SOURCE_DIR}/tests/json_runtime_probe.cpp)
    target_include_directories(JsonRuntimeProbe PRIVATE
        "$ENV{WindowsSdkDir}Include/$ENV{WindowsSDKVersion}cppwinrt"
    )
    target_compile_definitions(JsonRuntimeProbe PRIVATE _SILENCE_EXPERIMENTAL_COROUTINE_DEPRECATION_WARNINGS)
    target_link_libraries(JsonRuntimeProbe PRIVATE windowsapp)
    foreach(clock_consumer TimoxVirtualAsioEngine AudioControllerClockTests
            AudioControllerPersistenceTests ApplicationProfilesApiTests AudioControllerWasapiTests WasapiBridgeApiTests SdkProofEngineHarness AudioControllerNativeTests
            ProfileGraphApplyTests LegacyProfileBackupsTests)
        target_sources(${clock_consumer} PRIVATE src/software_clock_host.cpp src/wasapi_clock_host.cpp
            src/wasapi_bridge_manager.cpp src/wasapi_bridge.cpp src/wasapi_backend.cpp
            src/wasapi_device_enumerator.cpp src/wasapi_sample_conversion.cpp src/drift_resampler.cpp
            src/wasapi_device_notifications.cpp src/audio_session_notifications.cpp
            src/native_audio_manager.cpp src/native_audio_backend.cpp)
        target_include_directories(${clock_consumer} PRIVATE ${CMAKE_SOURCE_DIR}/native-windows-audio/include)
        target_compile_definitions(${clock_consumer} PRIVATE NOMINMAX)
        target_link_libraries(${clock_consumer} PRIVATE avrt mmdevapi propsys uuid)
    endforeach()
    foreach(store_consumer TimoxVirtualAsioEngine AudioConfigurationStoreTests
            AudioControllerClockTests AudioControllerPersistenceTests ApplicationProfilesApiTests
            AudioControllerWasapiTests WasapiBridgeApiTests SdkProofEngineHarness AudioControllerNativeTests ProfileGraphApplyTests
            LegacyProfileBackupsTests)
        target_sources(${store_consumer} PRIVATE src/wasapi_bridge_configuration.cpp)
        target_include_directories(${store_consumer} PRIVATE ${SRC_DIR})
    endforeach()
    foreach(runtime_consumer TimoxVirtualAsioEngine AudioControllerClockTests
            AudioControllerPersistenceTests ApplicationProfilesApiTests LegacyProfileBackupsTests
            AudioRoutingRuntimeTests AudioRoutingHotSwapTests AudioPathBenchmark
            SoftwareClockRoutingTests)
        target_include_directories(${runtime_consumer} PRIVATE ${SRC_DIR})
    endforeach()
else()
    message(FATAL_ERROR "Ce projet necessite Windows et Visual Studio")
endif()

add_custom_command(TARGET TimoxVirtualAsioEngine POST_BUILD
    COMMAND ${CMAKE_COMMAND} -E copy_if_different
    ${CMAKE_SOURCE_DIR}/api/openapi-v1.json
    $<TARGET_FILE_DIR:TimoxVirtualAsioEngine>/openapi-v1.json
    COMMAND ${CMAKE_COMMAND} -E copy_directory
    ${CMAKE_SOURCE_DIR}/api/schemas
    $<TARGET_FILE_DIR:TimoxVirtualAsioEngine>/schemas
    COMMAND ${CMAKE_COMMAND}
        "-DSOURCE_ROOT=${CMAKE_SOURCE_DIR}"
        "-DENGINE_BINARY=$<TARGET_FILE:TimoxVirtualAsioEngine>"
        "-DMIDI_ENABLED=${TIMOX_ENABLE_WINDOWS_MIDI_SERVICES}"
        "-DTIMOX_PWAR_CLIENT_VERSION=${TIMOX_PWAR_CLIENT_VERSION}"
        "-DTIMOX_PWAR_CLIENT_REVISION=${TIMOX_PWAR_CLIENT_REVISION}"
        "-DTIMOX_PWAR_CLIENT_SHA256=${TIMOX_PWAR_CLIENT_SHA256}"
        -P "${CMAKE_SOURCE_DIR}/cmake/WriteBuildInfo.cmake"
    COMMENT "Copying API contracts and writing engine build receipt..."
)

add_custom_target(EngineBuildInfo DEPENDS TimoxVirtualAsioEngine)
foreach(api_contract_consumer ApplicationProfilesApiTests SdkProofEngineHarness)
add_custom_command(TARGET ${api_contract_consumer} POST_BUILD
    COMMAND ${CMAKE_COMMAND} -E copy_if_different
    ${CMAKE_SOURCE_DIR}/api/openapi-v1.json
    $<TARGET_FILE_DIR:${api_contract_consumer}>/openapi-v1.json
    COMMAND ${CMAKE_COMMAND} -E copy_directory
    ${CMAKE_SOURCE_DIR}/api/schemas
    $<TARGET_FILE_DIR:${api_contract_consumer}>/schemas
    COMMENT "Copie du contrat OpenAPI pour le test API..."
)
endforeach()

if(TARGET vasio-probe)
    add_executable(vasio-series EXCLUDE_FROM_ALL tools/vasio-probe/series.cpp)
    target_include_directories(vasio-series PRIVATE vendor vendor/cpp-httplib tools/vasio-bench)
    target_compile_definitions(vasio-series PRIVATE NOMINMAX)
    target_compile_options(vasio-series PRIVATE /EHsc /utf-8)
    target_link_libraries(vasio-series PRIVATE ws2_32 crypt32)
endif()
