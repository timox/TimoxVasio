#include "audio_transport.h"
#include <array>
#include <cstdio>
#include <stdexcept>
#define check(v) do { if(!(v)) throw std::runtime_error("SDK transport: " #v); } while(false)
int main() try {
    // Isolated driver ID; this test is a peer simulation, not a live-engine test.
    auto c=AudioClientMapping::CreateClient(299,GetCurrentProcessId(),48000,64);
    check(bool(c));
    AudioClientMapping::ChannelMask mask{};mask[0]=3;
    check(c->SetActiveChannels(mask,mask));
    auto e=AudioClientMapping::OpenEngine(299,GetCurrentProcessId(),48000);
    check(bool(e));check(e->SetEngineAttached(true));check(e->AckAudioGeneration(48000,64));
    check(c->AudioGenerationAcknowledged());
    std::array<float,128> out{},in{};
    for(unsigned i=0;i<64;++i) {out[2*i]=float(i)/64;out[2*i+1]=-out[2*i];}
    check(c->WriteClientOutput(out.data(),64));check(e->ReadClientOutput(in.data(),64)==64);check(in==out);
    check(e->WriteEngineInput(in.data(),64));in.fill(0);
    check(c->ReadClientInput(in.data(),64)==64);check(in==out);
    c->PublishClientState(AudioClientMapping::ClientState::Running);
    check(!c->SetActiveChannels(mask,mask));
    c->PublishClientState(AudioClientMapping::ClientState::Stopped);
    const auto old=c->AudioEpoch();check(c->SetActiveChannels(mask,mask));check(c->AudioEpoch()!=old);
    check(!c->AudioGenerationAcknowledged());
    check(!e->RefreshAudioGeneration()); // Existing views are immutable; reopen, as the manager does.
    e=AudioClientMapping::OpenEngine(299,GetCurrentProcessId(),48000);check(bool(e));
    check(e->AckAudioGeneration(48000,64));
    check(c->AudioGenerationAcknowledged());
    c->PublishClientState(AudioClientMapping::ClientState::Detached);check(e->SetEngineAttached(false));
    std::puts("SDK peer simulation: stereo integrity, generation replacement, running guard passed");return 0;
} catch(const std::exception& e){std::fprintf(stderr,"%s\n",e.what());return 1;}
