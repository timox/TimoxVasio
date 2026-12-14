#include "wasapi_master.h"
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
    std::cout << "WASAPI output filtering and identity passed\n";
}
