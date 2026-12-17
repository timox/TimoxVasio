// Real API/controller/runtime with explicitly injected clients. Never scans the live ASIO session.
#include "audio_controller.h"
#include "control_api_server.h"
#include "engine_diagnostics.h"
#include "vasio_client_manager.h"
#include "windows_midi_services_backend.h"
#include "midi_patchbay.h"
#include "physical_asio_host.h"
#include <filesystem>
#include <iostream>
#include <sstream>
#include <thread>
#include <map>

struct IsolatedAsioClients {
    std::map<std::uint32_t,AudioClientMapping::ClientState> states;
    static void changed(VasioClientManager& clients) {
        ++clients.revision_;SetEvent(clients.changedEvent_);
        std::lock_guard<std::mutex> lock(clients.listenerMutex_);if(clients.changed_)clients.changed_();
    }
    bool attach(VasioClientManager& clients,std::uint32_t pid) {
        // Driver 299 cannot be discovered by the installed engine (which probes only driver 1).
        auto mapping=AudioClientMapping::OpenEngine(299,pid,0);if(!mapping)return false;
        mapping->SetPreferredBufferFrames(mapping->BlockFrames());
        mapping->SetAnnouncedChannels(2,2);mapping->SetEngineAttached(true);mapping->SignalClient();
        {
            std::lock_guard<std::mutex> lock(clients.mutex_);
            for(const auto& client:clients.clients_)if(client.info.processId==pid)return false;
            std::shared_ptr<AudioClientMapping> shared(std::move(mapping));
            clients.clients_.push_back({{1,pid,L"SDK proof"},shared,shared});
            states[pid]=shared->PublishedClientState();
        }
        changed(clients);return true;
    }
    void update(VasioClientManager& clients) {
        bool dirty=false;
        {
            std::lock_guard<std::mutex> lock(clients.mutex_);
            for(auto it=clients.clients_.begin();it!=clients.clients_.end();) {
                const auto identity=IdentityOf({it->info,it->control});
                if(VasioClientManager::ProcessEnded(identity)) {
                    clients.EndLocked({identity,it->info.processName});it->control->SetEngineAttached(false);
                    states.erase(identity.pid);it=clients.clients_.erase(it);dirty=true;continue;
                }
                const auto state=it->control->PublishedClientState();
                if(state!=states[identity.pid]){states[identity.pid]=state;dirty=true;}
                if(it->control->PublishedAudioEpoch()!=it->mapping->AudioEpoch()) {
                    auto next=AudioClientMapping::OpenEngine(299,identity.pid,0);
                    if(next){it->mapping=std::shared_ptr<AudioClientMapping>(std::move(next));dirty=true;}
                }
                ++it;
            }
        }
        if(dirty)changed(clients);
    }
};
int wmain(int argc,wchar_t** argv) try {
    if(argc!=2)return 2;
    const auto root=std::filesystem::absolute(argv[1]);std::filesystem::create_directories(root);
    // Fail closed on existing files: each campaign must supply a fresh directory.
    if(std::filesystem::exists(root/L"configuration.json") || std::filesystem::exists(root/L"midi.json"))return 2;
    VasioClientManager clients; // Intentionally never calls Start().
    EngineDiagnostics diagnostics;std::string error;
    if(!diagnostics.Initialize((root/L"logs").wstring(),error))return 3;
    // Explicit catalog factory bypasses the product's installed-driver prerequisite in this fixture.
    // Software mode still uses the real SoftwareClockHost, not a simulated callback clock.
    AudioController controller(clients,(root/L"configuration.json").wstring(),(root/L"profiles.json").wstring(),
        [] {return std::make_unique<PhysicalAsioHost>();});
    if(!controller.Start())return 4;
    AudioControllerConfiguration config;config.clockSource=AudioClockSource::Software;config.sampleRate=48000;config.bufferFrames=256;
    const auto applied=controller.ApplyConfiguration(config);
    if(!applied.success)throw std::runtime_error(applied.error);
    std::string unavailable;auto backend=CreateWindowsMidiServicesBackend(unavailable, true);
    MidiPatchbay midi(std::move(backend),root/L"midi.json",unavailable,MidiPatchbay::Ports::ExistingOnly);midi.Start();
    ControlApiServer api(clients,controller,diagnostics,[]{});api.AttachMidiPatchbay(&midi);
    std::uint16_t port=0;if(!api.Start(0,port,error))return 6;
    std::cout<<"{\"event\":\"api.ready\",\"protocol\":\"sdk-proof-harness-1\",\"port\":"<<port
        <<",\"pid\":"<<GetCurrentProcessId()<<",\"driverId\":299}"<<std::endl;
    IsolatedAsioClients fixture;
    // The script services only these explicit clients; no machine-wide discovery is started.
    for(std::string line;std::getline(std::cin,line) && line!="stop";) {
        if(line=="poll"){fixture.update(clients);continue;}
        std::istringstream input(line);std::string command;std::uint32_t pid=0;input>>command>>pid;
        if(command!="attach" || !pid || !fixture.attach(clients,pid))return 7;
        std::cout<<"{\"event\":\"client.attached\",\"pid\":"<<pid<<"}"<<std::endl;
    }
    api.Stop();midi.Stop();controller.Stop();clients.Stop();return 0;
}catch(const std::exception& e){std::cerr<<e.what()<<std::endl;return 1;}
