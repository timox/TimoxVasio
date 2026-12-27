#include "midi_link_session.h"
#include "link_control.h"
#include "mixxx_link_peer.h"
#include <nlohmann/json.hpp>
#include <sstream>

using Json = nlohmann::json;

void LinkControl::resume(double bpm, bool playing) {
    auto session = std::make_shared<MidiLinkSession>(bpm, false, activityChanged);
    session->link.enableStartStopSync(true);
    if (playing) {
        auto state = session->link.captureAppSessionState();
        state.setIsPlaying(true, session->link.clock().micros());
        session->link.commitAppSessionState(state);
    }
    session->link.enable(true);
    standalone = std::move(session);
}

int LinkControl::request(const std::string& body, std::string& response,
                         std::shared_ptr<MidiLinkSession> routed, bool sync,
                         const std::string& publisher, bool discover, const MixxxLinkPeer* peer) {
    const auto fail = [&](int status, const char* message) {
        response = Json{{"code", status == 400 ? "INVALID_REQUEST" : "LINK_UNAVAILABLE"},
                        {"message", message}}.dump();
        return status;
    };
    try {
        if (!body.empty()) {
            const auto update = Json::parse(body, nullptr, false);
            if (!update.is_object() || update.size() != 1)
                return fail(400, "Expected one Link setting");
            if (update.contains("standalone") && update.at("standalone").is_boolean()) {
                if (update.at("standalone") == true) {
                    if (!standalone) standalone = routed ? routed : std::make_shared<MidiLinkSession>(120, discover, activityChanged);
                    standalone->link.enableStartStopSync(true);
                } else {
                    if (routed) routed->link.enableStartStopSync(sync);
                    standalone.reset();
                }
            } else {
                const bool tempo = update.contains("bpm") && update.at("bpm").is_number() &&
                    update.at("bpm") >= 20 && update.at("bpm") <= 300;
                if (!tempo && !(update.contains("playing") && update.at("playing").is_boolean()))
                    return fail(400, "Expected standalone, playing or a tempo from 20 to 300 BPM");
                if (!standalone) return fail(409, "Enable standalone Link first");
                if (!publisher.empty()) return fail(409, "Release the MIDI tempo source first");
                auto& link = standalone->link;
                auto state = link.captureAppSessionState();
                const auto now = link.clock().micros();
                if (tempo) state.setTempo(update.at("bpm").get<double>(), now);
                else state.setIsPlaying(update.at("playing").get<bool>(), now);
                link.commitAppSessionState(state);
            }
        }
        const auto session = standalone ? standalone : routed;
        Json result{{"enabled", bool(session)}, {"standalone", bool(standalone)},
                    {"routed", bool(routed)}, {"publisher", publisher}};
        if (peer) {
            result["mixxxPeer"] = {{"port", peer->port}, {"deck", peer->deck},
                {"transport", peer->transport}, {"connected", peer->connected()}};
            const auto& report = peer->report;
            if (report.status >= 0) {
                static constexpr const char* reasons[] = {"tracking", "noFrame", "paused", "scratch",
                    "sync", "noGrid", "range", "rateRejected"};
                result["mixxxPeer"]["report"] = {{"target", report.target / 100.0},
                    {"measured", report.measured / 100.0}, {"state", reasons[report.status]}};
            }
        }
        if (session) {
            auto& link = session->link;
            const auto state = link.captureAppSessionState();
            result["bpm"] = state.tempo();
            result["playing"] = state.isPlaying();
            result["peers"] = link.numPeers();
            // The public channel list identifies publishers, not every tempo peer.
            auto& providers = result["channelProviders"] = Json::object();
            for (const auto& channel : link.channels()) {
                std::ostringstream key;
                key << channel.peerId;
                auto& provider = providers[key.str()];
                provider["peerName"] = channel.peerName;
                provider["channels"].push_back(channel.name);
            }
            result["phase"] = state.phaseAtTime(link.clock().micros(), MidiLinkTransport::kQuantum);
        }
        response = result.dump();
        return 200;
    } catch (const std::exception& e) { return fail(503, e.what()); }
}
