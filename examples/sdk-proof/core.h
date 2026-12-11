#pragma once
#include <array>
#include <atomic>
#include <cmath>
#include <cstdint>
#include <type_traits>

namespace proof {
// One producer and one consumer. The Windows build also uses this in mapped memory.
template<class T, unsigned Capacity> struct Queue {
    static_assert(std::atomic<unsigned>::is_always_lock_free);
    static_assert(std::is_trivially_copyable_v<T>);
    std::atomic<unsigned> write{0}, read{0};
    std::array<T,Capacity> data{};
    bool push(const T& item) noexcept {
        const auto w=write.load(std::memory_order_relaxed);
        if (w-read.load(std::memory_order_acquire)==Capacity) return false;
        data[w%Capacity]=item;
        write.store(w+1,std::memory_order_release); return true;
    }
    bool pop(T& item) noexcept {
        const auto r=read.load(std::memory_order_relaxed);
        if (r==write.load(std::memory_order_acquire)) return false;
        item=data[r%Capacity];
        read.store(r+1,std::memory_order_release); return true;
    }
};
struct Stereo { float left=0, right=0; };
struct Message { unsigned bytes=0; };
struct Tone {
    double phase=0;
    float next(double rate) noexcept {
        const auto s=static_cast<float>(0.1*std::sin(phase));
        phase+=6.283185307179586*440/rate;
        if(phase>=6.283185307179586) phase-=6.283185307179586;
        return s;
    }
};
struct MidiClock {
    double phase=0;
    bool playing=false;
    template<class Sink> void process(unsigned frames,double rate,double bpm,bool run,Sink&& send) noexcept {
        if (!std::isfinite(bpm) || bpm<1 || bpm>1000 || !std::isfinite(rate) || rate<8000) return;
        if(run!=playing) { send(0,run?0xfa:0xfc); playing=run; phase=0; }
        if(!playing) return;
        for(unsigned i=0;i<frames;++i) {
            if(phase<=0) {send(i,0xf8);phase+=1;}
            phase-=bpm*24/(60*rate);
        }
    }
};
}
