#include "midi_routing_graph.h"

#include <array>
#include <set>
#include <unordered_map>

namespace {
bool validIdentifier(const std::string& value) {
    if (value.empty() || value.size() > 512) return false;
    for (const unsigned char c : value)
        if (c < 0x20 || c == 0x7F) return false;
    return true;
}
}

bool MidiRoutingGraph::ValidateRoute(const MidiRoute& route, std::string& error) {
    if (!validIdentifier(route.id)) { error = "MIDI route id must be 1 to 512 printable characters"; return false; }
    if (!validIdentifier(route.sourcePortId) || !validIdentifier(route.destinationPortId)) {
        error = "MIDI route " + route.id + " requires source and destination port ids";
        return false;
    }
    if (route.sourcePortId == route.destinationPortId) {
        error = "MIDI route " + route.id + " cannot send a port back to itself";
        return false;
    }
    if (route.channelMask == 0) {
        error = "MIDI route " + route.id + " must select at least one channel";
        return false;
    }
    if (route.messages == 0 || (route.messages & ~static_cast<std::uint32_t>(midi_ump::AllCategories)) != 0) {
        error = "MIDI route " + route.id + " has an invalid message filter";
        return false;
    }
    if (route.outputChannel && *route.outputChannel > 15) {
        error = "MIDI route " + route.id + " output channel must be 1 to 16";
        return false;
    }
    if (route.transpose < -127 || route.transpose > 127) {
        error = "MIDI route " + route.id + " transpose must be between -127 and 127";
        return false;
    }
    return true;
}

MidiRoutingGraph::MidiRoutingGraph(std::size_t portCount, std::size_t routeCount)
    : portCount_(portCount), active_(routeCount, false), bySource_(portCount),
      parameters_(std::make_unique<std::array<std::atomic<std::uint16_t>, 16>[]>(portCount)),
      forwarded_(new std::atomic<std::uint64_t>[routeCount == 0 ? 1 : routeCount]),
      filtered_(new std::atomic<std::uint64_t>[routeCount == 0 ? 1 : routeCount]),
      channelForwarded_(new std::array<std::atomic<std::uint64_t>, 16>[routeCount == 0 ? 1 : routeCount]) {
    for (std::size_t i = 0; i < routeCount; ++i) {
        forwarded_[i].store(0, std::memory_order_relaxed);
        filtered_[i].store(0, std::memory_order_relaxed);
        for (auto& count : channelForwarded_[i]) count.store(0, std::memory_order_relaxed);
    }
}

std::unique_ptr<MidiRoutingGraph> MidiRoutingGraph::Create(const std::vector<std::string>& ports,
    const std::vector<MidiRoute>& routes, std::string& error) {
    error.clear();
    std::unordered_map<std::string, std::size_t> portIndices;
    for (std::size_t i = 0; i < ports.size(); ++i) {
        if (!validIdentifier(ports[i]) || !portIndices.emplace(ports[i], i).second) {
            error = "MIDI port ids must be unique printable strings";
            return nullptr;
        }
    }
    std::set<std::string> routeIds;
    for (const auto& route : routes) {
        if (!ValidateRoute(route, error)) return nullptr;
        if (!routeIds.insert(route.id).second) { error = "Duplicate MIDI route id " + route.id; return nullptr; }
    }

    std::unique_ptr<MidiRoutingGraph> graph(new MidiRoutingGraph(ports.size(), routes.size()));
    graph->routeIds_.reserve(routes.size());
    for (std::size_t i = 0; i < routes.size(); ++i) {
        const auto& route = routes[i];
        graph->routeIds_.push_back(route.id);
        const auto source = portIndices.find(route.sourcePortId);
        const auto destination = portIndices.find(route.destinationPortId);
        if (!route.enabled || source == portIndices.end() || destination == portIndices.end()) continue;
        graph->active_[i] = true;
        graph->bySource_[source->second].push_back({i, destination->second,
            route.channelMask, route.AllowedTypes(), route.deny ? std::uint32_t(midi_ump::AllCategories) : 0u,
            route.outputChannel ? static_cast<int>(*route.outputChannel) : -1,
            route.transpose, route.reclock});
    }
    return graph;
}

void MidiRoutingGraph::Process(std::size_t sourceIndex, const std::uint32_t* words, std::size_t count,
    MidiOutputSink& sink) const noexcept {
    if (sourceIndex >= portCount_ || !words) return;
    std::size_t offset = 0;
    while (offset < count) {
        const auto length = midi_ump::WordCount(words[offset]);
        if (offset + length > count) return;
        ProcessMessage(sourceIndex, words + offset, length, sink);
        offset += length;
    }
}

void MidiRoutingGraph::ProcessMessage(std::size_t sourceIndex, const std::uint32_t* words, std::size_t count,
    MidiOutputSink& sink) const noexcept {
    const auto& routes = bySource_[sourceIndex];
    if (routes.empty()) return;
    const std::uint32_t word0 = words[0];
    auto category = midi_ump::Category(word0);
    if (category == 0) return;
    if (category == midi_ump::OrdinaryControlChange) category = ControlCategory(sourceIndex, word0);
    if (category == midi_ump::SystemReset)
        for (auto& parameter : parameters_[sourceIndex]) parameter.store(0, std::memory_order_relaxed);
    const bool channelVoice = midi_ump::IsChannelVoice(word0);
    const bool hasNote = midi_ump::CarriesNoteNumber(word0);

    // System events have no channel and always use the selected type mask.
    const auto channel = channelVoice ? (1u << midi_ump::Channel(word0)) : 0xFFFFu;
    for (const auto& route : routes) {
        const auto allowed = (route.channelMask & channel) ? route.selectedTypes : route.otherTypes;
        bool pass = (allowed & category) != 0;
        if (pass && category == midi_ump::Clock && route.reclock) continue;  // re-emitted on the card grid
        std::uint32_t first = word0;
        if (pass && hasNote && route.transpose != 0) {
            const int note = static_cast<int>(midi_ump::NoteNumber(word0)) + route.transpose;
            // Out-of-range notes are dropped for both note on and note off,
            // so no note is left hanging.
            if (note < 0 || note > 127) pass = false;
            else first = midi_ump::WithNoteNumber(first, static_cast<std::uint8_t>(note));
        }
        if (!pass) {
            filtered_[route.routeIndex].fetch_add(1, std::memory_order_relaxed);
            continue;
        }
        if (channelVoice && route.outputChannel >= 0)
            first = midi_ump::WithChannel(first, static_cast<std::uint8_t>(route.outputChannel));
        // Only single-word MIDI 1.0 channel messages can be rewritten.
        if (!sink.Send(route.routeIndex, route.destinationIndex, first == word0 ? words : &first, count)) continue;
        RecordForwarded(route.routeIndex, word0);
    }
}

void MidiRoutingGraph::RecordForwarded(std::size_t routeIndex, std::uint32_t input) const noexcept {
    if (routeIndex >= RouteCount()) return;
    forwarded_[routeIndex].fetch_add(1, std::memory_order_relaxed);
    if (midi_ump::IsChannelVoice(input))
        channelForwarded_[routeIndex][midi_ump::Channel(input)].fetch_add(1, std::memory_order_relaxed);
}

std::uint32_t MidiRoutingGraph::ControlCategory(std::size_t sourceIndex, std::uint32_t word) const noexcept {
    auto& parameter = parameters_[sourceIndex][midi_ump::Channel(word)];
    const auto controller = (word >> 8) & 0x7Fu;
    const auto value = word & 0x7Fu;
    constexpr std::uint16_t rpn = 0x4000;
    constexpr std::uint16_t nrpn = 0x8000;
    constexpr std::uint16_t kindMask = 0xC000;
    constexpr std::uint16_t nullNumber = 0x3FFF;
    if (controller >= 98 && controller <= 101) {
        const auto kind = controller >= 100 ? rpn : nrpn;
        const auto shift = (controller & 1u) != 0 ? 7 : 0;
        auto current = parameter.load(std::memory_order_relaxed);
        std::uint16_t next;
        do {
            const auto number = (current & kindMask) == kind ? (current & nullNumber) : nullNumber;
            next = static_cast<std::uint16_t>(kind | (number & ~(0x7Fu << shift)) | (value << shift));
        } while (!parameter.compare_exchange_weak(current, next, std::memory_order_relaxed));
        return kind == rpn ? midi_ump::Rpn : midi_ump::Nrpn;
    }
    if (controller == 121) parameter.store(0, std::memory_order_relaxed);
    if (controller == 6 || controller == 38 || controller == 96 || controller == 97) {
        const auto current = parameter.load(std::memory_order_relaxed);
        if ((current & kindMask) == nrpn) return midi_ump::Nrpn;
        if ((current & kindMask) == rpn && (current & nullNumber) != nullNumber) return midi_ump::Rpn;
    }
    return midi_ump::OrdinaryControlChange;
}

bool MidiRoutingGraph::RouteActive(std::size_t routeIndex) const noexcept {
    return routeIndex < active_.size() && active_[routeIndex];
}

std::uint64_t MidiRoutingGraph::Forwarded(std::size_t routeIndex) const noexcept {
    return routeIndex < routeIds_.size() ? forwarded_[routeIndex].load(std::memory_order_relaxed) : 0;
}

std::uint64_t MidiRoutingGraph::Filtered(std::size_t routeIndex) const noexcept {
    return routeIndex < routeIds_.size() ? filtered_[routeIndex].load(std::memory_order_relaxed) : 0;
}

std::uint64_t MidiRoutingGraph::ChannelForwarded(std::size_t routeIndex, std::uint8_t channel) const noexcept {
    return routeIndex < routeIds_.size() && channel < 16
        ? channelForwarded_[routeIndex][channel].load(std::memory_order_relaxed) : 0;
}
