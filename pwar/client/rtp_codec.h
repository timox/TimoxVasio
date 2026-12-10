#pragma once
// RTP (RFC 3550/3551) with L24 big-endian stereo payload, as read and written by
// PipeWire's libpipewire-module-rtp-source / rtp-sink (audio.format = "S24BE").
#include <cmath>
#include <cstddef>
#include <cstdint>

namespace pwar::rtp {
constexpr unsigned kFrames=48,kChannels=2,kHeader=12,kSampleBytes=3;
constexpr unsigned kPacketBytes=kHeader+kFrames*kChannels*kSampleBytes;
constexpr std::uint8_t kPayloadType=127;
constexpr float kScale=8388607.0f;
constexpr int kMaxGapPackets=32; // larger sequence jumps resynchronise instead of inserting silence

struct Sender { std::uint16_t sequence; std::uint32_t timestamp; std::uint32_t ssrc; };

inline void put32(std::uint8_t* p,std::uint32_t v) {p[0]=std::uint8_t(v>>24);p[1]=std::uint8_t(v>>16);p[2]=std::uint8_t(v>>8);p[3]=std::uint8_t(v);}

// Writes one packet; returns its size, or 0 if frames is 0 or capacity is too small.
inline std::size_t encode(Sender& s,const float* interleaved,unsigned frames,std::uint8_t* out,std::size_t capacity) {
    const std::size_t size=kHeader+std::size_t(frames)*kChannels*kSampleBytes;
    if(!frames || !interleaved || !out || capacity<size) return 0;
    out[0]=0x80;out[1]=kPayloadType;out[2]=std::uint8_t(s.sequence>>8);out[3]=std::uint8_t(s.sequence);
    put32(out+4,s.timestamp);put32(out+8,s.ssrc);
    std::uint8_t* p=out+kHeader;
    for(unsigned i=0;i<frames*kChannels;++i,p+=kSampleBytes) {
        float v=interleaved[i];
        if(!std::isfinite(v)) v=0;
        if(v>1) v=1;
        if(v<-1) v=-1;
        const auto q=static_cast<std::int32_t>(std::lround(v*kScale));
        p[0]=std::uint8_t(q>>16);p[1]=std::uint8_t(q>>8);p[2]=std::uint8_t(q);
    }
    ++s.sequence;s.timestamp+=frames;
    return size;
}

// Returns decoded stereo frames, or -1 for an invalid packet (including a static payload type).
inline int decode(const std::uint8_t* data,std::size_t bytes,float* interleaved,unsigned maxFrames) {
    if(!data || !interleaved || bytes<kHeader || (data[0]>>6)!=2 || (data[1]&0x7F)<96) return -1;
    std::size_t offset=kHeader+std::size_t(data[0]&0x0F)*4,end=bytes;
    if(offset>end) return -1;
    if(data[0]&0x10) {
        if(offset+4>end) return -1;
        offset+=4+(std::size_t(data[offset+2])<<8|data[offset+3])*4;
        if(offset>end) return -1;
    }
    if(data[0]&0x20) {
        const std::size_t padding=data[bytes-1];
        if(!padding || padding>end-offset) return -1;
        end-=padding;
    }
    const std::size_t payload=end-offset,frameBytes=kChannels*kSampleBytes;
    if(payload%frameBytes || payload/frameBytes>maxFrames) return -1;
    const auto frames=static_cast<unsigned>(payload/frameBytes);
    const std::uint8_t* p=data+offset;
    for(unsigned i=0;i<frames*kChannels;++i,p+=kSampleBytes) {
        std::int32_t q=std::int32_t(p[0])<<16|std::int32_t(p[1])<<8|p[2];
        if(q&0x800000) q-=0x1000000;
        interleaved[i]=static_cast<float>(q)/kScale;
    }
    return static_cast<int>(frames);
}

inline std::uint16_t sequence(const std::uint8_t* data) {return static_cast<std::uint16_t>(data[2]<<8|data[3]);}

inline std::uint32_t ssrc(const std::uint8_t* data) {
    return std::uint32_t(data[8])<<24|std::uint32_t(data[9])<<16|std::uint32_t(data[10])<<8|data[11];
}
struct Receiver { bool started=false; std::uint16_t next=0; std::uint32_t ssrc=0; std::uint64_t lastAcceptedMs=0; };
// Packets lost before seq (to fill with silence), or -1 for a late or duplicate packet.
inline int missing(Receiver& r,std::uint16_t seq,std::uint32_t stream=0,std::uint64_t nowMs=0) {
    // A changed SSRC or one second without accepted audio starts a new stream.
    if(r.started && (stream!=r.ssrc || nowMs-r.lastAcceptedMs>=1000)) r.started=false;
    if(!r.started) {r.ssrc=stream;r.lastAcceptedMs=nowMs;}
    if(!r.started) {r.started=true;r.next=static_cast<std::uint16_t>(seq+1);return 0;}
    const auto gap=static_cast<std::uint16_t>(seq-r.next);
    if(gap>=0x8000) return -1;
    r.lastAcceptedMs=nowMs;
    r.next=static_cast<std::uint16_t>(seq+1);
    return gap<=kMaxGapPackets?gap:0;
}
}
