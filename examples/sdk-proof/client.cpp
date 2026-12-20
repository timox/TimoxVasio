#include "audio_transport.h"
#include "control.h"
#include "trace.h"
#include "midi.h"
#include <iostream>
#include <vector>
#include <string>
#include <memory>
#include <thread>
#include <string_view>
using namespace proof;
namespace {
constexpr bool sender=std::string_view(TIMOX_PROOF_ROLE)=="sender";
unsigned number(const wchar_t* text,unsigned maximum) {
    std::size_t used=0;const auto value=std::stoul(text,&used);
    if(text[used]!=0 || !value || value>maximum)throw std::runtime_error("invalid numeric option");return value;
}
std::string utf8(const wchar_t* text) {
    const auto size=WideCharToMultiByte(CP_UTF8,0,text,-1,nullptr,0,nullptr,nullptr);
    if(size<1)throw std::runtime_error("invalid Unicode argument");
    std::string result(size,0);WideCharToMultiByte(CP_UTF8,0,text,-1,result.data(),size,nullptr,nullptr);result.pop_back();return result;
}
struct Detach {
    AudioClientMapping* client;
    ~Detach(){client->PublishClientState(AudioClientMapping::ClientState::Stopped);
        client->RetireAudioGeneration();client->PublishClientState(AudioClientMapping::ClientState::Detached);}
};
}
int wmain(int argc,wchar_t** argv) try {
    if(argc==2 && std::wstring_view(argv[1])==L"--capabilities") {
#if defined(TIMOX_PROOF_NATIVE_MIDI)
        constexpr bool nativeMidi=true;
#else
        constexpr bool nativeMidi=false;
#endif
        std::cout<<Json{{"protocol","sdk-proof-client-1"},{"role",TIMOX_PROOF_ROLE},{"nativeMidi",nativeMidi}}.dump()<<std::endl;return 0;
    }
    if(argc==1){std::cout<<"proof_" TIMOX_PROOF_ROLE " --port N --driver-id N [--seconds 4] [--midi-out-id ID --midi-in-id ID]\n"
        <<"stdin: publish, go, stop. JSON lines on stdout. No implicit engine port.\n";return 0;}
    unsigned port=0,driver=0,seconds=4;std::string midiOut,midiIn;
    for(int i=1;i<argc;i+=2){if(i+1==argc)throw std::runtime_error("option without value");const std::wstring name=argv[i];
        if(name==L"--port")port=number(argv[i+1],65535);
        else if(name==L"--driver-id")driver=number(argv[i+1],65535);
        else if(name==L"--seconds")seconds=number(argv[i+1],300);
        else if(name==L"--midi-out-id")midiOut=utf8(argv[i+1]);
        else if(name==L"--midi-in-id")midiIn=utf8(argv[i+1]);else throw std::runtime_error("unknown option");}
    if(!port || !driver)throw std::runtime_error("explicit --port and --driver-id required");
    if(seconds<3)throw std::runtime_error("at least 3 seconds required for the MIDI sequence");
    Control control(port);const auto state=control.state();const auto& engine=state.at("engine");
    const auto rate=engine.at("sampleRate").get<unsigned>(),frames=engine.at("bufferFrames").get<unsigned>();
    if(rate<8000 || rate>384000 || frames<16 || frames>8192)throw std::runtime_error("engine clock format unavailable");
    auto client=AudioClientMapping::CreateClient(driver,GetCurrentProcessId(),rate,frames);
    if(!client)throw std::runtime_error("SDK CreateClient failed");Detach detach{client.get()};
    client->PublishClientRequestedFormat(rate,frames);client->PublishClientState(AudioClientMapping::ClientState::Initialized);
    std::cout<<Json{{"event","mapping.ready"},{"pid",GetCurrentProcessId()},{"processStart",std::to_string(client->ProcessCreationTime())},
        {"driverId",driver},{"role",TIMOX_PROOF_ROLE}}.dump()<<std::endl;
    auto deadline=GetTickCount64()+10000;
    while(!client->EngineAttached() && GetTickCount64()<deadline)client->WaitForClientSignal(50);
    if(!client->EngineAttached())throw std::runtime_error("SDK client was not attached");
    AudioClientMapping::ChannelMask mask{};mask[0]=3;
    if(!client->SetActiveChannels(mask,mask))throw std::runtime_error("SDK channel allocation failed");
    client->PublishClientState(AudioClientMapping::ClientState::BuffersReady);
    deadline=GetTickCount64()+10000;
    while(!client->AudioGenerationAcknowledged() && GetTickCount64()<deadline)client->WaitForClientSignal(50);
    if(!client->AudioGenerationAcknowledged())throw std::runtime_error("SDK generation not acknowledged");
    MidiSession midi(sender);midi.open(midiOut,midiIn);const bool hasMidi=midi.enabled();
    std::cout<<Json{{"event","client.ready"},{"role",TIMOX_PROOF_ROLE},{"pid",GetCurrentProcessId()},
        {"processStart",std::to_string(client->ProcessCreationTime())},{"sampleRate",rate},{"bufferFrames",frames},{"midi",hasMidi}}.dump()<<std::endl;
    std::string command;if(!std::getline(std::cin,command)||command!="publish")throw std::runtime_error("expected publish command");
    Json report={{"clientId","sdk-proof-"+std::to_string(GetCurrentProcessId())},{"processId",GetCurrentProcessId()},
        {"processStart",std::to_string(client->ProcessCreationTime())},{"processName","proof_" TIMOX_PROOF_ROLE ".exe"},
        {"revision",1},{"sources",Json::array({{{"id","input"},{"name","Engine input"},{"inputChannels",{1,2}},{"gain",1},{"mute",false}}})},
        {"outputs",Json::array({{{"id","output"},{"name","Engine output"},{"outputChannels",{1,2}},{"gain",1}}})},{"routes",Json::array()}};
    if(!sender)report["routes"].push_back({{"sourceId","input"},{"outputId","output"},{"gain",1}});
    // The orchestrator supplies only the peer's opaque endpoints, obtained from confirmed API state.
    if(!std::getline(std::cin,command))throw std::runtime_error("missing cable declarations");
    report["cables"]=Json::parse(command);control.publish(report);
    const auto sameRevision = [&](const Json& item) {
        return item.at("clientId")==report.at("clientId") && item.at("processId")==report.at("processId") &&
            item.contains("processStart") && item.at("processStart")==report.at("processStart") &&
            item.at("revision")==report.at("revision");
    };
    bool published=false;
    for (DWORD delay : {0u, 100u}) {
        if (delay) Sleep(delay);
        const auto confirmed=control.state();
        for(const auto& item:confirmed.at("clientRoutings")) if(sameRevision(item)) published=true;
        if(published) break;
        if(confirmed.contains("clientRoutingErrors"))
            for(const auto& item:confirmed.at("clientRoutingErrors"))
                if(sameRevision(item)) throw std::runtime_error(item.at("error").dump());
    }
    if(!published)throw std::runtime_error("routing publication not confirmed by HTTP state");
    std::cout<<Json{{"event","client.published"},{"role",TIMOX_PROOF_ROLE}}.dump()<<std::endl;
    if(!std::getline(std::cin,command)||command!="go")throw std::runtime_error("expected go command");
    std::vector<float> input(frames*2),output(frames*2);AudioTrace audio;
    std::uint64_t blocks=0,sentFrames=0,processedFrames=0,writeFailures=0;
    const auto targetFrames=std::uint64_t(rate)*(seconds-1); // Reserve the final second for the return path.
    // The engine may fill input FIFOs during API setup, before either client emits the probe.
    // Discard only the bounded pre-start backlog, so its age is not reported as transport latency.
    const auto startupInputFrames=client->ClientInputAvailable();
    for(unsigned remaining=startupInputFrames;remaining;){const auto chunk=(std::min)(remaining,frames);
        if(client->ReadClientInput(input.data(),chunk)!=chunk)throw std::runtime_error("short startup drain");remaining-=chunk;}
    const auto startupOutputUnderruns=client->ClientOutputUnderruns();
    client->PublishClientState(AudioClientMapping::ClientState::Running);midi.start();
    const auto end=GetTickCount64()+seconds*1000;
    while(GetTickCount64()<end){
        if(!client->EngineAttached()||!client->EngineProcessAlive())throw std::runtime_error("engine detached");
        if(client->SampleRate()!=rate||client->BlockFrames()!=frames)throw std::runtime_error("engine format changed");
        if(!client->WaitForClientSignal(100))continue;
        for(unsigned pass=0;pass<64 && client->ClientInputAvailable()>=frames;++pass){
            const auto n=client->ReadClientInput(input.data(),frames);if(n!=frames)throw std::runtime_error("short SDK read");
            for(unsigned f=0;f<frames;++f){audio.observe({input[f*2],input[f*2+1]},processedFrames+f);
                Stereo sample{};
                if(sender){if(sentFrames<targetFrames)sample=signal(sentFrames++);}
                else sample={input[f*2],input[f*2+1]};
                output[f*2]=sample.left;output[f*2+1]=sample.right;}
            const bool ok=client->WriteClientOutput(output.data(),frames);writeFailures+=!ok;
            client->PublishClientExchange(ok?frames:0);processedFrames+=frames;++blocks;
        }
    }
    // Keep mappings alive until both clients have measured; the orchestrator stops them together.
    midi.close();const auto mt=midi.trace();
    const bool audioOk=audio.valid>rate && audio.firstFrame==0 && audio.errors==0 && audio.gaps==0 && writeFailures==0
        && audio.interiorSilenceFrames==0 && (!sender || (sentFrames==targetFrames && audio.valid==sentFrames));
    const double bpm=mt.clockTicks>1 && mt.lastClockNs>mt.firstClockNs?60e9*(mt.clockTicks-1)/(24.*(mt.lastClockNs-mt.firstClockNs)):0;
    const bool midiOk=!hasMidi || (mt.received==kMidiMessages && mt.errors==0 && midi.sentCount()==kMidiMessages && midi.failedCount()==0
        && mt.clockTicks==48 && bpm>=117.6 && bpm<=122.4 && mt.maxClockIntervalNs<=3*kMidiSpacingNs);
    const Json result={{"event","client.result"},{"role",TIMOX_PROOF_ROLE},{"passed",audioOk&&midiOk},
        {"audio",{{"sentFrames",sentFrames},{"firstFrame",audio.valid?Json(audio.firstFrame):Json(nullptr)},
            {"validFrames",audio.valid},{"badSamples",audio.errors},{"missingFrames",audio.gaps},{"silenceAfterSignal",audio.silenceAfterSignal},
            {"interiorSilenceFrames",audio.interiorSilenceFrames},
            {"roundTripMinFrames",sender&&audio.valid?Json(audio.minDelay):Json(nullptr)},
            {"roundTripMaxFrames",sender&&audio.valid?Json(audio.maxDelay):Json(nullptr)},
            {"blocks",blocks},{"outputFrames",processedFrames},{"startupDiscardedInputFrames",startupInputFrames},
            {"startupOutputUnderruns",startupOutputUnderruns},{"writeFailures",writeFailures},{"inputUnderruns",client->ClientInputUnderruns()},
            {"outputUnderruns",client->ClientOutputUnderruns()-startupOutputUnderruns}}},
        {"midi",{{"status",hasMidi?(midiOk?"passed":"failed"):"skipped"},{"sent",midi.sentCount()},{"received",mt.received},
            {"errors",mt.errors},{"failedSends",midi.failedCount()},{"clockTicks",mt.clockTicks},
            {"minClockIntervalNs",mt.clockTicks>1?Json(mt.minClockIntervalNs):Json(nullptr)},
            {"maxClockIntervalNs",mt.clockTicks>1?Json(mt.maxClockIntervalNs):Json(nullptr)},
            {"measuredBpm",bpm>0?Json(bpm):Json(nullptr)}}}};
    std::cout<<result.dump()<<std::endl;
    if(!std::getline(std::cin,command)||command!="stop")throw std::runtime_error("expected stop command");
    return audioOk&&midiOk?0:1;
}catch(const std::exception& e){std::cerr<<"SDK proof failed: "<<e.what()<<std::endl;return 1;}
