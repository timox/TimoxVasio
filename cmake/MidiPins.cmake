file(SHA256 "${DIR}/TimoxMidiModule.exe" exe)
file(SHA256 "${DIR}/Windows.Devices.Midi2.dll" dll)
file(SHA256 "${DIR}/Windows.Devices.Midi2.pri" pri)
file(WRITE "${OUT}" "#define MIDI_EXE_HASH \"${exe}\"\n#define MIDI_DLL_HASH \"${dll}\"\n#define MIDI_PRI_HASH \"${pri}\"\n")
