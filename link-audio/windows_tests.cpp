// SPDX-License-Identifier: GPL-3.0
#include "windows_client.h"
#include "windows_commands.h"
#include "windows_console.h"
#include <iostream>
#define CHECK(x) do {if(!(x)) throw std::runtime_error(#x);} while(0)
using timox_link::windowsCommand;
struct Event {
    HANDLE value=CreateEventW(nullptr,FALSE,FALSE,nullptr);
    Event(){CHECK(value);}
    ~Event(){CloseHandle(value);}
};
void selfSubscription() {
    Event changed,received;
    ableton::LinkAudio receiver(120,"Self subscription test");
    receiver.setChannelsChangedCallback([event=changed.value]{SetEvent(event);});
    receiver.enableLinkAudio(true);
    receiver.enable(true);
    const auto name="Self-"+std::to_string(GetCurrentProcessId())+"-"+std::to_string(GetTickCount64());
    LinkPorts::Publication publication(receiver,name);
    std::optional<ableton::ChannelId> id;
    const auto deadline=GetTickCount64()+5000;
    while(!id){
        for(const auto& channel:receiver.channels())
            if(channel.name==name) id=channel.id;
        if(id) break;
        const auto now=GetTickCount64();CHECK(now<deadline);
        CHECK(WaitForSingleObject(changed.value,DWORD(deadline-now))==WAIT_OBJECT_0);
    }
    std::atomic<bool> exact{true},stop{false};
    ableton::LinkAudioSource source(receiver,*id,[&](timox_link::Handle buffer){
        if(buffer.info.numChannels!=2 || buffer.info.sampleRate!=48000 || !buffer.info.numFrames) exact=false;
        else for(unsigned frame=0;frame<buffer.info.numFrames;++frame){
            if(buffer.samples[2*frame]!=ableton::util::floatToInt16(0.125f) ||
               buffer.samples[2*frame+1]!=ableton::util::floatToInt16(-0.25f)) exact=false;
        }
        SetEvent(received.value);
    });
    std::thread render([&]{
        std::array<float,480> input{};
        for(unsigned frame=0;frame<240;++frame){input[2*frame]=0.125f;input[2*frame+1]=-0.25f;}
        auto next=std::chrono::steady_clock::now();
        while(!stop){
            publication.audio.process(input.data(),240,publication.session.captureAudioSessionState(),
                publication.session.clock().micros());
            next+=std::chrono::milliseconds(5);
            std::this_thread::sleep_until(next);
        }
    });
    const auto result=WaitForSingleObject(received.value,5000);
    stop=true;
    render.join();
    if(result!=WAIT_OBJECT_0)
        throw std::runtime_error("Self subscription: PCM deadline exceeded; wait="+std::to_string(result)+
            ", sent frames="+std::to_string(publication.audio.frames.load())+
            ", rejected blocks="+std::to_string(publication.audio.rejected.load()));
    CHECK(exact);
    std::cout<<"Self publication: SDK discovery and exact stereo PCM reception passed\n";
}
int main(int argc,char** argv) try {
    if(argc==2 && std::string(argv[1])=="--self-subscribe"){selfSubscription();return 0;}
    CHECK(argc==1);
    CHECK(consoleUtf8(L"Studio \u00e9t\u00e9")==u8"Studio \u00e9t\u00e9");
    CHECK(timox_link::Json({{"name",consoleUtf8(L"Studio \u00e9t\u00e9")}}).dump().size()>0);
    ConsoleLine console;
    for(const auto ch:std::wstring(L"statuX\bs")) CHECK(!console.character(ch));
    CHECK(console.character(L'\r')=="status");CHECK(console.pending.empty());
    CHECK(console.character(3)=="stop");
    CHECK(!console.character(0xd83d));CHECK(!console.character(0xde00));
    CHECK(!console.character(L'\b'));CHECK(console.character(L'\r')=="");
    console.pending=std::wstring(4096,L'a');
    bool oversized=false;
    try {console.character(L'a');} catch(const std::exception&){oversized=true;}
    CHECK(oversized);
    CHECK(console.pending.empty() && console.discard);
    CHECK(!console.character(L'x'));CHECK(!console.character(L'\r'));CHECK(!console.discard);
    CHECK(!console.character(0xd83d));
    bool unicode=false;
    try {console.character(L'\r');} catch(const std::invalid_argument&){unicode=true;}
    CHECK(unicode && console.pending.empty());
    for(const auto ch:std::wstring(L"status")) CHECK(!console.character(ch));
    CHECK(console.character(L'\r')=="status");
    CHECK(windowsCommand("publish \"Mix stereo\" --share-session").at("name")=="Mix stereo");
    CHECK(windowsCommand("subscribe 0x1234 80").at("offsetMs").is_number_unsigned());
    for(const auto* command:{"publish Mix", "subscribe id 0", "subscribe id 501", "subscribe id -1",
                            "subscribe id 80oops", "status extra", "status \"", "publish \"bad --share-session"}){
        bool rejected=false;
        try {windowsCommand(command);} catch(const std::exception&){rejected=true;}
        CHECK(rejected);
    }
    {
        using Mapping=AudioClientMapping;
        const auto pid=GetCurrentProcessId();
        auto client=Mapping::CreateClient(1,pid,48000,240);
        Mapping::ChannelMask stereo{};
        stereo[0]=3;
        CHECK(client && client->SetActiveChannels(stereo,stereo,0,true));
        auto engine=Mapping::OpenEngine(1,pid,48000);
        CHECK(engine && engine->AckAudioGeneration(48000,240));
        std::array<float,480> pcm{};
        CHECK(!engine->WriteEngineInput(pcm.data(),240));
        // Queue pairs, skip the first and cross a non-aligned ring boundary.
        for(unsigned i=0;i<Mapping::kRingCapacityFrames+480;i+=480){
            for(unsigned pos:{i,i+240}){
                const AudioBlockTime stamp{pos,1000000000LL+pos,7,0,AudioTimebaseSource::Asio};
                pcm.fill(float(pos));
                CHECK(engine->WriteEngineInput(pcm.data(),240,&stamp));
            }
            AudioBlockTime read{};
            CHECK(client->ReadClientInput(pcm.data(),240)==240);
            CHECK(client->ReadClientInput(pcm.data(),240,&read)==240);
            CHECK(read.position==i+240 && read.hostNs==1000000000LL+i+240);
            CHECK(pcm.front()==float(read.position) && pcm.back()==pcm.front());
        }
    }
    Event ready;
    HANDLE changed=AudioClientMapping::CreateEngineChangeEvent();CHECK(changed);
    struct Close {HANDLE h;~Close(){CloseHandle(h);}} close{changed};
    ableton::LinkAudio link(120,"CI client");
    auto activity=std::make_shared<std::atomic<bool>>(false);
    LinkPorts ports(link,256,activity,ready.value);
    auto engine=AudioClientMapping::OpenEngine(1,GetCurrentProcessId(),48000);CHECK(engine);
    CHECK(engine->SetEngineAttached(true));CHECK(engine->SignalClient());
    const auto deadline=GetTickCount64()+5000;
    while(engine->PublishedClientState()!=AudioClientMapping::ClientState::BuffersReady){
        const auto now=GetTickCount64();CHECK(now<deadline);
        CHECK(WaitForSingleObject(changed,DWORD(deadline-now))==WAIT_OBJECT_0);
    }
    CHECK(engine->RefreshAudioGeneration());CHECK(engine->AckAudioGeneration(48000,256));
    CHECK(engine->SignalClient());CHECK(WaitForSingleObject(ready.value,5000)==WAIT_OBJECT_0);
    CHECK(ports.running && !ports.error);
    const auto epoch=ports.client->AudioEpoch();
    ports.change(windowsCommand("publish Mix --share-session"));CHECK(ports.tx);
    ports.change(windowsCommand("unpublish"));CHECK(!ports.tx);
    CHECK(ports.client->AudioEpoch()==epoch);
    bool unavailable=false;
    try {ports.change(windowsCommand("subscribe unavailable 80"));} catch(const std::exception&){unavailable=true;}
    CHECK(unavailable && !ports.rx);
    bool staleSwitch=false;
    try {
        ports.change({{"op","switch"},{"previousId","old"},{"id","new"},{"offsetMs",80u}});
    } catch(const std::runtime_error& e) {
        staleSwitch=std::string(e.what()).find("current subscription")!=std::string::npos;
    }
    CHECK(staleSwitch && !ports.rx && ports.client->AudioEpoch()==epoch);
    for(const auto ms:{0u,160u,501u}){
        bool rejected=false;
        try {ports.change({{"op","set-delay"},{"id","unavailable"},
            {"previousOffsetMs",80u},{"offsetMs",ms}});}
        catch(const std::runtime_error&){rejected=true;}
        CHECK(rejected && !ports.rx && ports.client->AudioEpoch()==epoch);
    }
    CHECK(engine->SetEngineAttached(false));CHECK(engine->SignalClient());
    CHECK(WaitForSingleObject(ready.value,5000)==WAIT_OBJECT_0);
    CHECK(!ports.running && ports.error);
    std::cout<<"Link client: commands, real SDK attachment, branch control and invalidation passed\n";
    return 0;
} catch(const std::exception& e){std::cerr<<e.what()<<'\n';return 1;}
