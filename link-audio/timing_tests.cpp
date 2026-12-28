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
    auto packet=[&](Receive& receiver,Time when,unsigned seq) {
        CHECK(receiver.writer.retainSlot());
        auto& block=*receiver.writer[0];
        block.info.count=seq;
        block.info.sessionId=ableton::detail::linkApiState(state).timelineSessionId;
        block.info.sessionBeatTime=ableton::detail::sessionTimelineBeatAtLocalBeat(
            state,state.beatAtTime(when,quantum),quantum).floating();
        block.info.numFrames=480;
        std::fill_n(block.samples.data(),480,0.25f);
        receiver.writer.releaseSlot();
    };
    packet(rx,start,1);
    float samples[480];
    rx.process(samples,240,state,start);
    CHECK(!rx.frames);
    state.setTempo(75,start+Time(40000));
    rx.process(samples,240,state,start+Time(75000));
    CHECK(rx.frames==48);
    rx.process(samples,240,state,start+Time(80000));
    CHECK(samples[0]>.2f && samples[239]>.24f);
    state.setTempo(160,start+Time(83000));
    rx.process(samples,240,state,start+Time(85000));
    CHECK(samples[0]>.24f && samples[239]>.2f && !rx.late);
    rx.process(samples,240,state,start+Time(90000));
    CHECK(!samples[239]);

    // Simulate independent oscillators. Each pull is driven by the local
    // output, while source timestamps and packet cadence drift together.
    for(double ppm:{-500.,500.}){
        Receive receiver(1,80);
        const double speed=1.+ppm/1e6;
        unsigned sent=0;
        for(unsigned i=0;i<12000;++i){
            const auto time=start+Time(i*10000);
            while(sent<=i*speed){
                packet(receiver,start+Time(std::llround(sent*10000./speed)),sent);
                ++sent;
            }
            receiver.process(samples,480,state,time);
            if(i>=9) CHECK(*std::min_element(samples,samples+480)>.24f);
        }
        std::cout<<"sender ppm "<<ppm<<" output/input ppm "<<receiver.correctionPpm.load()<<'\n';
        CHECK(!receiver.late && std::abs(receiver.correctionPpm.load()+ppm)<25);
    }
    return 0;
} catch(const std::exception& e){std::cerr<<e.what()<<'\n';return 1;}
