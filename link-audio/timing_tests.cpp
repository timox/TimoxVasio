// SPDX-License-Identifier: GPL-3.0
#include "audio.h"
#include "block_clock.h"
#include "pipewire_time.h"
#include <iostream>

#define CHECK(test) do { if (!(test)) throw std::runtime_error(#test); } while (0)
using namespace timox_link;

int main() try {
    BlockClock clock;
    AudioBlockTime stamp{0,1000000000,7,240,AudioTimebaseSource::Wasapi};
    CHECK(!clock.advance(stamp,rate,480));
    CHECK(clock.capture==Time(1005000) && clock.playback==Time(1015000));
    stamp.offsetFrames+=240;
    CHECK(!clock.advance(stamp,rate,480) && clock.capture==Time(1010000));
    CHECK(clock.advance(stamp,rate,480));
    for(unsigned i=1;i<=30;++i) {
        stamp.position=i*4801;
        stamp.hostNs+=100000000;
        stamp.offsetFrames=0;
        CHECK(!clock.advance(stamp,rate,480));
    }
    CHECK(std::abs(clock.reference.Current().measuredRate-48010)<0.01);
    ++stamp.generation;
    stamp.position+=4801;
    stamp.hostNs+=100000000;
    CHECK(clock.advance(stamp,rate,480));

    pw_time t{};
    t.now=2000000000;
    t.rate={1,96000};
    t.delay=960;
    t.queued=480;
    t.buffered=240;
    spa_buffer buffer{};
    pw_buffer b{};
    b.buffer=&buffer;
    b.time=1900000000;
    CHECK(firstSampleNs(t,b,rate,true,false)==1885000000);
    CHECK(firstSampleNs(t,b,rate,false,false)==2025000000);
    CHECK(!firstSampleNs(t,b,rate,true,true));
    spa_meta_header header{};
    header.pts=1800000000;
    spa_meta meta{SPA_META_Header,sizeof(header),&header};
    buffer.metas=&meta;
    buffer.n_metas=1;
    CHECK(firstSampleNs(t,b,rate,true,true)==header.pts);

    // Use the SDK's own conversion to construct a received packet without a LAN.
    LinkAudio link(120,"offline");
    auto state=link.captureAppSessionState();
    const auto start=link.clock().micros();
    Receive rx(1,80);
    CHECK(rx.writer.retainSlot());
    auto& block=*rx.writer[0];
    block.info.sessionId=ableton::detail::linkApiState(state).timelineSessionId;
    block.info.sessionBeatTime=ableton::detail::sessionTimelineBeatAtLocalBeat(
        state,state.beatAtTime(start,quantum),quantum).floating();
    block.info.numFrames=480;
    std::fill_n(block.samples.data(),480,1234);
    rx.writer.releaseSlot();
    float samples[240];
    rx.process(samples,240,state,start);
    CHECK(!rx.frames);
    state.setTempo(75,start+Time(40000));
    rx.process(samples,240,state,start+Time(80000));
    CHECK(rx.frames==240);
    state.setTempo(160,start+Time(83000));
    rx.process(samples,240,state,start+Time(85000));
    CHECK(rx.frames==480 && rx.signal==480 && !rx.late);
    return 0;
} catch(const std::exception& e){std::cerr<<e.what()<<'\n';return 1;}
