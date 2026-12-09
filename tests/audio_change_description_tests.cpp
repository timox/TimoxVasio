#include "audio_change_description.h"
#include <cstdio>
#include <string>

static int failures = 0;
static void Check(bool ok, const char* what) { if (!ok) { std::fprintf(stderr, "FAIL: %s\n", what); ++failures; } }
static bool Has(const std::vector<std::string>& lines, const std::string& text) {
    for (const auto& line : lines) if (line == text) return true;
    for (const auto& line : lines) std::fprintf(stderr, "  got: %s\n", line.c_str());
    return false;
}

int main() {
    AudioControllerSnapshot before, after;
    Check(DescribeAudioChanges(before, after).empty(), "no change gives no line");

    WasapiDeviceInfo speakers; speakers.id = L"{a}"; speakers.name = L"Speakers"; speakers.state = DEVICE_STATE_ACTIVE;
    speakers.mixFormat = WasapiMixFormat{48000, 2, 32, 32, 8, 0, WasapiSampleEncoding::IeeeFloat};
    WasapiDeviceInfo mic; mic.id = L"{b}"; mic.name = L"Micro"; mic.flow = WasapiDataFlow::Capture; mic.state = DEVICE_STATE_ACTIVE;
    before.wasapiDevices = {speakers, mic};
    auto unplugged = speakers; unplugged.state = DEVICE_STATE_UNPLUGGED;
    unplugged.mixFormat->sampleRate = 44100;
    WasapiDeviceInfo headset; headset.id = L"{c}"; headset.name = L"Casque"; headset.state = DEVICE_STATE_ACTIVE;
    after.wasapiDevices = {unplugged, headset};
    auto lines = DescribeAudioChanges(before, after);
    Check(Has(lines, "Device added: Casque (output, active)"), "device added");
    Check(Has(lines, "Device removed: Micro (input)"), "device removed");
    Check(Has(lines, "Device Speakers (output): active -> unplugged"), "device state");
    Check(Has(lines, "Device Speakers (output) format: 48000 Hz 2 ch -> 44100 Hz 2 ch"), "device format");

    WasapiBridgeSnapshot bridge; bridge.id = "firefox"; bridge.state = "waiting";
    before.wasapiBridges = {bridge};
    bridge.state = "running"; bridge.matchedProcessIds = {42};
    after.wasapiBridges = {bridge};
    WasapiProcessInfo firefox; firefox.processId = 42; firefox.displayName = L"firefox.exe";
    after.wasapiProcesses = {firefox};
    after.nativeAudio.state = NativeAudioManagerState::Attached;
    lines = DescribeAudioChanges(before, after);
    Check(Has(lines, "Bridge firefox: waiting -> running"), "bridge state");
    Check(Has(lines, "Bridge firefox processes: none -> 42"), "bridge processes");
    Check(Has(lines, "Audio process started: firefox.exe pid 42"), "process added");
    Check(Has(lines, "Native audio: disabled -> attached"), "native state");
    lines = DescribeAudioChanges(after, before);
    Check(Has(lines, "Audio process ended: firefox.exe pid 42"), "process removed");

    if (!failures) std::puts("PASS: audio change descriptions");
    return failures ? 1 : 0;
}
