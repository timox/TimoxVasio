file(SHA256 "${EXE}" hash)
get_filename_component(directory "${OUT}" DIRECTORY)
file(MAKE_DIRECTORY "${directory}")
file(WRITE "${OUT}" "#define TIMOX_LINK_CLIENT_SHA256 \"${hash}\"\n")
