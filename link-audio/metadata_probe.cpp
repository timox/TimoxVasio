// SPDX-License-Identifier: GPL-3.0
// Observe the official SDK callback before any Timox receive queue or renderer.
#include <ableton/LinkAudio.hpp>
#include <atomic>
#include <condition_variable>
#include <fstream>
#include <iomanip>
#include <iostream>
#include <mutex>
#include <sstream>
#include <vector>

template<class T> std::string text(const T& value) {
    std::ostringstream stream; stream << value; return stream.str();
}
int main(int argc,char** argv) try {
    if(argc!=4) throw std::runtime_error("metadata-probe CHANNEL_ID PEER_ID OUTPUT.csv (300 seconds)");
    std::ofstream output(argv[3],std::ios::out|std::ios::app);
    if(!output || output.tellp()!=0) throw std::runtime_error("output must be an empty writable file");
    using Info=ableton::LinkAudioSource::BufferHandle::Info;
    struct Row { Info info{}; int64_t arrival{},origin{}; bool mapped{}; };
    // shortcut: bounded five-minute metadata capture; fail on capacity, never discard records.
    std::vector<Row> rows(300000);
    size_t count=0;
    std::atomic<const char*> fault{nullptr};
    std::mutex mutex;
    std::condition_variable changed;
    bool channelsChanged=true;
    bool firstReceived=false;
    ableton::LinkAudio link(120,"Metadata probe");
    link.setChannelsChangedCallback([&]{
        { std::lock_guard<std::mutex> guard(mutex); channelsChanged=true; }
        changed.notify_one();
    });
    link.enableLinkAudio(true); link.enable(true);
    std::optional<ableton::ChannelId> id;
    const auto discovery=std::chrono::steady_clock::now()+std::chrono::seconds(10);
    std::unique_lock<std::mutex> lock(mutex);
    while(!id) {
        if(!changed.wait_until(lock,discovery,[&]{return channelsChanged;}))
            throw std::runtime_error("selected channel discovery deadline exceeded");
        channelsChanged=false;
        for(const auto& channel:link.channels()) if(text(channel.id)==argv[1]) {
            if(text(channel.peerId)!=argv[2]) throw std::runtime_error("selected channel peer differs from expected peer");
            id=channel.id;
        }
    }
    auto source=std::make_unique<ableton::LinkAudioSource>(link,*id,[&](auto buffer){
        if(fault.load()) return;
        const auto& info=buffer.info;
        const char* reason=nullptr;
        if(info.sampleRate!=48000 || info.numChannels!=2 || !info.numFrames || info.numFrames>4096)
            reason="expected stereo 48000 Hz and 1..4096 frames";
        else if(count && info.sessionId!=rows[0].info.sessionId) reason="source session changed during capture";
        else if(count==rows.size()) reason="metadata capture capacity exceeded";
        if(reason) {
            { std::lock_guard<std::mutex> guard(mutex); fault=reason; }
            changed.notify_one(); return;
        }
        auto& row=rows[count++]; row.info=info; row.arrival=link.clock().micros().count();
        const auto state=link.captureAppSessionState();
        const auto beat=info.beginBeats(state,4);
        row.mapped=bool(beat);
        if(beat) row.origin=state.timeAtBeat(*beat,4).count();
        if(count==1) {
            { std::lock_guard<std::mutex> guard(mutex); firstReceived=true; }
            changed.notify_one();
        }
    });
    const bool ready=changed.wait_for(lock,std::chrono::seconds(10),[&]{return firstReceived || fault.load();});
    if(!ready || fault.load()) {
        const auto reason=fault.load() ? fault.load() : "first SDK audio buffer deadline exceeded";
        lock.unlock();
        source.reset();
        throw std::runtime_error(reason);
    }
    std::cerr<<"CAPTURE_STARTED "<<argv[1]<<" "<<argv[2]<<std::endl;
    const auto end=std::chrono::steady_clock::now()+std::chrono::seconds(300);
    while(changed.wait_until(lock,end,[&]{return channelsChanged || fault.load();})) {
        if(fault.load()) break;
        channelsChanged=false;
        bool present=false;
        for(const auto& channel:link.channels())
            if(text(channel.id)==argv[1] && text(channel.peerId)==argv[2]) present=true;
        if(!present) { fault="selected channel or expected peer disappeared"; break; }
    }
    lock.unlock();
    source.reset(); // SDK setCallback quiesces the callback before rows are read.
    link.setChannelsChangedCallback([]{});
    output<<"count,frames,channels,rate,sessionBeatTime,tempo,sessionId,arrivalUs,mapped,originUs\n"<<std::setprecision(17);
    for(size_t i=0;i<count;++i) {
        const auto& r=rows[i]; const auto& b=r.info;
        output<<b.count<<','<<b.numFrames<<','<<b.numChannels<<','<<b.sampleRate<<','
            <<b.sessionBeatTime<<','<<b.tempo<<','<<b.sessionId<<','<<r.arrival<<','<<r.mapped<<','<<r.origin<<'\n';
    }
    output.close();
    if(!output) throw std::runtime_error("metadata output write failed");
    if(fault.load()) throw std::runtime_error(fault.load());
    if(!count) throw std::runtime_error("no SDK audio buffers received");
    std::cerr<<"CAPTURE_COMPLETE "<<count<<std::endl;
    return 0;
} catch(const std::exception& error) { std::cerr<<error.what()<<std::endl; return 1; }
