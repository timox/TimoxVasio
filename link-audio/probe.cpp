// Independent LinkAudioHut-style test peer. Synthetic samples only, private test session.
#include <ableton/LinkAudio.hpp>
#include <atomic>
#include <iostream>
#include <sstream>
#include <thread>

int main(int argc,char** argv){
    if(argc!=2){std::cerr<<"probe RETURN_CHANNEL_ID\n";return 2;}
    std::atomic<unsigned long> exact{},total{};
    ableton::LinkAudio link(120,"Probe");
    link.enableLinkAudio(true);
    link.enable(true);
    ableton::LinkAudioSink left(link,"Test",960),other(link,"Test",960);
    std::unique_ptr<ableton::LinkAudioSource> source;
    auto next=std::chrono::steady_clock::now();
    for(unsigned tick=0;tick<2000;++tick){
        if(tick==500) other.setName("Unused");
        if(tick==1000) link.setPeerName("Renamed");
        if(tick==200){
            for(auto& c:link.channels()){
                std::ostringstream id;
                id<<c.id;
                if(id.str()==argv[1])
                    source=std::make_unique<ableton::LinkAudioSource>(link,c.id,[&](auto b){
                        if(b.info.sampleRate!=48000 || b.info.numChannels!=2) return;
                        for(size_t f=0;f<b.info.numFrames;++f)
                            if(b.samples[f*2]==512 && b.samples[f*2+1]==-1024) ++exact;
                        total+=b.info.numFrames;
                    });
            }
            if(!source){std::cerr<<"return channel not present\n";return 2;}
        }
        auto state=link.captureAudioSessionState();
        ableton::LinkAudioSink::BufferHandle b(left);
        if(b && b.maxNumSamples>=960){
            for(int i=0;i<480;++i){b.samples[2*i]=512;b.samples[2*i+1]=-1024;}
            b.commit(state,state.beatAtTime(link.clock().micros(),4),4,480,2,48000);
        }
        next+=std::chrono::milliseconds(10);
        std::this_thread::sleep_until(next);
    }
    std::cout<<"stereo frames "<<total<<" exact L/R "<<exact<<std::endl;
    return exact>48000?0:1;
}
