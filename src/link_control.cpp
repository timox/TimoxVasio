#include "midi_link_session.h"
#include "link_control.h"
#include "mixxx_link_peer.h"
#include <nlohmann/json.hpp>
#include <ableton/link/Phase.hpp>
#include <sstream>
#ifdef TIMOX_COMPANION_AUDIO
#include "../link-audio/windows_client.h"
#endif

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
                         const std::string& publisher, bool discover, const MixxxLinkPeer* peer,
                         std::int64_t queuedThroughUs) {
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
#ifdef TIMOX_COMPANION_AUDIO
            if (update.contains("audio")) {
                if (!companionProcess || !standalone)
                    return fail(409, "Start MIDI module and enable standalone Link first");
                auto& command = update.at("audio");
                if (!command.is_object() || !command.contains("op")) return fail(400, "Expected audio operation");
                if (command.at("revision") != audioRevision)
                    return fail(409,"Link audio revision changed");
                if (command.at("op") == "open") {
                    auto n=command.at("frames");
                    if (!n.is_number_unsigned() || n<1 || n>timox_link::maximum)
                        return fail(400,"Expected 1..4096 frames at 48000 Hz");
                    if (!ports) ports=std::make_shared<LinkPorts>(standalone->link,n.get<unsigned>(),activityChanged);
                    else if (ports->frames!=n || ports->error) return fail(409,"SDK format changed or client failed");
                } else if (!ports) return fail(409,"Open Link ports first");
                else if (command.at("op")=="close") ports.reset();
                else {
                    try { ports->change(command); }
                    catch (const std::runtime_error& e) { return fail(409,e.what()); }
                }
                ++audioRevision;
            } else
#endif
            if (update.contains("standalone") && update.at("standalone").is_boolean()) {
                if (update.at("standalone") == true) {
                    if (!standalone) standalone = routed ? routed : std::make_shared<MidiLinkSession>(120, discover, activityChanged);
                    standalone->link.enableStartStopSync(true);
                } else {
                    if (ports) return fail(409,"Close Link audio ports first");
                    if (routed) routed->link.enableStartStopSync(sync);
                    standalone.reset();
                }
            } else {
                const bool tempo = update.contains("bpm") && update.at("bpm").is_number() &&
                    update.at("bpm") >= 20 && update.at("bpm") <= 300;
                const bool onBar = update.contains("startOnBar") && update.at("startOnBar").is_boolean();
                if (!tempo && !onBar && !(update.contains("playing") && update.at("playing").is_boolean()))
                    return fail(400, "Expected standalone, playing, startOnBar or a tempo from 20 to 300 BPM");
                if (!standalone) return fail(409, "Enable standalone Link first");
                if (!publisher.empty()) return fail(409, "Release the MIDI tempo source first");
                auto& link = standalone->link;
                auto state = link.captureAppSessionState();
                const auto now = link.clock().micros();
                const bool pending = MidiLinkSession::startPending(state, now);
                const bool cancel = onBar && !update.at("startOnBar").get<bool>();
                if (cancel && !pending)
                    return fail(409, "No pending Link start to cancel. Use Stop to stop playback.");
                if (pending) {
                    if (tempo || (!onBar && update.at("playing") == true))
                        return fail(409, "Cancel the scheduled Link start first");
                    if (MidiLinkTransport::reachesLaunch(queuedThroughUs, state.timeForIsPlaying().count()))
                        return fail(409, "MIDI Start already queued. Cannot cancel. Use Stop after launch.");
                }
                if (tempo) state.setTempo(update.at("bpm").get<double>(), now);
                else if (cancel) state.setIsPlaying(false, now);
                else if (onBar) {
                    if (state.isPlaying()) return fail(409, "Stop Link before scheduling another start");
                    // Schedule transport on the existing timeline without resetting any peer's phase.
                    using ableton::link::Beats;
                    constexpr double q = MidiLinkTransport::kQuantum;
                    // Never target a downbeat whose F8 has already entered a MIDI queue.
                    const auto after = std::max(now, std::chrono::microseconds(queuedThroughUs));
                    const auto beat = ableton::link::nextPhaseMatch(
                        Beats{state.beatAtTime(after + std::chrono::microseconds(2), q)}, Beats{0.0}, Beats{q});
                    state.setIsPlaying(true, state.timeAtBeat(beat.floating(), q));
                } else state.setIsPlaying(update.at("playing").get<bool>(), now);
                link.commitAppSessionState(state);
            }
        }
        const auto session = standalone ? standalone : routed;
        Json result{{"enabled", bool(session)}, {"standalone", bool(standalone)},
                    {"routed", bool(routed)}, {"publisher", publisher}};
        if (peer) result["mixxxPeer"] = peer->status();
        if (session) {
            auto& link = session->link;
            const auto state = link.captureAppSessionState();
            result["bpm"] = state.tempo();
            const auto now = link.clock().micros();
            const bool waiting = MidiLinkSession::startPending(state, now);
            result["playing"] = state.isPlaying() && !waiting;
            if (waiting) result["startInMs"] = (state.timeForIsPlaying() - now).count() / 1000.0;
            result["peers"] = link.numPeers();
#ifdef TIMOX_COMPANION_AUDIO
            if (companionProcess && standalone) {
                result["audioRevision"]=audioRevision;
                result["audio"]=ports ? ports->status() : Json(nullptr);
            }
#endif
            // The public channel list identifies publishers, not every tempo peer.
            auto& providers = result["channelProviders"] = Json::object();
            for (const auto& channel : link.channels()) {
                std::ostringstream key;
                key << channel.peerId;
                auto& provider = providers[key.str()];
                provider["peerName"] = channel.peerName;
                provider["channels"].push_back(channel.name);
                std::ostringstream channelKey;
                channelKey << channel.id;
                provider["ids"].push_back(channelKey.str());
            }
            result["phase"] = state.phaseAtTime(now, MidiLinkTransport::kQuantum);
        }
        response = result.dump();
        return 200;
    } catch (const Json::exception& e) { return fail(400, e.what()); }
    catch (const std::exception& e) { return fail(503, e.what()); }
}
