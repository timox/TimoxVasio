cmake_minimum_required(VERSION 3.25)
# Run from a committed checkout after building examples/sdk-console.
get_filename_component(repo "${CMAKE_CURRENT_LIST_DIR}/.." ABSOLUTE)
if(NOT IS_ABSOLUTE "${CONSOLE}" OR NOT EXISTS "${CONSOLE}" OR NOT IS_ABSOLUTE "${DEST}")
    message(FATAL_ERROR "Pass absolute CONSOLE (built TimoxConsole.exe) and DEST (output directory)")
endif()
execute_process(COMMAND git rev-parse HEAD WORKING_DIRECTORY "${repo}"
    OUTPUT_VARIABLE revision OUTPUT_STRIP_TRAILING_WHITESPACE COMMAND_ERROR_IS_FATAL ANY)
file(READ "${repo}/sdk/client/CMakeLists.txt" project)
string(REGEX MATCH "project\\(TimoxVasioClient VERSION ([0-9.]+)" declaration "${project}")
if(NOT declaration)
    message(FATAL_ERROR "Missing client SDK version")
endif()
set(version "${CMAKE_MATCH_1}")
set(name "TimoxVasio-SDK-${version}-win-x64")
file(SHA256 "${CONSOLE}" sha)
file(TIMESTAMP "${CONSOLE}" built UTC)
message(STATUS "Console: ${CONSOLE} / ${built} / SHA256 ${sha}")
set(work "${CMAKE_CURRENT_BINARY_DIR}/sdk-stage-${revision}")
file(MAKE_DIRECTORY "${work}" "${DEST}")
# Only ship tracked inputs from this revision. Do not copy build folders or
# engine/driver binaries alongside the client SDK.
execute_process(COMMAND git archive --format=tar "--output=${work}/sources.tar" "${revision}"
    LICENSE sdk/client examples/sdk-console examples/sdk-proof vendor/nlohmann vendor/cpp-httplib
    include/audio_block_time.h include/audio_transport.h include/windows_midi_services_backend.h include/midi_backend.h
    include/midi_startup.h include/midi_service.h include/midi_virtual_shutdown.h
    src/audio_transport.cpp src/audio_transport_layout.h src/audio_transport_names.h
    src/driver_version.h src/windows_midi_services_backend.cpp cmake/WindowsMidiServices.cmake
    api/openapi-v1.json api/schemas/api-v1.json docs/API.md docs/API.en.md docs/MIDI_PATCHBAY.md docs/MIDI_PATCHBAY.en.md docs/MIDI_REALTIME.md
    WORKING_DIRECTORY "${repo}" COMMAND_ERROR_IS_FATAL ANY)
file(ARCHIVE_EXTRACT INPUT "${work}/sources.tar" DESTINATION "${work}/package")
set(root "${work}/package")
file(MAKE_DIRECTORY "${root}/bin")
file(COPY_FILE "${CONSOLE}" "${root}/bin/TimoxConsole.exe")
file(COPY_FILE "${root}/examples/sdk-console/README.md" "${root}/README.md")
file(WRITE "${root}/manifest.json"
    "{\n  \"sdk\": \"${version}\", \"api\": \"2.0\", \"transport\": 10, \"platform\": \"win-x64\",\n"
    "  \"revision\": \"${revision}\", \"consoleSHA256\": \"${sha}\"\n}\n")
set(zip "${DEST}/${name}.zip")
execute_process(COMMAND "${CMAKE_COMMAND}" -E tar cf "${zip}" --format=zip --
    README.md manifest.json LICENSE bin sdk examples vendor include src cmake api docs
    WORKING_DIRECTORY "${root}" COMMAND_ERROR_IS_FATAL ANY)
file(ARCHIVE_EXTRACT INPUT "${zip}" DESTINATION "${work}/verify")
file(SHA256 "${work}/verify/bin/TimoxConsole.exe" packaged)
if(NOT packaged STREQUAL sha)
    message(FATAL_ERROR "Packaged console differs from the built binary")
endif()
file(SHA256 "${zip}" zip_sha)
message(STATUS "${zip} SHA256 ${zip_sha}")
