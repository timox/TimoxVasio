#include "connection_churn.h"

#include <cstdio>

using namespace ConnectionChurn;
using std::chrono::seconds;
using std::chrono::milliseconds;

namespace {
int failures = 0;
void check(bool ok, const char* what) {
    if (!ok) { std::fprintf(stderr, "FAIL: %s\n", what); ++failures; }
}
const std::string kSource = "virtual:TimoxVasio:100@1:output:1";
const std::string kDestination = "physical:{drv}:output:1";
const std::vector<AudioRoute> kNone;
const std::vector<AudioRoute> kOne{{"r", kSource, kDestination, 0.0, false}};

// Alternately creates and destroys the pair `count` times, `step` apart, origins taken in turn.
std::vector<Contested> alternate(Tracker& tracker, Clock::time_point& now, int count,
        const std::vector<Origin>& origins, Clock::duration step, bool present = false) {
    std::vector<Contested> became;
    for (int index = 0; index < count; ++index) {
        const auto result = present ? tracker.Record(kOne, kNone, origins[index % origins.size()], now)
                                    : tracker.Record(kNone, kOne, origins[index % origins.size()], now);
        became.insert(became.end(), result.begin(), result.end());
        present = !present;
        now += step;
    }
    return became;
}
}

int main() {
    const Origin gui{"websocket", 1, std::nullopt, std::nullopt};
    const Origin relay{"websocket", 2, std::string("relay-1"), 4242u};
    const Origin engine{};
    check(engine.kind == "engine", "the default origin is the engine");

    {
        // Two origins create/destroy the same pair: contested at the third alternation, once.
        Tracker tracker;
        Clock::time_point now{};
        auto became = alternate(tracker, now, 3, {gui, relay}, seconds(1));
        check(became.empty() && tracker.Current(now).empty(), "two alternations are no dispute");
        became = alternate(tracker, now, 1, {relay}, seconds(1), true);
        check(became.size() == 1, "the third alternation by two origins makes the pair contested");
        const auto current = tracker.Current(now);
        check(current.size() == 1, "the contested pair is listed");
        if (current.size() == 1) {
            const auto& entry = current[0];
            check(entry.sourceEndpointId == kSource && entry.destinationEndpointId == kDestination, "pair ends");
            check(entry.alternations == 3 && entry.windowMs == 10000, "alternations and window");
            check(entry.origins.size() == 2, "both origins are listed");
        }
        if (became.size() == 1) {
            const auto line = LogLine(became[0]);
            check(line.rfind("Connexion disput\xC3\xA9" "e : " + kSource, 0) == 0, "journal line names the pair");
            check(line.find("relay-1") != std::string::npos && line.find("4242") != std::string::npos,
                "journal line names the origins");
        }
        became = alternate(tracker, now, 2, {gui, relay}, seconds(1));
        check(became.empty(), "later alternations of the same episode emit nothing more");
        check(tracker.Current(now).size() == 1 && tracker.Current(now)[0].alternations == 5,
            "alternations keep counting in the window");
        now += seconds(11);
        check(tracker.Current(now).empty(), "the pair leaves once the window passes");
        became = alternate(tracker, now, 4, {gui, relay}, seconds(1));
        check(became.size() == 1, "a new episode after the window is reported again");
    }

    {
        // One origin that hesitates is no dispute.
        Tracker tracker;
        Clock::time_point now{};
        const auto became = alternate(tracker, now, 8, {relay}, milliseconds(100));
        check(became.empty() && tracker.Current(now).empty(), "a single origin is no dispute");
    }

    {
        // Alternations spaced beyond the window.
        Tracker tracker;
        Clock::time_point now{};
        const auto became = alternate(tracker, now, 8, {gui, relay}, seconds(6));
        check(became.empty() && tracker.Current(now).empty(), "alternations spaced beyond the window are no dispute");
    }

    {
        // The engine destroying the pair is an origin of its own.
        Tracker tracker;
        Clock::time_point now{};
        const auto became = alternate(tracker, now, 4, {gui, engine}, milliseconds(10));
        check(became.size() == 1, "engine destructions count as an origin");
    }

    {
        // Canonical comparison: a new route ID on the same pair is neither created nor destroyed.
        Tracker tracker;
        Clock::time_point now{};
        for (int index = 0; index < 8; ++index) {
            tracker.Record({{"a", kSource, kDestination, 0.0, false}}, {{"b", kSource, kDestination, -3.0, true}},
                index % 2 ? gui : relay, now);
            now += milliseconds(10);
        }
        check(tracker.Current(now).empty() && tracker.PairCount() == 0, "same pair under another ID is no change");
    }

    {
        // Memory is bounded: events per pair and number of pairs.
        Tracker tracker;
        Clock::time_point now{};
        alternate(tracker, now, 100, {gui, relay}, milliseconds(1));
        const auto current = tracker.Current(now);
        check(current.size() == 1 && current[0].alternations == kEventsPerPair - 1, "events per pair are capped");
        for (std::size_t index = 0; index < kMaximumPairs + 50; ++index) {
            const std::vector<AudioRoute> one{{"x", kSource, "physical:{drv}:output:" + std::to_string(index + 2), 0.0, false}};
            tracker.Record(kNone, one, gui, now);
            now += milliseconds(1);
        }
        check(tracker.PairCount() <= kMaximumPairs, "the number of pairs is capped");
    }

    if (failures) return 1;
    std::puts("ConnectionChurnTests passed");
    return 0;
}
