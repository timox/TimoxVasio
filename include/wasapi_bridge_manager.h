#pragma once
#include "wasapi_bridge_configuration.h"
#include "wasapi_bridge.h"
#include "audio_routing_runtime.h"
#include <chrono>
#include <unordered_map>

struct WasapiBridgeSnapshot {
    std::string id;
    std::string state;
    WasapiBridgeHealth health;
    std::optional<WasapiStreamInfo> effectiveInfo;
    std::optional<WasapiBridgeFormat> graphFormat;
    std::uint64_t generation=0,bufferedFrames=0,rejectedFrames=0,silencedFrames=0;
    std::uint32_t retryAttempt=0,retryInMs=0;
    std::vector<std::uint32_t> matchedProcessIds;
};

// Control-thread ownership only. A candidate shares unchanged sessions; new
// workers start before graph publication. Destroy old runtimes AFTER callback
// quiescence and BEFORE dropping the retired manager, so workers/IO never die
// while a callback still borrows their generation. No callback owns a manager.
class WasapiBridgeManager final {
public:
    using Clock=std::chrono::steady_clock;
    using EndpointResolver=std::function<HRESULT(const WasapiOpenConfig&,std::wstring&)>;
    static std::shared_ptr<WasapiBridgeManager> Prepare(
        const std::vector<WasapiBridgeConfiguration>& desired,std::uint32_t rate,std::uint32_t quantum,
        const std::shared_ptr<WasapiBridgeManager>& previous,const WasapiBridge::BackendFactory& factory,
        std::string& error,bool allowUnavailable=false,const EndpointResolver& resolver={},
        const std::vector<std::string>& unavailableBridgeIds={},const std::vector<AudioRoute>& routes={},
        HANDLE wakeEvent=nullptr);
    // Null means no change due. A failed bridge is always detached. Reopening,
    // default-device and process-membership checks happen only when triggered:
    // a Windows device change, an audio session creation, a process exit or a
    // bridge failure (all signalled through wakeEvent or device notifications).
    std::shared_ptr<WasapiBridgeManager> Reconcile(Clock::time_point now,bool triggered=true);
    // A fully opened candidate can still violate graph constraints (for example
    // a default loopback resolving to its render destination). It is not
    // attempted again until the next trigger.
    void DeferPublication(Clock::time_point now) noexcept;
    std::vector<WasapiRoutingBinding> Bindings() const;
    std::vector<WasapiBridgeSnapshot> Snapshots() const;
    bool MatchesFormat(std::uint32_t rate,std::uint32_t quantum) const noexcept;
private:
    struct Session;
    std::shared_ptr<Session> Create(const WasapiBridgeConfiguration& config,std::string& error) const;
    void EnsureOfflineProcessGroupIo(const std::shared_ptr<Session>& session) const;
    static bool Same(const WasapiBridgeConfiguration& a,const WasapiBridgeConfiguration& b);
    std::vector<std::shared_ptr<Session>> sessions_;
    std::vector<WasapiBridgeConfiguration> desired_;
    std::unordered_map<std::string,std::size_t> processGroupChannels_;
    WasapiBridge::BackendFactory factory_;
    EndpointResolver resolver_;
    std::shared_ptr<std::atomic<std::uint64_t>> nextGeneration_;
    std::uint32_t rate_=0,quantum_=0;
    std::uint32_t publicationFailures_=0;
    HANDLE wake_=nullptr;
};
