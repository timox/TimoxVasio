#pragma once

#include "persistent_routes.h"

#include <algorithm>
#include <chrono>
#include <cstdint>
#include <deque>
#include <map>
#include <optional>
#include <set>
#include <string>
#include <tuple>
#include <utility>
#include <vector>

// Pure detection of contested connections: the same pair of points created and destroyed again and
// again by at least two origins. Reported by the API and never acted on: it blocks no command, and
// the origin serves only this detection, never ownership.
namespace ConnectionChurn {

using Clock = std::chrono::steady_clock;
constexpr auto kWindow = std::chrono::seconds(10);
constexpr std::size_t kMinimumAlternations = 3;
constexpr std::size_t kMinimumOrigins = 2;
// Memory bounds: the last events of each pair, and the number of pairs followed.
constexpr std::size_t kEventsPerPair = 16;
constexpr std::size_t kMaximumPairs = 256;

// Who caused a change: an API connection (websocket with its id, plus clientId and pid when that
// connection published a client routing), HTTP, or the engine itself.
struct Origin {
    std::string kind = "engine";
    std::optional<std::uint64_t> connectionId;
    std::optional<std::string> clientId;
    std::optional<std::uint32_t> pid;
    auto Key() const { return std::tie(kind, connectionId, clientId, pid); }
    bool operator<(const Origin& other) const { return Key() < other.Key(); }
    bool operator==(const Origin& other) const { return Key() == other.Key(); }
};

struct Contested {
    std::string sourceEndpointId;
    std::string destinationEndpointId;
    std::size_t alternations = 0;
    std::uint32_t windowMs = static_cast<std::uint32_t>(std::chrono::milliseconds(kWindow).count());
    std::vector<Origin> origins;
};

class Tracker {
public:
    // Records the creations and destructions between two configured route lists (stored form, compared
    // by source and destination) and returns the pairs that became contested with them.
    std::vector<Contested> Record(const std::vector<AudioRoute>& before, const std::vector<AudioRoute>& after,
            const Origin& origin, Clock::time_point now) {
        std::set<Pair> old, current;
        for (const auto& route : before) old.emplace(route.sourceEndpointId, route.destinationEndpointId);
        for (const auto& route : after) current.emplace(route.sourceEndpointId, route.destinationEndpointId);
        std::vector<Contested> became;
        const auto change = [&](const Pair& pair, bool created) {
            auto& history = pairs_[pair];
            const bool was = history.contested && IsContested(Assess(pair, history, now));
            Prune(history, now);
            history.events.push_back({now, created, origin});
            if (history.events.size() > kEventsPerPair) history.events.pop_front();
            auto assessed = Assess(pair, history, now);
            history.contested = IsContested(assessed);
            if (history.contested && !was) became.push_back(std::move(assessed));
        };
        for (const auto& pair : current) if (!old.count(pair)) change(pair, true);
        for (const auto& pair : old) if (!current.count(pair)) change(pair, false);
        Bound(now);
        return became;
    }

    std::vector<Contested> Current(Clock::time_point now) const {
        std::vector<Contested> result;
        for (const auto& [pair, history] : pairs_) {
            auto assessed = Assess(pair, history, now);
            if (IsContested(assessed)) result.push_back(std::move(assessed));
        }
        return result;
    }

    std::size_t PairCount() const { return pairs_.size(); }

private:
    using Pair = std::pair<std::string, std::string>;
    struct Event { Clock::time_point at; bool created; Origin origin; };
    struct History { std::deque<Event> events; bool contested = false; };
    std::map<Pair, History> pairs_;

    static bool IsContested(const Contested& assessed) {
        return assessed.alternations >= kMinimumAlternations && assessed.origins.size() >= kMinimumOrigins;
    }
    static bool InWindow(const Event& event, Clock::time_point now) { return now - event.at <= kWindow; }
    static void Prune(History& history, Clock::time_point now) {
        while (!history.events.empty() && !InWindow(history.events.front(), now)) history.events.pop_front();
    }
    // Alternations in the window, and the distinct origins of their events.
    static Contested Assess(const Pair& pair, const History& history, Clock::time_point now) {
        Contested result{pair.first, pair.second};
        std::set<Origin> origins;
        for (std::size_t index = 1; index < history.events.size(); ++index) {
            const auto& previous = history.events[index - 1];
            const auto& event = history.events[index];
            if (!InWindow(previous, now) || !InWindow(event, now) || previous.created == event.created) continue;
            ++result.alternations;
            origins.insert(previous.origin);
            origins.insert(event.origin);
        }
        result.origins.assign(origins.begin(), origins.end());
        return result;
    }
    // Drops the pairs with nothing left in the window, then the pairs whose last event is oldest.
    void Bound(Clock::time_point now) {
        if (pairs_.size() <= kMaximumPairs) return;
        for (auto it = pairs_.begin(); it != pairs_.end();) {
            Prune(it->second, now);
            it = it->second.events.empty() ? pairs_.erase(it) : std::next(it);
        }
        while (pairs_.size() > kMaximumPairs)
            pairs_.erase(std::min_element(pairs_.begin(), pairs_.end(), [](const auto& a, const auto& b) {
                return a.second.events.back().at < b.second.events.back().at;
            }));
    }
};

inline std::string OriginText(const Origin& origin) {
    auto text = origin.kind;
    if (origin.connectionId) text += " " + std::to_string(*origin.connectionId);
    if (origin.clientId) text += " client " + *origin.clientId;
    if (origin.pid) text += " pid " + std::to_string(*origin.pid);
    return text;
}

// « Connexion disputée : <source> → <destination> (<n> alternances en 10 s ; origines : …) »
inline std::string LogLine(const Contested& contested) {
    std::string origins;
    for (const auto& origin : contested.origins) origins += (origins.empty() ? "" : ", ") + OriginText(origin);
    return "Connexion disput\xC3\xA9" "e : " + contested.sourceEndpointId + " \xE2\x86\x92 " +
        contested.destinationEndpointId + " (" + std::to_string(contested.alternations) + " alternances en " +
        std::to_string(contested.windowMs / 1000) + " s ; origines : " + origins + ")";
}

}
