#include "ssl12_control.h"
#include "ssl12_transport.h"

namespace {
constexpr const char* unavailableMessage = "The optional SSL 12 extension was not included in this build";
bool unavailable(std::string& error) {
    error = unavailableMessage;
    return false;
}
}

Ssl12Control::Ssl12Control() : Ssl12Control(false) {}
Ssl12Control::Ssl12Control(bool, DebugLog, std::wstring) { snapshot_.error = unavailableMessage; }
Ssl12Control::Ssl12Control(std::unique_ptr<Ssl12Transport>, bool, DebugLog, std::wstring) { snapshot_.error = unavailableMessage; }
Ssl12Control::~Ssl12Control() = default;

std::wstring Ssl12Control::DefaultMixerPreferencesPath() { return {}; }

Ssl12Snapshot Ssl12Control::Snapshot() const {
    std::lock_guard<std::mutex> lock(mutex_);
    return snapshot_;
}

bool Ssl12Control::SetEnabled(bool enabled, std::string& error) {
    std::lock_guard<std::mutex> lock(mutex_);
    snapshot_.enabled = false;
    if (enabled) return unavailable(error);
    error.clear();
    return true;
}
bool Ssl12Control::SetIoMode(bool, std::string& error) { return unavailable(error); }
bool Ssl12Control::SetPreampControl(std::uint8_t, const std::string&, bool, std::string& error) { return unavailable(error); }
bool Ssl12Control::SetMonitorControl(const std::string&, bool, std::string& error) { return unavailable(error); }
bool Ssl12Control::SetHeadphoneBusMode(const std::string&, const std::string&, bool, std::string& error) { return unavailable(error); }
bool Ssl12Control::SetMixerStrip(std::uint8_t, const ssl12::MixerStripState&, std::string& error) { return unavailable(error); }
bool Ssl12Control::SetBusMasterLevel(const std::string&, double, std::string& error) { return unavailable(error); }
bool Ssl12Control::SetAnalogInputLevel(std::uint8_t, double, std::string& error) { return unavailable(error); }
bool Ssl12Control::SetAnalogInputSend(std::uint8_t, const std::string&, double, std::string& error) { return unavailable(error); }
bool Ssl12Control::SetMixerStripSend(std::uint8_t, const std::string&, double, std::string& error) { return unavailable(error); }
bool Ssl12Control::SetLoopbackSource(std::uint16_t, std::string& error) { return unavailable(error); }
bool Ssl12Control::SetUserButtonAssignment(std::uint8_t, std::uint16_t, std::string& error) { return unavailable(error); }
void Ssl12Control::Run() {}
void Ssl12Control::Stop() noexcept {}
