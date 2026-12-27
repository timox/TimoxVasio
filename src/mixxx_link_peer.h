#pragma once

#include "midi_link_session.h"
#include "link_control.h"
#include <mutex>

// A dedicated duplex MIDI group represents one Mixxx deck. Only the clock
// thread touches Link. MIDI input just assembles commands under a short lock.
struct MixxxLinkPeer {
    MidiLinkSession session;
    const std::string port;
    const bool discover;
    int deck = 0;
    bool transport = false;
    using Report = MixxxPeerStatus::Report;
    Report report; // Published by pump under the clock lock, like deck.

    MixxxLinkPeer(const std::string& id, double bpm, bool network,
                  const std::shared_ptr<std::atomic<bool>>& activity)
        : session(bpm, false, activity, "Mixxx via TimoxVasio"), port(id), discover(network) {}

    void receive(std::uint32_t word, std::int64_t now) {
        // MIDI 1.0 CC, channel 15. Even a reflected feedback frame (16,
        // CC20-25) with its channel rewritten cannot be a command.
        if ((word & 0xF0FF8080u) != 0x20BE0000u) return;
        const int cc = (word >> 8) & 127, value = word & 127;
        std::lock_guard<std::mutex> guard(mutex);
        if (cc == 30) {
            if (value != 0 && ((value & 7) < 1 || (value & 7) > 4 || value > 12)) return;
            if (value != presence || now >= until) {
                tempo = 0;
                playing = -1;
                next = 26;
            }
            // A report must follow one heartbeat, in order, within 100 ms.
            if (value != presence || now >= until) reportUntil = 0;
            reportNext = 40;
            reportDeadline = now + 100'000'000;
            presence = value;
            until = now + 1'500'000'000;
            return;
        }
        if (!presence || now >= until) return;
        // Observations are never tempo or transport commands.
        if (cc >= 40 && cc <= 48) {
            if (cc != reportNext || now >= reportDeadline) { reportNext = 0; return; }
            ++reportNext;
            if (cc == 40 || cc == 43) partialReport = 0;
            if (cc < 46) partialReport = partialReport * 128 + value;
            if (cc == 42) target = partialReport;
            if (cc == 46 && value <= 8 && (value == 1 || (target >= 2000 && target <= 30000)) &&
                    partialReport <= 99900) {
                received = {target, partialReport, value};
                reportUntil = now + 800'000'000;
            } else if (cc == 46) {
                reportNext = 0;
            }
            // Optional signed beat observation, only for this tracking report.
            if (cc == 47) partialReport = value;
            if (cc == 48 && received.status == 0)
                received.phaseCode = partialReport * 128 + value;
            return;
        }
        reportNext = 0;
        if (cc == 29 && (presence & 8) && value <= 1) playing = value;
        if (cc == 26) {
            partial = 0;
            next = 26;
            deadline = now + 100'000'000;
        }
        if (cc != next || now >= deadline) { next = 26; return; }
        partial = partial * 128 + value;
        if (++next == 29) {
            next = 26;
            if (partial >= 2000 && partial <= 30000) tempo = partial;
        }
    }

    bool connected() const { return deck && session.link.numPeers() > 0; }

    MixxxPeerStatus status() const { return {port, deck, transport, connected(), report}; }

    bool pump(std::int64_t now, bool& changed) {
        int flags, bpm, play;
        {
            std::lock_guard<std::mutex> guard(mutex);
            flags = now < until ? presence : 0;
            report = flags && now < reportUntil ? received : Report{};
            bpm = tempo;
            play = playing;
            tempo = 0;
            playing = -1;
        }
        auto& link = session.link;
        if (flags != (deck | (transport ? 8 : 0))) {
            deck = flags & 7;
            transport = (flags & 8) != 0;
            link.enableStartStopSync(transport);
            link.enable(deck && discover);
            changed = true;
        }
        if (!deck || (discover && !link.numPeers())) return false;
        if (bpm || (transport && play >= 0)) {
            auto state = link.captureAppSessionState();
            const auto time = link.clock().micros();
            if (bpm) state.setTempo(bpm / 100.0, time);
            if (transport && play >= 0) state.setIsPlaying(play != 0, time);
            link.commitAppSessionState(state);
        }
        return true;
    }

private:
    Report received;
    std::int64_t reportDeadline = 0, reportUntil = 0;
    int reportNext = 0, partialReport = 0, target = 0;
    std::mutex mutex;
    std::int64_t until = 0, deadline = 0;
    int presence = 0, tempo = 0, playing = -1, partial = 0, next = 26;
};
