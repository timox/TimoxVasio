#include "wasapi_master.h"
#include "wasapi_audition_tone.h"
#include <iostream>

int main() {
    WasapiDeviceInfo device;
    device.id = L"render:{a}";
    device.state = 1;
    device.mixFormat = WasapiMixFormat{48000, 2};
    if (!IsUsableWasapiOutput(device)) return 1;
    auto other = device;
    other.id = L"render:{b}";
    if (WasapiMasterId(device.id) == WasapiMasterId(other.id) ||
        WasapiMasterEndpoint(WasapiMasterId(device.id)) != device.id) return 2;
    for (auto state : {2, 4, 8}) {
        other.state = state;
        if (IsUsableWasapiOutput(other)) return 3;
    }
    other = device;
    other.flow = WasapiDataFlow::Capture;
    if (IsUsableWasapiOutput(other)) return 4;
    other = device;
    other.formatError = "Activation failed";
    if (IsUsableWasapiOutput(other)) return 5;
    other = device;
    other.mixFormat.reset();
    if (IsUsableWasapiOutput(other)) return 6;
    other.mixFormat = WasapiMixFormat{48000, 0};
    if (IsUsableWasapiOutput(other)) return 7;
    for (unsigned rate : {8000u, 44100u, 48000u, 96000u}) {
        const auto frames = WasapiAudition::Frames(rate);
        if (frames != rate * 7 / 10) return 8;
        std::vector<float> mono(frames);
        WasapiAudition::Fill(mono.data(), 0, frames, rate, 1);
        std::vector<float> surround(frames * 6, 1.0f);
        unsigned first = 0, second = 0;
        for (unsigned offset = 0; offset < frames; offset += 127)
            WasapiAudition::Fill(surround.data() + offset * 6, offset,
                (std::min)(127u, frames - offset), rate, 6);
        for (unsigned i = 0; i < frames; ++i) {
            if (!std::isfinite(mono[i]) || std::abs(mono[i]) > 0.031623f) return 9;
            if (i >= rate * 3 / 10 && i < rate * 4 / 10 && mono[i] != 0) return 10;
            if (mono[i] != surround[6*i] || mono[i] != surround[6*i+1]) return 11;
            for (unsigned c = 2; c < 6; ++c) if (surround[6*i+c] != 0) return 12;
            if (i && mono[i-1] <= 0 && mono[i] > 0) {
                if (i < rate * 3 / 10) ++first;
                else ++second;
            }
        }
        if (first != 132 || second != 198 || mono.front() != 0 || mono.back() != 0) return 13;
    }
    std::cout << "WASAPI two-note audition passed\n";
    std::cout << "WASAPI output filtering and identity passed\n";
}
