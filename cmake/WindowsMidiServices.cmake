function(timox_configure_windows_midi target backend)
    set(TIMOX_MIDI2_WINMD "" CACHE FILEPATH "Windows.Devices.Midi2.winmd from the Windows.Devices.Midi2 NuGet package")
    if(TIMOX_ENABLE_WINDOWS_MIDI_SERVICES)
        # Current C++/WinRT projections use standard coroutines. C++17 selects
        # MSVC's deprecated experimental coroutine implementation instead.
        target_compile_features(${target} PRIVATE cxx_std_20)
        if(NOT EXISTS "${TIMOX_MIDI2_WINMD}")
            message(FATAL_ERROR "Set TIMOX_MIDI2_WINMD to Windows.Devices.Midi2.winmd (NuGet Windows.Devices.Midi2 0.99.92-preview.11)")
        endif()
        find_program(TIMOX_CPPWINRT cppwinrt HINTS
            "${CMAKE_WINDOWS_KITS_10_DIR}/bin/${CMAKE_VS_WINDOWS_TARGET_PLATFORM_VERSION}/x64"
            "$ENV{WindowsSdkVerBinPath}/x64")
        if(NOT TIMOX_CPPWINRT)
            message(FATAL_ERROR "cppwinrt.exe was not found in the Windows SDK; set TIMOX_CPPWINRT")
        endif()
        get_filename_component(cppwinrt_bin "${TIMOX_CPPWINRT}" DIRECTORY)
        get_filename_component(midi_windows_sdk_root "${cppwinrt_bin}/../../.." ABSOLUTE)
        find_path(TIMOX_CPPWINRT_HEADERS winrt/base.h HINTS
            "${midi_windows_sdk_root}/Include/${CMAKE_VS_WINDOWS_TARGET_PLATFORM_VERSION}/cppwinrt"
            "$ENV{WindowsSdkDir}/Include/${CMAKE_VS_WINDOWS_TARGET_PLATFORM_VERSION}/cppwinrt")
        if(NOT TIMOX_CPPWINRT_HEADERS)
            message(FATAL_ERROR "Windows SDK C++/WinRT headers are missing; set TIMOX_CPPWINRT_HEADERS")
        endif()
        set(midi2_projection "${CMAKE_BINARY_DIR}/generated/midi2-cppwinrt")
        if(NOT TARGET Midi2Projection)
            add_custom_command(OUTPUT "${midi2_projection}/winrt/Windows.Devices.Midi2.h"
                COMMAND "${TIMOX_CPPWINRT}" -input sdk -input "${TIMOX_MIDI2_WINMD}" -output "${midi2_projection}"
                DEPENDS "${TIMOX_MIDI2_WINMD}"
                COMMENT "Generating the C++/WinRT projection for Windows MIDI Services...")
            add_custom_target(Midi2Projection DEPENDS "${midi2_projection}/winrt/Windows.Devices.Midi2.h")
        endif()
        add_dependencies(${target} Midi2Projection)
        set_source_files_properties("${backend}" PROPERTIES
            COMPILE_DEFINITIONS TIMOX_ENABLE_WINDOWS_MIDI_SERVICES=1
            COMPILE_OPTIONS "/bigobj;/permissive-")
        target_include_directories(${target} BEFORE PRIVATE "${midi2_projection}" "${TIMOX_CPPWINRT_HEADERS}")
        target_link_libraries(${target} PRIVATE windowsapp)
        timox_stage_midi_runtime(${target})
    endif()
endfunction()

# Static SDK clients need these files beside the final executable, not only beside the .lib.
function(timox_stage_midi_runtime target)
        get_filename_component(midi_sdk_root "${TIMOX_MIDI2_WINMD}/../../.." ABSOLUTE)
        string(TOLOWER "${CMAKE_VS_PLATFORM_NAME}" midi_runtime_arch)
        if(midi_runtime_arch STREQUAL "arm64ec")
            set(midi_runtime_arch "arm64")
        endif()
        set(TIMOX_MIDI2_RUNTIME_DIR "" CACHE PATH "Optional directory containing the matching MIDI SDK runtime and resources")
        set(midi_runtime_dir "${TIMOX_MIDI2_RUNTIME_DIR}")
        if(NOT midi_runtime_dir AND midi_runtime_arch)
            set(midi_runtime_dir "${midi_sdk_root}/runtimes/win-${midi_runtime_arch}/native")
        endif()
        set(midi_runtime_dll "${midi_runtime_dir}/Windows.Devices.Midi2.dll")
        set(midi_runtime_pri "${midi_runtime_dir}/Windows.Devices.Midi2.pri")
        if(midi_runtime_dir AND EXISTS "${midi_runtime_dll}" AND EXISTS "${midi_runtime_pri}")
            add_custom_command(TARGET ${target} POST_BUILD
                COMMAND "${CMAKE_COMMAND}" -E copy_if_different
                    "${midi_runtime_dll}" "${midi_runtime_pri}" "$<TARGET_FILE_DIR:${target}>"
                COMMENT "Staging the Windows MIDI Services SDK runtime..."
                VERBATIM)
        elseif(TIMOX_MIDI2_RUNTIME_DIR)
            message(FATAL_ERROR "TIMOX_MIDI2_RUNTIME_DIR must contain Windows.Devices.Midi2.dll and Windows.Devices.Midi2.pri")
        else()
            message(STATUS "Windows MIDI Services will use the OS runtime; no app-local SDK runtime was found.")
        endif()
endfunction()
