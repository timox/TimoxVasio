#pragma once

#include "audio_clock_host.h"

// One step of a driver diagnosis: what was checked, whether it passed, and the exact detail
// (driver answer, file path, processes). Shown as is in the interface.
struct AsioDriverDiagnosticStep {
    std::string step;
    bool ok = false;
    std::string detail;
};

// Diagnoses one registered ASIO driver without touching the running audio: registry entry, DLL
// file, processes that loaded the DLL, then activation and init() with the engine's message
// window and, if that fails, with a hidden top-level window as other ASIO hosts use.
// When inUseByEngine is true the open steps are skipped (the engine already holds the driver).
std::vector<AsioDriverDiagnosticStep> DiagnoseAsioDriver(const std::wstring& driverId, void* messageWindow,
                                                         bool inUseByEngine);

// Enumerates the registered ASIO drivers without initializing or opening them.
class PhysicalAsioHost final : public AudioClockHost {
public:
    PhysicalAsioHost();
    ~PhysicalAsioHost() override;
    PhysicalAsioHost(const PhysicalAsioHost&) = delete;
    PhysicalAsioHost& operator=(const PhysicalAsioHost&) = delete;

    std::vector<PhysicalAsioDriverInfo> enumerate() const override;
    bool open(const std::wstring& driverId, void* systemHandle,
              PhysicalAsioCapabilities& capabilities, std::string& error) override;
    bool setSampleRate(double sampleRate, std::string& error) override;
    bool refreshCapabilities(PhysicalAsioCapabilities& capabilities, std::string& error) override;
    bool consumeSampleRateChange() noexcept override;
    bool readAsioLatencies(long&, long&) noexcept override;
    bool consumeLatencyChange() noexcept override;
    bool consumeResetRequest() noexcept override;
    PhysicalAsioTimingCounters consumeTimingCounters() noexcept override;
    void setStageMeasurementsEnabled(bool enabled) noexcept override;
    StageTimingCounters consumeOutputCopyStageCounters() noexcept override;
    bool start(std::uint32_t bufferFrames, const std::vector<std::uint32_t>& inputChannels,
               const std::vector<std::uint32_t>& outputChannels,
               PhysicalAsioProcessCallback callback, void* context, std::string& error) override;
    void stop() noexcept override;
    void close() noexcept override;
    std::wstring openDriverId() const override;

private:
    struct Session;
    std::unique_ptr<Session> session_;
};
