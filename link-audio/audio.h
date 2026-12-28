// SPDX-License-Identifier: GPL-3.0
// Based on Ableton LinkAudioRenderer (Copyright 2025 Ableton AG, GPL-2.0-or-later).
#pragma once
#include "../src/drift_resampler.h"
#include <ableton/LinkAudio.hpp>
#include <ableton/link_audio/Queue.hpp>
#include <ableton/util/FloatIntConversion.hpp>
#include <nlohmann/json.hpp>
#include <sstream>
#include <atomic>
#include <memory>
#include <optional>

namespace timox_link {
using namespace ableton;
using Json = nlohmann::json;
using Handle = LinkAudioSource::BufferHandle;
using Time = std::chrono::microseconds;
constexpr unsigned rate=48000, maximum=4096;
constexpr double quantum=4;
inline std::string key(const ChannelId& id) {
    std::ostringstream s;
    s << id;
    return s.str();
}
inline Json providers(LinkAudio& link) {
    Json result=Json::object();
    for(auto& c:link.channels()) {
        auto& p=result[key(c.peerId)];
        p["peerName"]=c.peerName;
        p["channels"].push_back({{"id",key(c.id)},{"name",c.name}});
    }
    return result;
}

struct Meter {
    std::atomic<uint64_t> frames{},signal{},rejected{},lastUs{};
    std::atomic<const char*> fault{nullptr};
    void fail(const char* reason) {
        const char* empty=nullptr;
        fault.compare_exchange_strong(empty,reason);
    }
    void record(size_t n,bool audible,Time time) {
        frames+=n;
        if(audible) signal+=n;
        if(n) lastUs=time.count();
    }
    Json status(Time now) const {
        auto error=fault.load();
        auto last=lastUs.load();
        return {{"frames",frames.load()},{"signalBlockFrames",signal.load()},
            {"rejectedBlocks",rejected.load()},{"error",error?Json(error):Json(nullptr)},
            {"active",!error && last && now.count()-int64_t(last)<500000}};
    }
};
struct Send:Meter {
    LinkAudioSink sink;
    const unsigned channels;
    Send(LinkAudio& link,std::string name,unsigned width):sink(link,name,maximum*width),channels(width){}
    void process(const float* in,size_t n,const LinkAudio::SessionState& state,Time start) {
        if(fault || !n) return;
        LinkAudioSink::BufferHandle b(sink);
        if(!b || n>b.maxNumSamples/channels) { ++rejected; return; }
        bool audible=false;
        for(size_t i=0;i<n*channels;++i) {
            b.samples[i]=util::floatToInt16(std::isfinite(in[i])?in[i]:0.f);
            audible|=b.samples[i]!=0;
        }
        if(b.commit(state,state.beatAtTime(start,quantum),quantum,n,channels,rate))
            record(n,audible,start);
        else ++rejected;
    }
};
struct Receive:Meter {
    struct Block { Handle::Info info{}; std::optional<Time> origin; std::array<float,maximum*2> samples{}; };
    // SDK network thread -> single graph render thread. No SDK sample pointer escapes.
    using Queue=link_audio::Queue<Block>;
    Queue queue{128,{}};
    Queue::Writer writer=queue.writer();
    Queue::Reader reader=queue.reader();
    const unsigned channels;
    const Time offset;
    uint64_t previous=0;
    bool seen=false;
    std::atomic<uint64_t> received{},missing{},silenced{},foreign{},late{};
    size_t cursor=0;
    // The local output clock owns the callback. Adjust only the received PCM.
    // 97 taps put the centre of the filter exactly 48 frames (1 ms) behind
    // the input. Read that millisecond early, inside the requested offset.
    DriftResampler src;
    const Time filterDelay;
    const double targetFrames;
    FillLevelController controller;
    std::atomic<double> correctionPpm{};
    uint64_t expected=0;
    bool continuous=false;
    Receive(unsigned width,unsigned ms):channels(width),offset(ms*1000),src(width,1.,97),
        filterDelay(std::llround(src.DelayInputFrames()*1e6/rate)),targetFrames(ms*(rate/1000.)),
        controller(FillLevelController::Direction::Render,targetFrames,3e-6,1e-6){}
    void ingest(Handle b) {
        if(fault) return;
        const auto& i=b.info;
        if(i.numChannels!=channels || i.sampleRate!=rate || !i.numFrames || i.numFrames>maximum) {
            fail("expected selected channel count, 48000 Hz and 1..4096 frames"); return;
        }
        if(seen && i.count<=previous) { ++rejected; return; }
        if(seen) missing+=i.count-previous-1;
        previous=i.count;
        seen=true;
        received+=i.numFrames;
        if(!writer.retainSlot()) { ++rejected; return; }
        auto& slot=*writer[0];
        slot.info=i;
        for(size_t k=0;k<i.numFrames*channels;++k)
            slot.samples[k]=util::int16ToFloat<float>(b.samples[k]);
        writer.releaseSlot();
    }
    void process(float* out,size_t n,const LinkAudio::SessionState& state,Time start) {
        std::fill_n(out,n*channels,0.f);
        size_t used=0,position=0;
        bool adjusted=false;
        const auto target=start-offset+filterDelay;
        // Link supplies the origin. The local sample clock determines how
        // much PCM to consume, independent of changes in musical tempo.
        // Only consume the slots already available at the start of this cycle.
        while(reader.retainSlot()) {
            auto& block=*reader[reader.numRetainedSlots()-1];
            const auto begin=block.info.beginBeats(state,quantum);
            // Resolve once, before a tempo change can move queued audio.
            block.origin=begin ? std::optional<Time>(state.timeAtBeat(*begin,quantum)) : std::nullopt;
        }
        while(!fault && position<n && reader.numRetainedSlots()) {
            const auto& b=*reader[0];
            if(!b.origin || !b.info.beginBeats(state,quantum)) {
                ++foreign;
                src.Reset();
                correctionPpm=0.;
                continuous=false;
            } else {
                const double at=(*b.origin-target).count()*(rate/1e6);
                // Signed distance of the next unread input from its scheduled
                // position. Packet arrival jitter is absent from this measurement.
                const double lead=at+cursor-position;
                // A missing sequence or a large jump is not oscillator drift.
                if(b.info.count!=expected || std::abs(lead)>=std::min(targetFrames,rate*.01))
                    continuous=false;
                if(!continuous) {
                    const auto first=std::llround(at);
                    if(first+int64_t(cursor)>=int64_t(n)) break;
                    const auto skipped=std::min<size_t>(b.info.numFrames,
                        size_t(std::max<int64_t>(0,int64_t(position)-first)));
                    if(skipped>cursor) {late+=skipped-cursor;cursor=skipped;}
                    if(cursor<b.info.numFrames) {
                        const auto next=size_t(first+int64_t(cursor));
                        // Finish the old filter only inside the actual gap.
                        used+=src.Flush(out+position*channels,uint32_t(next-position));
                        position=next;
                        src.Reset();
                        correctionPpm=0.;
                        continuous=true;
                    }
                } else if(!adjusted) {
                    // Older audio means excess buffered time. Consume more input
                    // per local frame. Both rates are nominally 48 kHz.
                    src.SetRatio(controller.Update(targetFrames-lead,double(n)/rate));
                    correctionPpm=(src.Ratio()-1.)*1e6;
                    adjusted=true;
                }
                if(cursor<b.info.numFrames) {
                    const auto progress=src.Process(b.samples.data()+cursor*channels,
                        uint32_t(b.info.numFrames-cursor),out+position*channels,uint32_t(n-position));
                    position+=progress.produced;
                    used+=progress.produced;
                    cursor+=progress.consumed;
                    expected=b.info.count;
                    if(cursor<b.info.numFrames) break;
                    ++expected;
                }
            }
            cursor=0;
            reader.releaseSlot();
        }
        // Drain the FIR tail if input ends, including across short callbacks.
        if(position<n) {
            used+=src.Flush(out+position*channels,uint32_t(n-position));
            continuous=false;
        }
        const bool audible=std::any_of(out,out+n*channels,[](float x){return x!=0;});
        silenced+=n-used;
        record(used,audible,start);
    }
    Json status(Time now) const {
        auto s=Meter::status(now);
        s.update({{"offsetMs",offset.count()/1000},{"receivedFrames",received.load()},
            {"silencedFrames",silenced.load()},{"missingSequences",missing.load()},
            {"correctionPpm",correctionPpm.load()},{"filterDelayUs",filterDelay.count()},
            {"foreignBlocks",foreign.load()},{"lateFrames",late.load()}});
        return s;
    }
};
struct Subscription {
    const std::string id;
    std::shared_ptr<Receive> audio;
    std::unique_ptr<LinkAudioSource> source;
    Subscription(LinkAudio& link,std::string selected,unsigned width,unsigned ms)
        :id(selected),audio(std::make_shared<Receive>(width,ms)) {
        for(auto& c:link.channels()) if(key(c.id)==id) {
            source=std::make_unique<LinkAudioSource>(link,c.id,[a=audio](Handle h){a->ingest(h);});
            return;
        }
        throw std::runtime_error("channel ID unavailable");
    }
    void changed(LinkAudio& link) {
        for(auto& c:link.channels()) if(key(c.id)==id) return;
        audio->fail("channel withdrawn");
        source.reset();
    }
};
}
