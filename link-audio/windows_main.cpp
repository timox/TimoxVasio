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
    if(argc==2 && std::wstring(argv[1])==L"--help"){
        std::cout<<timox_link::consoleHelp(true)
            <<"\nDemarrage direct : TimoxLinkClient --frames N --name NOM\n"
              "Integration Electron : --managed --frames N --name NOM (protocole JSON).\n";return 0;
    }
    const bool managed=argc>1 && std::wstring(argv[1])==L"--managed";
    unsigned frames=0;std::string name;
    std::optional<ConsoleInput> console;
    if(!managed)console.emplace();
    if(argc==1){
        std::cout<<timox_link::consoleHelp(true);
        for(;;){
            std::cout<<"timox-link> "<<std::flush;
            std::optional<std::string> line;
            while(!line) {
                if(WaitForSingleObject(console->input,INFINITE)!=WAIT_OBJECT_0)
                    throw std::runtime_error("console input unavailable");
                try {line=console->read();}
                catch(const std::invalid_argument& e){std::cout<<"\nErreur : "<<e.what()<<'\n';line="";}
            }
            try {
                const auto words=timox_link::commandWords(*line);
                if(words.empty())continue;
                if(words.size()==1 && (words[0]=="quit" || words[0]=="stop"))return 0;
                if(words.size()==1 && words[0]=="help"){std::cout<<timox_link::consoleHelp(true);continue;}
                if(words.size()==1 && (words[0]=="status" || words[0]=="list")){
                    std::cout<<"Pas encore connecte a Link. Utiliser start TRAMES \"Nom du poste\".\n";continue;
                }
                if(words.size()!=3 || words[0]!="start")throw std::runtime_error("Utiliser start TRAMES \"Nom du poste\", status, help ou quit");
                unsigned requested=0;const auto& text=words[1];
                const auto parsed=std::from_chars(text.data(),text.data()+text.size(),requested);
                if(parsed.ec!=std::errc{} || parsed.ptr!=text.data()+text.size() || !requested || requested>timox_link::maximum)
                    throw std::runtime_error("TRAMES doit valoir 1..4096 et correspondre au moteur");
                frames=requested;name=words[2];break;
            } catch(const std::exception& e){std::cout<<"Erreur : "<<e.what()<<'\n';}
        }
    }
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
    if(managed)emit({{"event","starting"},{"status",status()}});
    else {timox_link::printStatus(std::cout,status());std::cout<<"timox-link> "<<std::flush;}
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
            std::cout<<"\nEtat Link modifie.\n";
            timox_link::printStatus(std::cout,status());
            std::cout<<"timox-link> "<<std::flush;
            if(!input.line.pending.empty())input.echo(input.line.pending.data(),DWORD(input.line.pending.size()));
            if(ports.error) return 1;
        } else if(event==WAIT_OBJECT_0+1){
            std::optional<std::string> line;
            try {line=input.read();}
            catch(const std::invalid_argument& e){
                input.echo(L"\r\n",2);std::cout<<"Erreur : "<<e.what()<<"\ntimox-link> "<<std::flush;continue;
            }
            if(!line)continue;
            if(line->empty()){std::cout<<"timox-link> "<<std::flush;continue;}
            try {
                if(*line=="help"){std::cout<<timox_link::consoleHelp(true)<<"timox-link> "<<std::flush;continue;}
                const auto request=timox_link::windowsCommand(*line);
                const auto op=request.at("op").get<std::string>();
                if(op=="stop") return ports.error?1:0;
                if(op=="list")timox_link::printChannels(std::cout,timox_link::providers(link));
                else if(op=="status")timox_link::printStatus(std::cout,status());
                else {ports.change(request);timox_link::printStatus(std::cout,status());}
            } catch(const std::exception& e){std::cout<<"Erreur : "<<e.what()<<'\n';}
            std::cout<<"timox-link> "<<std::flush;
        } else throw std::runtime_error("control wait failed");
    }
} catch(const std::exception& e){
    if(argc>1 && std::wstring(argv[1])==L"--managed")std::cerr<<nlohmann::json{{"failure",e.what()}}.dump()<<std::endl;
    else std::cerr<<"Erreur : "<<e.what()<<std::endl;
    return 1;
}
