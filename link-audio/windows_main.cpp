// SPDX-License-Identifier: GPL-3.0
#include "windows_client.h"
#include "windows_commands.h"
#include "windows_console.h"
#include <iostream>
#include <mutex>
#include <cstdlib>

namespace {
using timox_link::Json;
struct Event {
    HANDLE value=CreateEventW(nullptr,FALSE,FALSE,nullptr);
    Event(){if(!value) throw std::runtime_error("CreateEvent failed");}
    ~Event(){CloseHandle(value);}
    Event(const Event&)=delete;
    Event& operator=(const Event&)=delete;
};
void emit(const Json& value){
    std::cout<<value.dump()<<std::endl;
    if(!std::cout) throw std::runtime_error("stdout unavailable");
}
}

int wmain(int argc,wchar_t** argv) try {
    if(argc==2 && std::wstring(argv[1])==L"--version"){
        std::cout<<"Timox Link " TIMOX_LINK_VERSION " (Windows x64)\n";return 0;
    }
    if(argc==1 || (argc==2 && std::wstring(argv[1])==L"--help")){
        std::cout<<"TimoxLinkClient --frames N --name NAME\n"
            "Requires the TimoxVasio engine at 48000 Hz and the selected block size (1..4096).\n"
            "Interactive terminal commands: list | status | publish NAME --share-session | subscribe ID OFFSET_MS | unpublish | unsubscribe | stop\n"
            "Quote names containing spaces. OFFSET_MS: 1..500, explicit. Stereo; no musical transport control.\n"
            "JSON events on stdout. Connect this process in TimoxVasio Routing. No MIDI module required.\n";return 0;
    }
    const bool managed=argc>1 && std::wstring(argv[1])==L"--managed";
    unsigned frames=0;std::string name;
    for(int i=managed?2:1;i<argc;i+=2){
        if(i+1==argc) throw std::runtime_error("option without value");
        const std::wstring option=argv[i];const auto value=consoleUtf8(argv[i+1]);
        if(option==L"--name" && name.empty()) name=value;
        else if(option==L"--frames" && !frames){
            const auto parsed=std::from_chars(value.data(),value.data()+value.size(),frames);
            if(parsed.ec!=std::errc{} || parsed.ptr!=value.data()+value.size() || !frames || frames>timox_link::maximum)
                throw std::runtime_error("frames must be 1..4096");
        } else throw std::runtime_error("unknown or repeated option");
    }
    if(!frames || name.empty() || name.size()>256) throw std::runtime_error("explicit --frames and --name (1..256 bytes) required");
    Event changed;
    std::optional<ConsoleInput> console;
    if(!managed) console.emplace();
    auto activity=std::make_shared<std::atomic<bool>>(false);
    ableton::LinkAudio link(120,name);
    LinkPorts ports(link,frames,activity,changed.value,managed);
    ports.observe();
    link.setNumPeersCallback([event=changed.value](auto){SetEvent(event);});
    link.setTempoCallback([event=changed.value](auto){SetEvent(event);});
    link.setStartStopCallback([event=changed.value](auto){SetEvent(event);});
    link.enableLinkAudio(true);link.enable(true);
    auto status=[&]{
        const auto session=link.captureAppSessionState();
        const auto observedAt=link.clock().micros();
        return Json{{"name",link.peerName()},{"peers",link.numPeers()},
            {"session",{{"enabled",link.isEnabled()},{"audioEnabled",link.isLinkAudioEnabled()},
                {"tempo",session.tempo()},{"playing",session.isPlaying()},
                {"observedAtUs",std::to_string(observedAt.count())},
                {"beat",session.beatAtTime(observedAt,timox_link::quantum)},
                {"phase",session.phaseAtTime(observedAt,timox_link::quantum)},{"quantum",timox_link::quantum},
                {"startStopSyncEnabled",link.isStartStopSyncEnabled()}}},
            {"providers",timox_link::providers(link)},{"audio",ports.status()}};
    };
    emit({{"event","starting"},{"status",status()}});
    if(managed){
        // Electron owns stdin. EOF also releases the mapping if the GUI exits.
        // Serialize status and commands only on control threads, never in Render.
        std::cin.tie(nullptr);
        std::mutex control;
        std::atomic<bool> done{false};
        std::thread updates([&]{
            while(WaitForSingleObject(changed.value,INFINITE)==WAIT_OBJECT_0){
                if(done) return;
                std::lock_guard<std::mutex> guard(control);
                try { emit({{"event","state_changed"},{"status",status()}}); }
                catch(const std::exception& e){std::cerr<<e.what()<<std::endl;std::exit(1);}
            }
            std::exit(1);
        });
        auto finish=[&]{done=true;SetEvent(changed.value);updates.join();};
        try {
            std::string line;
            while(std::getline(std::cin,line)){
                std::lock_guard<std::mutex> guard(control);
                try {
                    const auto request=Json::parse(line);
                    if(request.at("op")!="status") ports.change(request);
                    emit(status());
                } catch(const std::exception& e){emit({{"failure",e.what()}});}
            }
        } catch(...){finish();throw;}
        finish();
        return std::cin.eof()?0:1;
    }
    auto& input=*console;
    HANDLE events[]{changed.value,input.input};
    for(;;){
        const auto event=WaitForMultipleObjects(2,events,FALSE,INFINITE);
        if(event==WAIT_OBJECT_0){
            emit({{"event","state_changed"},{"status",status()}});
            if(ports.error) return 1;
        } else if(event==WAIT_OBJECT_0+1){
            std::optional<std::string> line;
            try {line=input.read();}
            catch(const std::invalid_argument& e){
                input.echo(L"\r\n",2);emit({{"failure",e.what()}});continue;
            }
            if(!line || line->empty()) continue;
            try {
                const auto request=timox_link::windowsCommand(*line);
                const auto op=request.at("op").get<std::string>();
                if(op=="stop") return ports.error?1:0;
                if(op=="list") emit(timox_link::providers(link));
                else if(op=="status") emit(status());
                else {ports.change(request);emit(status());}
            } catch(const std::exception& e){emit({{"failure",e.what()}});}
        } else throw std::runtime_error("control wait failed");
    }
} catch(const std::exception& e){
    std::cerr<<nlohmann::json{{"failure",e.what()}}.dump()<<std::endl;return 1;
}
