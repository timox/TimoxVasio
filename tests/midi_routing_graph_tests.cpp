#include "midi_routing_graph.h"

#include <cstdio>
#include <string>
#include <vector>

namespace {
struct Sent { std::size_t destination; std::vector<std::uint32_t> words; };

class RecordingSink final : public MidiOutputSink {
public:
    bool Send(std::size_t , std::size_t destinationIndex, const std::uint32_t* words, std::size_t count) noexcept override {
        sent.push_back({destinationIndex, std::vector<std::uint32_t>(words, words + count)});
        return true;
    }
    std::vector<Sent> sent;
};

// MIDI 1.0 channel voice UMP: type 2, group, status nibble, channel, data.
constexpr std::uint32_t midi1(std::uint8_t group, std::uint8_t status, std::uint8_t channel,
                              std::uint8_t data1, std::uint8_t data2) {
    return 0x20000000u | (std::uint32_t(group) << 24) | (std::uint32_t(status) << 20) |
           (std::uint32_t(channel) << 16) | (std::uint32_t(data1) << 8) | data2;
}

const std::vector<std::string> kPorts{"midi:virtual:daw", "midi:endpoint:synth", "midi:endpoint:drums"};

#define CHECK(condition) do { if (!(condition)) { \
    std::fprintf(stderr, "%s:%d: check failed: %s\n", __FILE__, __LINE__, #condition); return false; } } while (0)

bool testForwardsUnchangedToEveryRoute() {
    std::vector<MidiRoute> routes(2);
    routes[0].id = "a"; routes[0].sourcePortId = "midi:virtual:daw"; routes[0].destinationPortId = "midi:endpoint:synth";
    routes[1].id = "b"; routes[1].sourcePortId = "midi:virtual:daw"; routes[1].destinationPortId = "midi:endpoint:drums";
    std::string error;
    auto graph = MidiRoutingGraph::Create(kPorts, routes, error);
    CHECK(graph);
    RecordingSink sink;
    const std::uint32_t note = midi1(0, 0x9, 3, 60, 100);
    graph->Process(0, &note, 1, sink);
    CHECK(sink.sent.size() == 2);
    CHECK(sink.sent[0].destination == 1 && sink.sent[0].words[0] == note);
    CHECK(sink.sent[1].destination == 2 && sink.sent[1].words[0] == note);
    CHECK(graph->Forwarded(0) == 1 && graph->Forwarded(1) == 1);
    // Nothing is routed from a port without routes.
    graph->Process(1, &note, 1, sink);
    CHECK(sink.sent.size() == 2);

    // A rejected output must not cause retries or discard the other route.
    struct RejectFirst : MidiOutputSink {
        unsigned attempts = 0, accepted = 0;
        bool Send(std::size_t, std::size_t destination, const std::uint32_t*, std::size_t) noexcept override {
            ++attempts;
            if (destination != 2) return false;
            ++accepted;
            return true;
        }
    } load;
    const std::uint32_t tick = 0x10F80000u;
    for (unsigned i = 0; i < 100'000; ++i) graph->Process(0, i % 2 ? &tick : &note, 1, load);
    CHECK(load.attempts == 200'000 && load.accepted == 100'000);
    CHECK(graph->Forwarded(0) == 1 && graph->Forwarded(1) == 100'001);
    return true;
}

bool testChannelFilterRemapAndTranspose() {
    MidiRoute route;
    route.id = "split"; route.sourcePortId = "midi:virtual:daw"; route.destinationPortId = "midi:endpoint:synth";
    route.channelMask = 1u << 0;   // channel 1 only
    route.outputChannel = 9;       // to channel 10
    route.transpose = 12;
    std::string error;
    auto graph = MidiRoutingGraph::Create(kPorts, {route}, error);
    CHECK(graph);
    RecordingSink sink;
    const std::uint32_t ch1 = midi1(0, 0x9, 0, 60, 100);
    const std::uint32_t ch2 = midi1(0, 0x9, 1, 60, 100);
    graph->Process(0, &ch1, 1, sink);
    graph->Process(0, &ch2, 1, sink);
    CHECK(sink.sent.size() == 1);
    CHECK(sink.sent[0].words[0] == midi1(0, 0x9, 9, 72, 100));
    CHECK(graph->Filtered(0) == 1);
    CHECK(graph->ChannelForwarded(0, 0) == 1 && graph->ChannelForwarded(0, 1) == 0);
    // Transposed out of range: dropped for note on and note off alike.
    const std::uint32_t high[] = {midi1(0, 0x9, 0, 120, 1), midi1(0, 0x8, 0, 120, 0)};
    graph->Process(0, high, 2, sink);
    CHECK(sink.sent.size() == 1);
    // Control change is not transposed.
    const std::uint32_t cc = midi1(0, 0xB, 0, 120, 5);
    graph->Process(0, &cc, 1, sink);
    CHECK(sink.sent.size() == 2 && sink.sent[1].words[0] == midi1(0, 0xB, 9, 120, 5));
    return true;
}

bool testMessageCategoriesAndMultiWordPackets() {
    MidiRoute route;
    route.id = "clock"; route.sourcePortId = "midi:virtual:daw"; route.destinationPortId = "midi:endpoint:drums";
    route.messages = midi_ump::SystemRealtime | midi_ump::SysEx;
    std::string error;
    auto graph = MidiRoutingGraph::Create(kPorts, {route}, error);
    CHECK(graph);
    RecordingSink sink;
    const std::uint32_t buffer[] = {
        0x10F80000u,               // timing clock
        midi1(0, 0x9, 0, 60, 1),   // note: filtered
        0x30160001u, 0x02030405u,  // SysEx7 complete, 2 words
        0x40903C00u, 0xFFFF0000u,  // MIDI 2.0 note on: not MIDI 1.0, never routed
        0xD0000000u, 0, 0, 0,      // flex data: never routed
        0xF0000000u, 0, 0, 0,      // UMP stream message: never routed
        0x00200000u,               // utility (JR timestamp): never routed
        0x30160001u,               // truncated SysEx7: dropped
    };
    graph->Process(0, buffer, sizeof(buffer) / sizeof(buffer[0]), sink);
    CHECK(sink.sent.size() == 2);
    CHECK(sink.sent[0].words.size() == 1 && sink.sent[0].words[0] == 0x10F80000u);
    CHECK(sink.sent[1].words.size() == 2 && sink.sent[1].words[1] == 0x02030405u);
    return true;
}

bool testIndividualMessagesAndParameterFilters() {
    MidiRoute route{"types", kPorts[0], kPorts[1]};
    route.messages = midi_ump::NoteOff | midi_ump::Stop | midi_ump::Rpn;
    route.channelMask = 1u;
    route.reclock = true;
    std::string error;
    auto graph = MidiRoutingGraph::Create(kPorts, {route}, error);
    CHECK(graph);
    const std::uint32_t messages[] = {
        midi1(0, 0x9, 0, 60, 100),
        midi1(0, 0x9, 0, 60, 0),
        midi1(0, 0x8, 1, 60, 64),
        0x10F80000u, 0x10FA0000u, 0x10FC0000u,
        midi1(0, 0xB, 0, 101, 0), midi1(0, 0xB, 0, 100, 1),
        midi1(0, 0xB, 0, 6, 12), midi1(0, 0xB, 1, 6, 12),
        midi1(0, 0xB, 0, 99, 0), midi1(0, 0xB, 0, 98, 1), midi1(0, 0xB, 0, 96, 0),
        midi1(0, 0xB, 0, 101, 127), midi1(0, 0xB, 0, 100, 127), midi1(0, 0xB, 0, 38, 12),
    };
    RecordingSink sink;
    graph->Process(0, messages, std::size(messages), sink);
    const std::vector<std::uint32_t> expected{messages[1], messages[5], messages[6], messages[7], messages[8], messages[13], messages[14]};
    std::vector<std::uint32_t> actual;
    for (const auto& event : sink.sent) actual.push_back(event.words.front());
    CHECK(actual == expected);
    CHECK(graph->Filtered(0) == std::size(messages) - expected.size());
    return true;
}

bool testInactiveAndInvalidRoutes() {
    MidiRoute missing;
    missing.id = "missing"; missing.sourcePortId = "midi:virtual:daw"; missing.destinationPortId = "midi:endpoint:gone";
    MidiRoute disabled;
    disabled.id = "off"; disabled.sourcePortId = "midi:virtual:daw"; disabled.destinationPortId = "midi:endpoint:synth";
    disabled.enabled = false;
    std::string error;
    auto graph = MidiRoutingGraph::Create(kPorts, {missing, disabled}, error);
    CHECK(graph && !graph->RouteActive(0) && !graph->RouteActive(1));

    MidiRoute loop = disabled;
    loop.id = "loop"; loop.destinationPortId = loop.sourcePortId;
    CHECK(!MidiRoutingGraph::Create(kPorts, {loop}, error));
    MidiRoute duplicate = disabled;
    CHECK(!MidiRoutingGraph::Create(kPorts, {disabled, duplicate}, error));
    MidiRoute noChannels = disabled;
    noChannels.channelMask = 0;
    CHECK(!MidiRoutingGraph::Create(kPorts, {noChannels}, error));
    return true;
}
}

int main() {
    bool ok = true;
    ok &= testForwardsUnchangedToEveryRoute();
    ok &= testChannelFilterRemapAndTranspose();
    ok &= testMessageCategoriesAndMultiWordPackets();
    ok &= testIndividualMessagesAndParameterFilters();
    ok &= testInactiveAndInvalidRoutes();
    if (!ok) return 1;
    std::puts("MidiRoutingGraphTests passed");
    return 0;
}
