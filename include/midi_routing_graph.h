#pragma once

#include <atomic>
#include <array>
#include <cstddef>
#include <cstdint>
#include <memory>
#include <optional>
#include <string>
#include <vector>

#include "midi_ump.h"

struct MidiRoute {
    std::string id;
    std::string sourcePortId;
    std::string destinationPortId;
    bool enabled = true;
    std::uint16_t channelMask = 0xFFFF;  // bit n = source channel n (0-based)
    std::uint32_t messages = midi_ump::AllCategories;
    std::optional<std::uint8_t> outputChannel;  // 0-based
    int transpose = 0;                          // semitones, -127..127
    // Timing clock (F8) is not forwarded as received: the patchbay re-emits it
    // on a regular grid timed by the sound card (see MidiPatchbay).
    bool reclock = false;
    bool deny = false;  // reject the selected types on selected channels, pass the rest

    unsigned restartTicks = 0; // 0 disables the route-local transport transform
    bool startOnFirstTick = false;
    bool startOnly = false;

    bool mixxxPeer = false;  // exclusive duplex Link endpoint

    std::uint32_t AllowedTypes() const noexcept {
        return deny ? (midi_ump::AllCategories ^ messages) : messages;
    }
};

class MidiOutputSink {
public:
    virtual ~MidiOutputSink() = default;
    virtual bool Send(std::size_t routeIndex, std::size_t destinationIndex, const std::uint32_t* words, std::size_t count) noexcept = 0;
};

// Routes MIDI 1.0 messages (UMP types 1, 2 and 3) between MIDI 1.0 ports;
// every other message type is dropped.
// Groups are not a routing concept here: each port is one MIDI 1.0 port and the
// caller sets the destination port's group when sending.
// The routes are immutable after Create(). Process() uses per-source MIDI
// parameter selection and performs no allocation or locking.
class MidiRoutingGraph final {
public:
    static bool ValidateRoute(const MidiRoute& route, std::string& error);

    // ports: port identifiers; index in this vector is the port index used by
    // Process() and MidiOutputSink. Routes referencing an unknown port, or
    // disabled, are kept out of the compiled graph and reported inactive.
    static std::unique_ptr<MidiRoutingGraph> Create(const std::vector<std::string>& ports,
        const std::vector<MidiRoute>& routes, std::string& error);

    MidiRoutingGraph(const MidiRoutingGraph&) = delete;
    MidiRoutingGraph& operator=(const MidiRoutingGraph&) = delete;

    // words/count may contain several UMP messages; a truncated trailing
    // message is dropped.
    void Process(std::size_t sourceIndex, const std::uint32_t* words, std::size_t count,
        MidiOutputSink& sink) const noexcept;

    std::size_t PortCount() const noexcept { return portCount_; }
    std::size_t RouteCount() const noexcept { return routeIds_.size(); }
    // Statistics are indexed like the routes passed to Create().
    bool RouteActive(std::size_t routeIndex) const noexcept;
    // Deferred outputs count only after the backend has accepted the message.
    void RecordForwarded(std::size_t routeIndex, std::uint32_t input) const noexcept;
    std::uint64_t Forwarded(std::size_t routeIndex) const noexcept;
    std::uint64_t Filtered(std::size_t routeIndex) const noexcept;
    std::uint64_t ChannelForwarded(std::size_t routeIndex, std::uint8_t channel) const noexcept;

private:
    struct CompiledRoute {
        std::size_t routeIndex;
        std::size_t destinationIndex;
        std::uint16_t channelMask;
        std::uint32_t selectedTypes;
        std::uint32_t otherTypes;
        int outputChannel;  // -1 = unchanged
        int transpose;
        bool reclock;
    };

    explicit MidiRoutingGraph(std::size_t portCount, std::size_t routeCount);
    void ProcessMessage(std::size_t sourceIndex, const std::uint32_t* words, std::size_t count,
        MidiOutputSink& sink) const noexcept;
    std::uint32_t ControlCategory(std::size_t sourceIndex, std::uint32_t word) const noexcept;

    std::size_t portCount_;
    std::vector<std::string> routeIds_;
    std::vector<bool> active_;
    std::vector<std::vector<CompiledRoute>> bySource_;
    std::unique_ptr<std::array<std::atomic<std::uint16_t>, 16>[]> parameters_;
    std::unique_ptr<std::atomic<std::uint64_t>[]> forwarded_;
    std::unique_ptr<std::atomic<std::uint64_t>[]> filtered_;
    std::unique_ptr<std::array<std::atomic<std::uint64_t>, 16>[]> channelForwarded_;
};
