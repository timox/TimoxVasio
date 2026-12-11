#pragma once
#include <array>
#include <atomic>
#include <cmath>
#include <cstdint>
#include <type_traits>

namespace proof {
// One producer and one consumer; fixed storage for MIDI callback handoff.
template<class T, unsigned Capacity> struct Queue {
    static_assert(Capacity>0 && (Capacity&(Capacity-1))==0);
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
}
