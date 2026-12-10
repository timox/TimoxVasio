#include "rtp_codec.h"
#include <cmath>
#include <cstdio>
#include <limits>
#define CHECK(x) do {if(!(x)){std::fprintf(stderr,"line %d: %s\n",__LINE__,#x);return 1;}}while(0)
using namespace pwar::rtp;
int main() {
    float in[kFrames*kChannels]{},out[kFrames*kChannels]{};
    for(unsigned i=0;i<kFrames*kChannels;++i) in[i]=std::sin(i*0.37f)*0.9f;
    std::uint8_t packet[1500]{};
    Sender s{0xFFFF,0x01020304,0xA1B2C3D4};
    CHECK(encode(s,in,kFrames,packet,sizeof(packet))==kPacketBytes);
    CHECK(packet[0]==0x80 && packet[1]==kPayloadType);
    CHECK(packet[2]==0xFF && packet[3]==0xFF);
    CHECK(packet[4]==1 && packet[5]==2 && packet[6]==3 && packet[7]==4);
    CHECK(packet[8]==0xA1 && packet[9]==0xB2 && packet[10]==0xC3 && packet[11]==0xD4);
    CHECK(s.sequence==0 && s.timestamp==0x01020304u+kFrames);
    CHECK(decode(packet,kPacketBytes,out,kFrames)==static_cast<int>(kFrames));
    for(unsigned i=0;i<kFrames*kChannels;++i) CHECK(std::fabs(out[i]-in[i])<=1.0f/8388607.0f);
    CHECK(encode(s,in,kFrames,packet,kPacketBytes-1)==0);
    CHECK(encode(s,in,0,packet,sizeof(packet))==0);

    float edge[kChannels*2]={1.0f,-1.0f,2.0f,std::numeric_limits<float>::quiet_NaN()};
    CHECK(encode(s,edge,2,packet,sizeof(packet))==kHeader+12);
    const std::uint8_t expected[12]={0x7F,0xFF,0xFF, 0x80,0x00,0x01, 0x7F,0xFF,0xFF, 0,0,0};
    for(unsigned i=0;i<12;++i) CHECK(packet[kHeader+i]==expected[i]);

    encode(s,in,kFrames,packet,sizeof(packet));
    CHECK(decode(packet,11,out,kFrames)==-1);
    CHECK(decode(packet,kHeader+287,out,kFrames)==-1);
    CHECK(decode(packet,kPacketBytes,out,kFrames-1)==-1);
    std::uint8_t bad[kPacketBytes];
    for(unsigned i=0;i<kPacketBytes;++i) bad[i]=packet[i];
    bad[0]=0x40; CHECK(decode(bad,kPacketBytes,out,kFrames)==-1);           // V=1
    bad[0]=0x8F; CHECK(decode(bad,40,out,kFrames)==-1);                     // 15 CSRC > size
    bad[0]=0x90; bad[12]=0; bad[13]=0; bad[14]=0x7F; bad[15]=0xFF;         // extension too long
    CHECK(decode(bad,kPacketBytes,out,kFrames)==-1);
    for(unsigned i=0;i<kPacketBytes;++i) bad[i]=packet[i];
    bad[0]=0xA0; bad[kHeader+5]=7; CHECK(decode(bad,kHeader+6,out,kFrames)==-1); // padding > payload

    // CSRC=1 + 1-word extension + 6 bytes padding around 2 stereo frames.
    std::uint8_t rich[kHeader+4+8+12+6]{};
    rich[0]=0xB1; rich[1]=kPayloadType;
    rich[kHeader+4+2]=0; rich[kHeader+4+3]=1;
    const unsigned payload=kHeader+4+8;
    for(unsigned i=0;i<12;++i) rich[payload+i]=expected[i];
    rich[sizeof(rich)-1]=6;
    CHECK(decode(rich,sizeof(rich),out,kFrames)==2);
    CHECK(out[0]==1.0f && std::fabs(out[1]+1.0f)<1e-6f && out[2]==1.0f && out[3]==0.0f);
    // Only dynamic payload types (96..127) carry this stream; static ones (0..95) are refused.
    encode(s,in,kFrames,packet,sizeof(packet));
    packet[1]=0; CHECK(decode(packet,kPacketBytes,out,kFrames)==-1);
    packet[1]=0x80|96; CHECK(decode(packet,kPacketBytes,out,kFrames)==static_cast<int>(kFrames)); // marker bit ignored
    packet[2]=0x12; packet[3]=0x34; CHECK(sequence(packet)==0x1234);

    // Sequence tracking: missing packets become silence, late or duplicate packets are dropped.
    Receiver r{};
    CHECK(missing(r,100)==0);          // first packet starts the stream
    CHECK(missing(r,101)==0);
    CHECK(missing(r,104)==2);          // 102 and 103 lost
    CHECK(missing(r,104)==-1);         // duplicate
    CHECK(missing(r,103)==-1);         // late
    CHECK(missing(r,105)==0);
    const auto jump=static_cast<std::uint16_t>(106+kMaxGapPackets+1);
    CHECK(missing(r,jump)==0);         // too large a jump: resynchronise without filling
    CHECK(missing(r,static_cast<std::uint16_t>(jump+1))==0);
    Receiver w{}; CHECK(missing(w,0xFFFF)==0 && missing(w,1)==1); // wraps around
    Receiver restart{};
    CHECK(missing(restart,30000,7,10)==0);
    CHECK(missing(restart,0,8,11)==0); // new SSRC starts immediately
    CHECK(missing(restart,0,8,12)==-1); // ordinary duplicates remain rejected
    CHECK(missing(restart,30000,8,20)==0);
    CHECK(missing(restart,0,8,21)==-1); // an ordinary late packet cannot reset tracking
    CHECK(missing(restart,0,8,1020)==0); // same SSRC restarts after one second without accepted audio
    CHECK(missing(restart,1,8,1021)==0);
    return 0;
}
