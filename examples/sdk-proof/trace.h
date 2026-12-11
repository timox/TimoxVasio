#pragma once
#include "core.h"
#include <algorithm>
#include <limits>
namespace proof {
constexpr std::uint64_t kSignalPeriod=(1u<<20)-1;
constexpr float kSignalScale=8388608.f;
inline Stereo signal(std::uint64_t frame) noexcept {
    const auto value=static_cast<float>(frame%kSignalPeriod+1)/kSignalScale;
    return {value,-value};
}
struct AudioTrace {
    std::uint64_t valid=0,errors=0,gaps=0,silenceAfterSignal=0;
    std::uint64_t pendingSilence=0,interiorSilenceFrames=0;
    std::uint64_t firstFrame=0,next=0,minDelay=std::numeric_limits<std::uint64_t>::max(),maxDelay=0;
    void observe(Stereo sample,std::uint64_t sentFrame) noexcept {
        if(sample.left==0 && sample.right==0){if(valid){++silenceAfterSignal;++pendingSilence;}return;}
        const auto scaled=sample.left*kSignalScale;
        if(!std::isfinite(scaled)||scaled<1||scaled>kSignalPeriod || std::floor(scaled)!=scaled ||
            sample.right!=-sample.left){++errors;return;}
        const auto frame=static_cast<std::uint64_t>(scaled)-1;
        interiorSilenceFrames+=pendingSilence;pendingSilence=0;
        if(!valid)firstFrame=frame;
        if(valid && frame!=next) {
            const auto distance=(frame+kSignalPeriod-next)%kSignalPeriod;
            if(distance<kSignalPeriod/2)gaps+=distance;else ++errors;
        }
        next=(frame+1)%kSignalPeriod;++valid;
        const auto delay=(sentFrame+kSignalPeriod-frame)%kSignalPeriod;
        minDelay=std::min(minDelay,delay);maxDelay=std::max(maxDelay,delay);
    }
};
constexpr unsigned kMidiMessages=98;
constexpr std::int64_t kMidiSpacingNs=20833333; // 120 BPM, 24 PPQN.
inline std::uint32_t midiMessage(unsigned index) noexcept {
    if(index==0)return 0x10fa0000;
    if(index==97)return 0x10fc0000;
    if(index>=49)return 0x10f80000;
    const auto channel=(index-1)/3,kind=(index-1)%3;
    if(kind==0)return 0x20903c64|(channel<<16);
    if(kind==1)return 0x20b00100|(channel<<16)|channel;
    return 0x20803c00|(channel<<16);
}
struct MidiTrace {
    unsigned received=0,errors=0,clockTicks=0;
    std::int64_t firstClockNs=0,lastClockNs=0,minClockIntervalNs=INT64_MAX,maxClockIntervalNs=0;
    void observe(std::uint32_t word,std::int64_t timeNs) noexcept {
        if(received>=kMidiMessages || word!=midiMessage(received))++errors;
        ++received;
        if(word!=0x10f80000)return;
        if(clockTicks && timeNs<=lastClockNs)++errors;
        if(clockTicks && timeNs>lastClockNs){const auto interval=timeNs-lastClockNs;
            minClockIntervalNs=std::min(minClockIntervalNs,interval);maxClockIntervalNs=std::max(maxClockIntervalNs,interval);}
        if(!clockTicks)firstClockNs=timeNs;
        lastClockNs=timeNs;++clockTicks;
    }
};
}
