include(FetchContent)
FetchContent_Declare(link_sdk GIT_REPOSITORY https://github.com/Ableton/link.git
    GIT_TAG 45931b8bd2a7066f1950f2a0beab81a0c51f28fe SOURCE_SUBDIR unused)
FetchContent_MakeAvailable(link_sdk)
include("${link_sdk_SOURCE_DIR}/AbletonLinkConfig.cmake")

function(timox_enable_link target)
    target_compile_definitions(${target} PRIVATE TIMOX_MIDI_LINK WIN32_LEAN_AND_MEAN NOMINMAX)
    target_link_libraries(${target} PRIVATE Ableton::Link)
endfunction()
