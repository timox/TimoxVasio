#pragma once
#include "trace.h"
#include <chrono>
#include <mutex>
#include <thread>
#include <stdexcept>
#if defined(TIMOX_PROOF_NATIVE_MIDI)
#include "windows_midi_services_backend.h"
#endif
namespace proof {
inline std::int64_t nowNs(){return std::chrono::duration_cast<std::chrono::nanoseconds>(
    std::chrono::steady_clock::now().time_since_epoch()).count();}
class MidiSession {
    bool sender;
    std::atomic<bool> stop{false};
    std::thread thread;
    std::mutex mutex;
    MidiTrace events;
    Queue<std::uint32_t,256> echo;
    std::atomic<unsigned> sent{0},failed{0},queueDrops{0};
#if defined(TIMOX_PROOF_NATIVE_MIDI)
    std::unique_ptr<MidiBackend> backend;
#endif
public:
    explicit MidiSession(bool send):sender(send){}
    ~MidiSession(){close();}
    void open(const std::string& outId,const std::string& inId) {
        if(outId.empty() && inId.empty())return;
        if(outId.empty() || inId.empty())throw std::runtime_error("both MIDI endpoint IDs are required");
#if defined(TIMOX_PROOF_NATIVE_MIDI)
        std::string error;backend=CreateWindowsMidiServicesBackend(error);
        if(!backend)throw std::runtime_error(error);
        backend->SetReceiveHandler([this](std::uint64_t cookie,const std::uint32_t* words,std::size_t count,std::int64_t timestamp) {
            if(cookie!=1 || !words)return;
            std::lock_guard<std::mutex> lock(mutex);
            if(count!=1){++events.errors;return;}
            events.observe(words[0],timestamp>0?timestamp:nowNs());
            if(!sender && !echo.push(words[0]))++queueDrops;
        });
        if(outId!=inId)throw std::runtime_error("expected a bidirectional device");
        if(!backend->OpenEndpoint(1,outId,error))throw std::runtime_error(error);
#else
        throw std::runtime_error("MIDI was requested but this SDK consumer was built without TIMOX_CLIENT_MIDI");
#endif
    }
    bool enabled() const {
#if defined(TIMOX_PROOF_NATIVE_MIDI)
        return bool(backend);
#else
        return false;
#endif
    }
    void start() {
#if defined(TIMOX_PROOF_NATIVE_MIDI)
        if(!backend)return;
        thread=std::thread([this] {
            if(sender){const auto start=nowNs()+100000000;
                for(unsigned i=0;i<kMidiMessages && !stop;++i){const auto word=midiMessage(i);
                    if(backend->SendAt(1,&word,1,start+i*kMidiSpacingNs))++sent;else ++failed;}
            }else while(!stop){std::uint32_t word;
                for(unsigned i=0;i<256 && echo.pop(word);++i){if(backend->Send(1,&word,1))++sent;else ++failed;}
                std::this_thread::sleep_for(std::chrono::milliseconds(1));}
        });
#endif
    }
    void close() {
        stop=true;if(thread.joinable())thread.join();
#if defined(TIMOX_PROOF_NATIVE_MIDI)
        if(backend){backend->Close(1);backend.reset();}
#endif
    }
    MidiTrace trace(){std::lock_guard<std::mutex> lock(mutex);return events;}
    unsigned sentCount()const{return sent.load();}
    unsigned failedCount()const{return failed.load()+queueDrops.load();}
};
}
