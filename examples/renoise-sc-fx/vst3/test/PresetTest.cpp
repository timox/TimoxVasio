#include "../dsp/Preset.h"
int main() {
    timox::scfx::Preset a,b;
    a.notes="line one\nline two"; a.automatic=true; a.wet=0.25f;
    const auto bytes=a.encode();
    if (!b.decode(bytes) || b.encode()!=bytes) return 1;
    for (size_t i=0;i<bytes.size();++i)
        if (b.decode(bytes.substr(0,i)) || b.encode()!=bytes) return 2;
    return b.decode(bytes+"x") ? 3 : 0;
}
