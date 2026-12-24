# Linux relay between the PWAR UDP protocol and PipeWire
find_package(PkgConfig REQUIRED)
pkg_check_modules(PIPEWIRE REQUIRED libpipewire-0.3)
find_library(MATH_LIB m)
find_package(Threads REQUIRED)

# PipeWire handles graph/wire rate conversion; only the worker touches UDP.
add_executable(pwar_stream_cli pwar_cli.c pwar_stream_relay.c
    ${CMAKE_SOURCE_DIR}/protocol/pwar_router.c
    ${CMAKE_SOURCE_DIR}/protocol/pwar_audio_queue.c)
set_property(TARGET pwar_stream_cli PROPERTY C_STANDARD 11)
target_include_directories(pwar_stream_cli PRIVATE ${PIPEWIRE_INCLUDE_DIRS} "${CMAKE_BINARY_DIR}/generated")
target_link_libraries(pwar_stream_cli ${PIPEWIRE_LIBRARIES} ${MATH_LIB} Threads::Threads)
target_compile_options(pwar_stream_cli PRIVATE ${PIPEWIRE_CFLAGS_OTHER} -Wall -Wextra)
add_test(NAME pwar_stream_cliVersion COMMAND pwar_stream_cli --version)
set_tests_properties(pwar_stream_cliVersion PROPERTIES PASS_REGULAR_EXPRESSION "Timox PWAR ${PWAR_VERSION}")
foreach(case help unknown port missing address buffer name named check)
    add_test(NAME PwarCli_${case} COMMAND ${CMAKE_COMMAND} -DCLI=$<TARGET_FILE:pwar_stream_cli>
        -DCASE=${case} -P ${CMAKE_SOURCE_DIR}/tests/protocol-audit/cli_check.cmake)
endforeach()

add_custom_target(PwarLinuxBuildInfo ALL
    COMMAND ${CMAKE_COMMAND} "-DSOURCE_ROOT=${CMAKE_SOURCE_DIR}" "-DBINARY_PLATFORM=linux"
        "-DBINARY_FILE=$<TARGET_FILE:pwar_stream_cli>" "-DOUTPUT_FILE=$<TARGET_FILE_DIR:pwar_stream_cli>/pwar_stream_cli-build.json"
        -P "${CMAKE_SOURCE_DIR}/cmake/WriteBuildInfo.cmake"
    DEPENDS pwar_stream_cli VERBATIM)

install(TARGETS pwar_stream_cli DESTINATION bin)
install(FILES "${CMAKE_SOURCE_DIR}/LICENSE" DESTINATION share/doc/timoxvasio-pwar RENAME copyright)

# Debian/Ubuntu package: cpack -G DEB. A "~" sorts a pre-release before the final version.
string(REPLACE "-" "~" PWAR_DEB_VERSION "${PWAR_VERSION}")
set(CPACK_GENERATOR DEB)
set(CPACK_PACKAGE_NAME timoxvasio-pwar)
set(CPACK_PACKAGE_VERSION "${PWAR_DEB_VERSION}")
set(CPACK_PACKAGE_CONTACT "timox <https://github.com/timox/TimoxVasio/issues>")
set(CPACK_PACKAGE_HOMEPAGE_URL "https://github.com/timox/TimoxVasio")
set(CPACK_PACKAGE_DESCRIPTION_SUMMARY "TimoxVasio PWAR relay between a Windows PC and PipeWire")
set(CPACK_DEBIAN_PACKAGE_DESCRIPTION "Receives audio sent by the TimoxVasio PWAR client on Windows, exposes it in\nPipeWire and can send audio back. Run pwar_stream_cli --help for options.")
set(CPACK_DEBIAN_FILE_NAME DEB-DEFAULT)
set(CPACK_DEBIAN_PACKAGE_SECTION sound)
# Name used by the first test package.
set(CPACK_DEBIAN_PACKAGE_REPLACES timox-pwar)
set(CPACK_DEBIAN_PACKAGE_CONFLICTS timox-pwar)
set(CPACK_DEBIAN_PACKAGE_SHLIBDEPS ON)
set(CPACK_DEBIAN_PACKAGE_RECOMMENDS "pipewire, pipewire-bin, wireplumber")
set(CPACK_PACKAGING_INSTALL_PREFIX /usr)
set(CPACK_STRIP_FILES ON)
include(CPack)
