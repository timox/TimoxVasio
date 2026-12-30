// SPDX-License-Identifier: GPL-3.0
#pragma once
#include <ableton/link/Phase.hpp>
#include <nlohmann/json.hpp>
#include <chrono>

namespace timox_link {
template<class Session>
double nextQuantumBeat(const Session& state,std::chrono::microseconds after,double quantum){
    using ableton::link::Beats;
    return ableton::link::nextPhaseMatch(Beats{state.beatAtTime(after+std::chrono::microseconds(2),quantum)},
        Beats{0.0},Beats{quantum}).floating();
}
// Every field describes this exact captured SDK state and this local clock instant.
template<class Session>
nlohmann::json timelineObservation(const Session& state,std::chrono::microseconds now,double quantum){
    const auto next=nextQuantumBeat(state,now,quantum);
    using ableton::link::Beats;
    const Beats beat{state.beatAtTime(now,quantum)};
    const auto first=(beat-ableton::link::phase(beat,Beats{quantum})).floating();
    return {{"observedAtUs",std::to_string(now.count())},{"clock","link-local-monotonic"},
        {"beat",state.beatAtTime(now,quantum)},{"phase",state.phaseAtTime(now,quantum)},{"quantum",quantum},
        {"nextQuantumBeat",next},{"nextQuantumAtUs",std::to_string(state.timeAtBeat(next,quantum).count())},
        {"quantumStartBeat",first},{"quantumStartAtUs",std::to_string(state.timeAtBeat(first,quantum).count())},
        {"transportAtUs",std::to_string(state.timeForIsPlaying().count())}};
}
}
