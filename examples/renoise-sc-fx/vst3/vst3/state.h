#pragma once
#include "../dsp/Preset.h"
#include "base/source/fstreamer.h"
#include <filesystem>
#include <fstream>
#include <windows.h>
#include <shlobj.h>

namespace timox::scfx {
inline bool readState(Steinberg::IBStream* stream,Preset& preset) {
    if (!stream) return false;
    Steinberg::IBStreamer reader(stream,kLittleEndian);
    Steinberg::uint32 n=0;
    if (!reader.readInt32u(n) || n>Preset::limit) return false;
    std::string bytes(n,'\0');
    return reader.readRaw(bytes.data(),n)==n && preset.decode(bytes);
}
inline std::filesystem::path library() {
    PWSTR path=nullptr;
    if (FAILED(SHGetKnownFolderPath(FOLDERID_LocalAppData,0,nullptr,&path))) return {};
    std::filesystem::path root(path);
    CoTaskMemFree(path);
    return root/L"TimoxVasio"/L"SC FX"/L"Presets";
}
inline bool validName(const std::string& name) {
    return !name.empty() && name.size()<=80 && name.find_first_of("<>:\"/\\|?*")==std::string::npos &&
        name.back()!='.' && name.back()!=' ' && name.find_first_of("\r\n\t")==std::string::npos;
}
inline std::filesystem::path presetPath(const std::string& name) {
    auto root=library();
    return root.empty() || !validName(name) ? std::filesystem::path{} :
        root/std::filesystem::u8path("fx-"+name+".scfx");
}
inline bool loadLocal(const std::filesystem::path& path,Preset& preset) {
    std::ifstream in(path,std::ios::binary|std::ios::ate);
    auto n=in.tellg();
    if (n<0 || n>static_cast<std::streamoff>(Preset::limit)) return false;
    std::string bytes(static_cast<size_t>(n),'\0');
    in.seekg(0);
    return in.read(bytes.data(),n) && preset.decode(bytes);
}
}
