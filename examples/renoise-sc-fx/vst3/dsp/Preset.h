#pragma once
#include <cstdint>
#include <cstring>
#include <string>
#include <string_view>

namespace timox::scfx {
struct Preset {
    std::string name = "Stereo delay";
    std::string code = "{ |input| DelayN.ar(input, 0.25, [0.12, 0.185]) * 0.7 }";
    std::string notes;
    bool automatic = false;
    float wet = 1.f;
    static constexpr size_t limit = 131072;
    std::string encode() const {
        std::string bytes = "SCF1";
        bytes.push_back(automatic);
        bytes.append(reinterpret_cast<const char*>(&wet), sizeof wet);
        for (auto* field : {&name,&code,&notes}) {
            uint32_t length = static_cast<uint32_t>(field->size());
            bytes.append(reinterpret_cast<const char*>(&length), sizeof length);
            bytes += *field;
        }
        return bytes;
    }
    bool decode(std::string_view bytes) {
        if (bytes.size()<9 || bytes.size()>limit || bytes.substr(0,4)!="SCF1") return false;
        Preset p;
        p.automatic = bytes[4]!=0;
        std::memcpy(&p.wet,bytes.data()+5,4);
        if (!(p.wet>=0 && p.wet<=1)) return false;
        bytes.remove_prefix(9);
        for (auto* field : {&p.name,&p.code,&p.notes}) {
            if (bytes.size()<4) return false;
            uint32_t length;
            std::memcpy(&length,bytes.data(),4);
            bytes.remove_prefix(4);
            if (length>bytes.size()) return false;
            field->assign(bytes.substr(0,length));
            bytes.remove_prefix(length);
            if (field->find('\0')!=std::string::npos) return false;
        }
        if (!bytes.empty()) return false;
        *this=std::move(p);
        return true;
    }
};
}
