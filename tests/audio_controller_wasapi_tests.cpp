#include "wasapi_bridge_manager.h"
#include "audio_controller.h"
#include "wasapi_clock_host.h"
#include "wasapi_master.h"
#include "wasapi_audition.h"
#include "persistent_routes.h"
#include "audio_timebase.h"
#include "vasio_client_manager.h"
#include <audioclient.h>
#include <algorithm>
#include <atomic>
#include <chrono>
#include <cstring>
#include <filesystem>
#include <fstream>
#include <iostream>
#include <mutex>
#include <stdexcept>
#include <thread>

namespace {
void Require(bool ok,const char* message){if(!ok)throw std::runtime_error(message);}
template<class F> void Await(F predicate,const char* message){
    const auto end=std::chrono::steady_clock::now()+std::chrono::seconds(5);
    while(!predicate() && std::chrono::steady_clock::now()<end)std::this_thread::sleep_for(std::chrono::milliseconds(5));
    Require(predicate(),message);
}
struct NativeState {
    std::atomic<unsigned> opens{0},starts{0},closes{0},serial{0},invalidateThrough{0};
    std::atomic<bool> wrongThread{false},mismatch{false},offline{false},defaultCollision{false};
    std::atomic<unsigned> writes{0};
    std::atomic<bool> exclusive{false},broken{false};
    bool audition=false;
    bool verifyRamp=false;
    unsigned rate=48000,bufferFrames=128;
    bool growSecondBuffer=false;
    std::atomic<unsigned> captureAvailable{0};
};
class Backend final:public IWasapiBackend {
public:
    explicit Backend(std::shared_ptr<NativeState> state):s(std::move(state)),thread(GetCurrentThreadId()),serial(++s->serial){}
    ~Backend()override{Check();}
    HRESULT Open(const WasapiOpenConfig& config) noexcept override{
        Check();++s->opens;
        master=config.masterRender;
        if(s->audition && (master || config.exclusiveRender || config.defaultRole ||
                config.endpointId!=L"audition" || config.kind!=WasapiStreamKind::Render))s->broken=true;
        if(master){s->exclusive=config.exclusiveRender;info.defaultPeriod100ns=10000;}
        if(s->offline || config.endpointId==L"missing")return AUDCLNT_E_DEVICE_INVALIDATED;
        info.kind=config.kind;info.endpointId=config.endpointId.empty()?(s->defaultCollision?L"render":L"default"):config.endpointId;
        info.format={s->rate,2,32,32,8,3,WasapiSampleEncoding::IeeeFloat};
        if(s->mismatch && serial%2==0){info.format.channels=1;info.format.blockAlign=4;info.format.channelMask=1;}
        info.bufferFrames=s->bufferFrames+(s->growSecondBuffer && serial%2==0?1:0);return S_OK;
    }
    const WasapiStreamInfo* Info()const noexcept override{return &info;}
    const char* OpenErrorDetail()const noexcept override{return "Endpoint is not active";}
    HRESULT Start()noexcept override{Check();++s->starts;return S_OK;}
    HRESULT Stop()noexcept override{Check();return S_OK;}
    void Close()noexcept override{Check();++s->closes;}
    WasapiWaitResult Wait(HANDLE stop,DWORD timeout)noexcept override{
        Check();
        if(serial<=s->invalidateThrough)return {WasapiWaitKind::Failed,AUDCLNT_E_DEVICE_INVALIDATED};
        if(s->audition)return {WasapiWaitKind::Audio,S_OK};
        if(master)return {WaitForSingleObject(stop,2)==WAIT_OBJECT_0?WasapiWaitKind::Stop:WasapiWaitKind::Audio,S_OK};
        return WaitForSingleObject(stop,(std::min)(timeout,DWORD{10}))==WAIT_OBJECT_0
            ?WasapiWaitResult{WasapiWaitKind::Stop,S_OK}:WasapiWaitResult{WasapiWaitKind::Timeout,S_OK};
    }
    HRESULT NextCapturePacketFrames(std::uint32_t& n)noexcept override{Check();n=(std::min)(s->captureAvailable.load(),info.bufferFrames);return S_OK;}
    HRESULT AcquireCapture(WasapiCapturePacket& p)noexcept override{
        p={};p.frames=(std::min)(s->captureAvailable.load(),info.bufferFrames);p.silent=true;
        return p.frames?S_OK:AUDCLNT_S_BUFFER_EMPTY;
    }
    HRESULT ReleaseCapture(std::uint32_t frames)noexcept override{s->captureAvailable-=frames;return S_OK;}
    HRESULT RenderPosition(std::uint64_t& frames,std::int64_t& ns)noexcept override {
        frames=consumed; ns=1000000000LL+frames*1000000000LL/s->rate;return S_OK;
    }
    HRESULT RenderWritableFrames(std::uint32_t& n)noexcept override{n=s->audition?info.bufferFrames:master?(consumed%2?61:35):0;return S_OK;}
    HRESULT AcquireRender(std::uint32_t n,std::uint8_t*& p)noexcept override{
        Check();p=reinterpret_cast<std::uint8_t*>(samples);return (master || s->audition) && n<=128?S_OK:E_FAIL;
    }
    HRESULT ReleaseRender(std::uint32_t n,bool silent)noexcept override{
        Check();
        if(silent)return n==info.bufferFrames?S_OK:E_FAIL;
        if(s->exclusive && n!=info.bufferFrames)s->broken=true;
        for(unsigned i=0;i<n;++i,++consumed){
            const auto v=(consumed%128)/128.f;
            if(s->verifyRamp && (samples[2*i]!=v || samples[2*i+1]!=-v))s->broken=true;
        }
        ++s->writes;return S_OK;
    }
    bool master=false;
    float samples[256]{};
    unsigned consumed=0;
private:
    void Check()noexcept{if(thread!=GetCurrentThreadId())s->wrongThread=true;}
    std::shared_ptr<NativeState>s;DWORD thread;unsigned serial;WasapiStreamInfo info;
};
WasapiBridgeConfiguration Bridge(const char* id,WasapiStreamKind kind,const wchar_t* endpoint){
    WasapiBridgeConfiguration b;b.id=id;b.open.kind=kind;b.open.endpointId=endpoint;return b;
}
void NativeCapacityPreparation() {
    std::string error;
    auto unavailable=std::make_shared<NativeState>();unavailable->offline=true;
    Require(!WasapiBridgeManager::Prepare({Bridge("offline",WasapiStreamKind::Capture,L"missing")},
        48000,256,{},[unavailable]{return std::make_unique<Backend>(unavailable);},error)
        && error.find("Endpoint is not active")!=std::string::npos
        && error.find("HRESULT")!=std::string::npos,
        "discovery discarded endpoint failure detail or HRESULT");
    const auto config=Bridge("source",WasapiStreamKind::Capture,L"capture");
    auto native=std::make_shared<NativeState>();native->rate=44100;native->bufferFrames=960;
    auto factory=[native]{return std::make_unique<Backend>(native);};
    auto manager=WasapiBridgeManager::Prepare({config},48000,16,{},factory,error);
    Require(manager!=nullptr,"small-quantum native reserve preparation failed");
    auto io=manager->Bindings().at(0).io;
    Require(io->Format().capacityFrames==WasapiBridgeCapacityFrames(48000,16,44100,960),
        "manager did not size FIFO from native buffer");
    native->captureAvailable=960;
    Await([&]{return io->BufferedFrames()==1045;},"initial native burst was dropped");
    float left[16],right[16];float* planes[]={left,right};
    Require(io->ReadCaptureBlock(planes,16,2)==0 && io->BufferedFrames()==1045,
        "graph drained capture before native-aware prefill");
    native->captureAvailable=960;
    Await([&]{return manager->Snapshots().at(0).state=="running";},"second burst never reached native-aware prefill");
    Require(io->ReadCaptureBlock(planes,16,2)==16 && !io->RejectedFrames(),"prefill lost native burst");
    manager.reset();io.reset();
    auto changed=std::make_shared<NativeState>();changed->growSecondBuffer=true;
    Require(!WasapiBridgeManager::Prepare({config},48000,16,{},[changed]{return std::make_unique<Backend>(changed);},error)
        && changed->starts==0,"larger second Open bypassed reserve validation");
    auto oversized=std::make_shared<NativeState>();oversized->rate=8000;oversized->bufferFrames=8000;
    Require(!WasapiBridgeManager::Prepare({config},384000,16,{},[oversized]{return std::make_unique<Backend>(oversized);},error)
        && oversized->starts==0 && error.find("65536")!=std::string::npos,
        "unrepresentable reserve was clamped or lacked diagnostic");
    for(auto rates : {std::pair<unsigned,unsigned>{8000,384000},{384000,8000}}) {
        auto extreme=std::make_shared<NativeState>();extreme->rate=rates.first;extreme->bufferFrames=rates.first/50;
        auto prepared=WasapiBridgeManager::Prepare({config},rates.second,16,{},[extreme]{return std::make_unique<Backend>(extreme);},error);
        Require(prepared && prepared->Bindings().at(0).io->Format().capacityFrames>=1024,
            "valid extreme ratio preparation failed");
    }
}
void NameBoundProcessBridge() {
    std::string error;
    auto absent=Bridge("missing-app",WasapiStreamKind::ProcessLoopback,L"");
    absent.open.processName=L"TimoxVasio-no-such-process.exe";
    auto unavailable=WasapiBridgeManager::Prepare({absent},48000,16,{},[]{return std::make_unique<Backend>(std::make_shared<NativeState>());},error);
    Require(unavailable && unavailable->Bindings().size()==1 && unavailable->Snapshots().size()==1 &&
        unavailable->Snapshots()[0].state=="unavailable" && unavailable->Snapshots()[0].matchedProcessIds.empty() &&
        unavailable->Bindings()[0].io->Format().channels==2,
        "name-bound bridge must retain a silent stereo graph source while no process is running");
    AudioRoutingLayout offlineLayout;offlineLayout.physicalDriverId="driver";offlineLayout.sampleRate=48000;
    offlineLayout.bufferFrames=16;offlineLayout.physicalOutputChannels=1;
    offlineLayout.wasapiBindings=unavailable->Bindings();
    offlineLayout.routes={{"saved-offline","wasapi:missing-app:input:1","physical:driver:output:1",0,false}};
    std::string offlineError;
    Require(AudioRoutingRuntime::Create(std::move(offlineLayout),offlineError)!=nullptr,
        "saved process-group routes must remain valid while the group is offline");

    wchar_t image[MAX_PATH]{};
    const auto length=GetModuleFileNameW(nullptr,image,MAX_PATH);
    Require(length && length<MAX_PATH,"read current process image name");
    const auto slash=std::wstring(image,length).find_last_of(L"\\/");
    auto current=Bridge("current-app",WasapiStreamKind::ProcessLoopback,L"");
    current.open.processName=std::wstring(image,length).substr(slash==std::wstring::npos?0:slash+1);
    auto native=std::make_shared<NativeState>();
    auto manager=WasapiBridgeManager::Prepare({current},48000,16,{},[native]{return std::make_unique<Backend>(native);},error);
    Require(manager && manager->Bindings().size()==1 && manager->Bindings()[0].groupedProcessLoopback &&
        manager->Snapshots().size()==1 && manager->Snapshots()[0].matchedProcessIds.size()==1 &&
        manager->Snapshots()[0].matchedProcessIds[0]==GetCurrentProcessId(),
        "name-bound bridge must resolve the live process and publish one logical bridge");

    wchar_t temp[MAX_PATH]{},self[MAX_PATH]{};
    Require(GetTempPathW(MAX_PATH,temp) && GetModuleFileNameW(nullptr,self,MAX_PATH),"read probe paths");
    const auto probePath=std::wstring(temp)+L"TimoxVasioProcessNameProbe.exe";
    Require(CopyFileW(self,probePath.c_str(),FALSE)!=FALSE,"copy test executable as a named process probe");
    struct ProbeChildren {
        std::vector<PROCESS_INFORMATION> processes;
        ~ProbeChildren(){for(auto& p:processes){if(p.hProcess){TerminateProcess(p.hProcess,0);WaitForSingleObject(p.hProcess,5000);CloseHandle(p.hProcess);}if(p.hThread)CloseHandle(p.hThread);}}
    } children;
    auto launch=[&] {
        STARTUPINFOW startup{};startup.cb=sizeof(startup);PROCESS_INFORMATION process{};
        std::wstring command=L"\""+probePath+L"\" --name-probe";
        std::vector<wchar_t> mutableCommand(command.begin(),command.end());mutableCommand.push_back(L'\0');
        if(!CreateProcessW(probePath.c_str(),mutableCommand.data(),nullptr,nullptr,FALSE,CREATE_NO_WINDOW,nullptr,temp,&startup,&process))return false;
        children.processes.push_back(process);return true;
    };
    auto pending=Bridge("late-app",WasapiStreamKind::ProcessLoopback,L"");
    pending.open.processName=L"TimoxVasioProcessNameProbe.exe";
    auto dormant=WasapiBridgeManager::Prepare({pending},48000,16,{},[]{return std::make_unique<Backend>(std::make_shared<NativeState>());},error);
    Require(dormant && dormant->Bindings().size()==1 && launch() && launch(),"start two matching named process probes");
    auto active=dormant->Reconcile(WasapiBridgeManager::Clock::now()+std::chrono::seconds(3));
    Require(active && active->Bindings().size()==2 && active->Bindings()[0].bridgeId==active->Bindings()[1].bridgeId &&
        active->Bindings()[0].groupedProcessLoopback && active->Bindings()[1].groupedProcessLoopback &&
        active->Snapshots().size()==1 && active->Snapshots()[0].matchedProcessIds.size()==2,
        "new homonymous instances must join the persisted graph source as one grouped bridge");
    const auto pollTime=WasapiBridgeManager::Clock::now()+std::chrono::seconds(3);
    TerminateProcess(children.processes[0].hProcess,0);
    WaitForSingleObject(children.processes[0].hProcess,5000);
    auto reduced=active->Reconcile(pollTime+std::chrono::seconds(3));
    Require(reduced && reduced->Bindings().size()==1 && reduced->Snapshots().size()==1 &&
        reduced->Snapshots()[0].matchedProcessIds.size()==1,
        "process exit must remove only its stream while retaining the named bridge");
    Require(launch(),"restart a matching process probe");
    auto restarted=reduced->Reconcile(pollTime+std::chrono::seconds(6));
    Require(restarted && restarted->Bindings().size()==2 && restarted->Snapshots().size()==1 &&
        restarted->Snapshots()[0].matchedProcessIds.size()==2,
        "a restarted process must rejoin the same persistent graph bridge");
    restarted.reset();reduced.reset();active.reset();dormant.reset();
    DeleteFileW(probePath.c_str());
}
void RecordingFileClosesOnStop(const std::wstring& path) {
    const auto wav=std::filesystem::path(path+L".wav");
    struct RemoveWav {const std::filesystem::path& path; ~RemoveWav(){std::error_code error;std::filesystem::remove(path,error);}} cleanup{wav};
    auto native=std::make_shared<NativeState>();
    VasioClientManager clients;
    // Same standalone catalog as the SDK proof engine. The recording uses the real software clock.
    AudioController controller(clients,path,path+L".profiles",[]{return std::make_unique<PhysicalAsioHost>();},
        [native]{return std::make_unique<Backend>(native);});
    Require(controller.Start(),"recording controller startup");
    AudioControllerConfiguration config;
    config.clockSource=AudioClockSource::Software;
    config.sampleRate=48000;
    config.bufferFrames=64;
    config.wasapiBridges={Bridge("sink",WasapiStreamKind::Render,L"render")};
    const std::string left="wasapi:sink:output:1",right="wasapi:sink:output:2";
    config.routes={{"tone-left","test-signal:source",left,0,false},
                   {"tone-right","test-signal:source",right,0,false}};
    const auto recording=controller.ApplyConfiguration(config);
    if(!recording.success)throw std::runtime_error("recording graph configuration rejected: "+recording.error);
    Require(controller.StartTestSignal().success,"test tone failed to start");
    Require(controller.StartRecording(left,right,wav.u8string()).success,"recording failed to start");
    std::this_thread::sleep_for(std::chrono::milliseconds(100));
    Require(controller.StopRecording().success,"recording failed to stop");
    std::ifstream input(wav,std::ios::binary);
    Require(input.is_open(),"completed WAV cannot be opened while the engine is still running");
    unsigned char header[58]{};
    Require(static_cast<bool>(input.read(reinterpret_cast<char*>(header),sizeof(header))),"completed WAV header is truncated");
    const auto read32=[&](size_t offset){
        return static_cast<std::uint32_t>(header[offset]) | (static_cast<std::uint32_t>(header[offset+1])<<8) |
            (static_cast<std::uint32_t>(header[offset+2])<<16) | (static_cast<std::uint32_t>(header[offset+3])<<24);
    };
    Require(std::memcmp(header,"RIFF",4)==0 && std::memcmp(header+8,"WAVEfmt ",8)==0 &&
        read32(16)==18 && header[20]==3 && header[21]==0 && header[36]==0 && header[37]==0,
        "IEEE float WAV must contain the complete WAVEFORMATEX fields");
    Require(std::memcmp(header+38,"fact",4)==0 && read32(42)==4 && std::memcmp(header+50,"data",4)==0,
        "IEEE float WAV must contain a fact chunk before the data");
    const auto dataBytes=read32(54);
    Require(dataBytes>0 && dataBytes%8==0 && std::filesystem::file_size(wav)==sizeof(header)+dataBytes,
        "completed WAV data size does not match the recorded stereo frames");
    Require(read32(46)==dataBytes/8 && read32(4)==sizeof(header)+dataBytes-8,
        "completed WAV fact and RIFF sizes must match the recorded stereo frames");
    bool hasSignal=false;
    float frame[2]{};
    while(input.read(reinterpret_cast<char*>(frame),sizeof(frame))) {
        Require(frame[0]==frame[1],"stereo recording did not preserve the two test-tone routes");
        hasSignal=hasSignal || frame[0]!=0.0f;
    }
    Require(hasSignal,"completed WAV contains no test tone");
    Require(controller.Snapshot().state=="running","stopping recording stopped the audio graph");
    input.close();
    controller.Stop();
}
void Transactions(const std::wstring& path){
    auto native=std::make_shared<NativeState>();VasioClientManager clients;
    AudioController controller(clients,path,path+L".profiles",{},[native]{return std::make_unique<Backend>(native);});
    Require(controller.Start(),"controller startup");
    AudioControllerConfiguration config;config.clockSource=AudioClockSource::Software;config.sampleRate=48000;config.bufferFrames=64;
    config.wasapiBridges={Bridge("source",WasapiStreamKind::Capture,L"capture"),Bridge("sink",WasapiStreamKind::Render,L"render")};
    config.routes={{"through","wasapi:source:input:1","wasapi:sink:output:1",0,false}};
    Require(controller.ApplyConfiguration(config).success,"WASAPI graph configuration rejected");
    auto first=controller.Snapshot();
    Require(first.state=="running" && first.routes.size()==1 && first.wasapiBridges.size()==2 &&
            first.configuredWasapiBridges.size()==2,"bridge graph not published");
    const auto generation=first.wasapiBridges[0].generation;
    const auto opens=native->opens.load();
    config.routes[0].gainDb=-6;
    Require(controller.ApplyConfiguration(config,first.configurationRevision).success,"route-only transaction failed");
    auto routed=controller.Snapshot();
    Require(native->opens==opens && routed.wasapiBridges[0].generation==generation,"route edit reopened/reset IO generation");

    auto invalid=config;invalid.wasapiBridges.push_back(Bridge("bad",WasapiStreamKind::Capture,L"missing"));
    const auto rejected=controller.ApplyConfiguration(invalid);
    Require(!rejected.success,"missing endpoint transaction accepted");
    Require(rejected.error.find("Endpoint is not active")!=std::string::npos,
        "configuration result discarded endpoint diagnostic");
    auto preserved=controller.Snapshot();
    Require(preserved.configurationRevision==routed.configurationRevision && preserved.state=="running" &&
            preserved.routes[0].gainDb==-6 && preserved.wasapiBridges[0].generation==generation,
            "failed preparation destroyed old graph/configuration");

    HANDLE locked=CreateFileW(path.c_str(),GENERIC_READ,FILE_SHARE_READ,nullptr,OPEN_EXISTING,0,nullptr);
    Require(locked!=INVALID_HANDLE_VALUE,"lock saved configuration");
    auto saveFailure=config;saveFailure.routes[0].mute=true;
    const auto failedSave=controller.ApplyConfiguration(saveFailure);
    CloseHandle(locked);
    Require(!failedSave.success,"locked store unexpectedly saved");
    preserved=controller.Snapshot();
    Require(preserved.configurationRevision==routed.configurationRevision && preserved.state=="running" &&
            !preserved.routes[0].mute && preserved.wasapiBridges[0].generation==generation,
            "store failure did not preserve old runtime");

    // The second Open must match discovery even if channel count stays supported.
    native->mismatch=true;
    auto changed=config;changed.wasapiBridges[0].open.endpointId=L"changed";
    Require(!controller.ApplyConfiguration(changed).success,"discovery/Open format race accepted");
    native->mismatch=false;
    Require(controller.Snapshot().wasapiBridges[0].generation==generation &&
            controller.Snapshot().configurationRevision==routed.configurationRevision,
            "format mismatch changed live generation");

    locked=CreateFileW(path.c_str(),GENERIC_READ,FILE_SHARE_READ,nullptr,OPEN_EXISTING,0,nullptr);
    Require(locked!=INVALID_HANDLE_VALUE,"lock store before master change");
    auto masterChange=config;masterChange.bufferFrames=128;
    const auto failedMaster=controller.ApplyConfiguration(masterChange);CloseHandle(locked);
    Require(!failedMaster.success && controller.Snapshot().state=="running" &&
            controller.Snapshot().bufferFrames==64 &&
            controller.Snapshot().configurationRevision==routed.configurationRevision,
            "failed master transaction was not restored");

    auto omitted=config;omitted.wasapiBridges.clear();
    Require(controller.ApplyConfiguration(omitted,std::nullopt,false,true).success &&
            controller.Snapshot().configuredWasapiBridges.size()==2,"omitted bridges not preserved transactionally");
    const auto beforeInvalidation=controller.Snapshot().wasapiBridges[0].generation;
    const auto opensBeforeInvalidation=native->opens.load();
    native->invalidateThrough=native->serial.load();
    Await([&]{const auto s=controller.Snapshot();return s.wasapiBridges.size()==2 &&
        s.wasapiBridges[0].generation>beforeInvalidation && native->opens>opensBeforeInvalidation &&
        (s.wasapiBridges[0].state=="running" || s.wasapiBridges[0].state=="priming") && s.routes.size()==1;},
        "invalidated bridge did not recover with a new generation");
    Require(controller.Snapshot().state=="running","slave failure stopped master");
    auto clear=config;clear.wasapiBridges.clear();
    Require(controller.ApplyConfiguration(clear).success,"explicit empty bridge list failed");
    auto empty=controller.Snapshot();
    Require(empty.routes.empty() && empty.configuredRoutes.size()==1 && empty.configuredWasapiBridges.empty(),
            "removed bridge route not retained dormant");
    controller.Stop();Require(!native->wrongThread,"native ownership escaped worker");
}

struct ClockTrace { unsigned starts=0,stops=0;std::vector<std::uint32_t> inputs,outputs; };
class Clock final:public AudioClockHost {
public:
    bool present;
    explicit Clock(std::shared_ptr<ClockTrace> trace={},bool available=true):present(available),trace_(std::move(trace)){}
    std::vector<AudioClockDeviceInfo> enumerate()const override{if(!present)return {};return {{L"fake","Fake clock"}};}
    bool open(const std::wstring&,void*,AudioClockCapabilities& output,std::string&)override {
        caps={};caps.currentSampleRate=48000;caps.minBufferFrames=16;caps.maxBufferFrames=256;
        caps.preferredBufferFrames=64;caps.bufferGranularity=-1;
        if(trace_){caps.inputChannels=4;caps.outputChannels=4;}output=caps;return true;
    }
    bool setSampleRate(double rate,std::string&)override{caps.currentSampleRate=rate;return true;}
    bool refreshCapabilities(AudioClockCapabilities& output,std::string&)override{output=caps;return true;}
    bool consumeSampleRateChange()noexcept override{return false;}
    std::uint32_t consumeErrorCode()noexcept override{return 0;}
    AudioClockTimingCounters consumeTimingCounters()noexcept override{return {};}
    void setStageMeasurementsEnabled(bool)noexcept override{}
    StageTimingCounters consumeOutputCopyStageCounters()noexcept override{return {};}
    bool start(std::uint32_t,const std::vector<std::uint32_t>& inputs,const std::vector<std::uint32_t>& outputs,
               AudioClockProcessCallback,void*,std::string&)override{
        if(trace_){++trace_->starts;trace_->inputs=inputs;trace_->outputs=outputs;}return true;
    }
    void stop()noexcept override{if(trace_)++trace_->stops;}
    void close()noexcept override{}
private:AudioClockCapabilities caps;std::shared_ptr<ClockTrace> trace_;
};

void OfflineRestoreAndStop(const std::wstring& path) {
    DeleteFileW(path.c_str());
    AudioControllerConfiguration config;config.physicalDriverId="fake";config.sampleRate=48000;config.bufferFrames=64;
    config.wasapiBridges={Bridge("source",WasapiStreamKind::Capture,L"capture"),Bridge("sink",WasapiStreamKind::Render,L"render")};
    config.routes={{"through","wasapi:source:input:1","wasapi:sink:output:1",0,false}};
    std::string error;Require(AudioConfigurationStore(path).Save(config,error),"prepare saved offline configuration");
    auto native=std::make_shared<NativeState>();native->offline=true;VasioClientManager clients;
    AudioController controller(clients,path,path+L".profiles",[]{return std::make_unique<Clock>();},
        [native]{return std::make_unique<Backend>(native);});
    Require(controller.Start(),"offline restore startup");
    Require(controller.Snapshot().state=="running" && controller.Snapshot().routes.empty(),
        "selected ASIO master did not remain live for enabled dormant bridges");
    native->offline=false;
    controller.NotifyDevicesChanged(); // Windows reports the endpoints coming online.
    Await([&]{return controller.Snapshot().routes.size()==1;},"restored offline bridges never retried");
    Require(controller.StopAudio().success,"explicit stop failed");
    const auto opens=native->opens.load();std::this_thread::sleep_for(std::chrono::milliseconds(350));
    Require(controller.Snapshot().state=="stopped" && native->opens==opens,"explicit stop still retried bridges");
    controller.Stop();
}

void NativeDesireKeepsMaster(const std::wstring& path) {
    DeleteFileW(path.c_str());
    AudioControllerConfiguration config;
    config.physicalDriverId="fake";config.sampleRate=48000;config.bufferFrames=64;
    config.nativeAudio.enabled=true;
    std::string error;Require(AudioConfigurationStore(path).Save(config,error),"save native master fixture");
    VasioClientManager clients;
    AudioController controller(clients,path,path+L".profiles",[]{return std::make_unique<Clock>();});
    Require(controller.Start(),"native desired master startup");
    Require(controller.Snapshot().state=="running" && controller.Snapshot().routes.empty() &&
        controller.Snapshot().configuredNativeAudio.enabled,
        "native desire must keep ASIO master ready while native routes are unavailable");
    Require(controller.StopAudio().success && controller.Snapshot().state=="stopped",
        "explicit StopAudio overrides native desire");
    Require(controller.StartAudio().success && controller.Snapshot().state=="running",
        "explicit StartAudio restores master for native desire");
    controller.Stop();
}

void DormantNativePhysicalReservations(const std::wstring& path) {
    DeleteFileW(path.c_str());
    auto trace=std::make_shared<ClockTrace>();VasioClientManager clients;
    AudioController controller(clients,path,path+L".profiles",[trace]{return std::make_unique<Clock>(trace);});
    Require(controller.Start(),"reservation startup");
    AudioControllerConfiguration config;config.physicalDriverId="fake";
    config.sampleRate=48000;config.bufferFrames=64;config.nativeAudio.enabled=true;
    config.routes={{"in","physical:fake:input:3","native:windows:output:1",-6,true},
        {"out","native:windows:input:2","physical:fake:output:4",-3,false},
        {"bad-driver","native:windows:input:1","physical:other:output:1",0,false},
        {"bad-range","native:windows:input:1","physical:fake:output:5",0,false},
        {"bad-number","native:windows:input:1","physical:fake:output:01",0,false},
        {"bad-suffix","native:windows:input:1","physical:fake:output:2x",0,false},
        {"bad-native","native:windows:input:3","physical:fake:output:2",0,false},
        {"bad-direction","native:windows:output:1","physical:fake:input:1",0,false}};
    const auto setup=controller.ApplyConfiguration(config,std::nullopt,false,false,false);
    if(!setup.success)throw std::runtime_error("dormant native physical setup: "+setup.error);
    Require(trace->inputs==std::vector<std::uint32_t>{0,1,2,3} && trace->outputs==trace->inputs,
        "ASIO master must open all ports before the first active route");
    Require(controller.Snapshot().routes.empty(),"unavailable native routes activated");
    const auto starts=trace->starts,stops=trace->stops;
    Require(starts==1,"expected one ASIO stream at startup");
    config.routes[0].gainDb=-12;config.routes[0].mute=false;
    Require(controller.ApplyConfiguration(config).success && trace->starts==starts,
        "compatible dormant route edit reopened master");
    auto snapshot=controller.Snapshot();
    Require(snapshot.configuredRoutes[0].gainDb==-12 && !snapshot.configuredRoutes[0].mute,
        "reservation changed desired gain or mute");
    config.routes.push_back({"extra","native:windows:input:1","physical:fake:output:2",0,false});
    Require(controller.ApplyConfiguration(config).success && trace->starts==starts,
        "dormant route restarted ASIO");
    config.routes.push_back({"left","physical:fake:input:1","physical:fake:output:1",0,false});
    Require(controller.ApplyConfiguration(config).success && controller.Snapshot().routes.size()==1,
        "first cable was not applied");
    config.routes.push_back({"right","physical:fake:input:2","physical:fake:output:2",0,false});
    Require(controller.ApplyConfiguration(config).success && trace->starts==starts &&
        controller.Snapshot().routes.size()==2,"first stereo connection restarted ASIO or was not applied");
    config.routes.clear();
    Require(controller.ApplyConfiguration(config).success && trace->starts==starts &&
        trace->stops==stops && controller.Snapshot().routes.empty() && controller.Snapshot().state=="running",
        "adding or removing cables interrupted ASIO");
    controller.Stop();
}

void PublicationBackoff(const std::wstring& path) {
    DeleteFileW(path.c_str());auto native=std::make_shared<NativeState>();VasioClientManager clients;
    AudioController controller(clients,path,path+L".profiles",{},[native]{return std::make_unique<Backend>(native);});
    Require(controller.Start(),"publication test startup");
    AudioControllerConfiguration config;config.clockSource=AudioClockSource::Software;config.sampleRate=48000;config.bufferFrames=64;
    auto loop=Bridge("loop",WasapiStreamKind::EndpointLoopback,L"");loop.open.defaultRole=WasapiDefaultRole::Console;
    config.wasapiBridges={loop,Bridge("sink",WasapiStreamKind::Render,L"render")};
    config.routes={{"through","wasapi:loop:input:1","wasapi:sink:output:1",0,false}};
    Require(controller.ApplyConfiguration(config).success,"initial safe loopback route");
    native->defaultCollision=true;native->invalidateThrough=native->serial.load();
    Await([&]{return controller.Snapshot().lastError.find("reconnection rejected")!=std::string::npos;},
        "unsafe recovered loopback was not rejected visibly");
    const auto opens=native->opens.load();std::this_thread::sleep_for(std::chrono::milliseconds(100));
    Require(native->opens==opens,"publication failure reopened streams without a trigger");
    controller.NotifyDevicesChanged();
    Await([&]{
        const auto snapshot=controller.Snapshot();
        return native->opens>opens && std::any_of(snapshot.wasapiBridges.begin(),snapshot.wasapiBridges.end(),
            [](const auto& bridge){return bridge.state=="failed";});
    },
        "device change did not make exactly one new attempt that stays visibly failed");
    Require(controller.Snapshot().state=="running" && controller.Snapshot().routes.empty() &&
        controller.Snapshot().configuredRoutes.size()==1,"publication rejection destroyed master or saved route");
    controller.Stop();
}

void ActiveDefaultFollowsRole(const std::wstring& path) {
    DeleteFileW(path.c_str());auto native=std::make_shared<NativeState>();VasioClientManager clients;
    std::atomic<unsigned> resolutions{0};
    AudioController controller(clients,path,path+L".profiles",{},[native]{return std::make_unique<Backend>(native);},
        [&](const WasapiOpenConfig&,std::wstring& endpoint){
            ++resolutions;endpoint=native->defaultCollision?L"render":L"default";return S_OK;
        });
    Require(controller.Start(),"default-role test startup");
    AudioControllerConfiguration config;config.clockSource=AudioClockSource::Software;config.sampleRate=48000;config.bufferFrames=64;
    auto bridge=Bridge("source",WasapiStreamKind::Capture,L"");bridge.open.defaultRole=WasapiDefaultRole::Console;
    config.wasapiBridges={bridge};
    Require(controller.ApplyConfiguration(config).success,"default-role configuration");
    const auto generation=controller.Snapshot().wasapiBridges[0].generation;
    const auto opens=native->opens.load();
    const auto resolved=resolutions.load();
    std::this_thread::sleep_for(std::chrono::milliseconds(300));
    Require(resolutions==resolved,"default role was resolved without a Windows device change");
    controller.NotifyDevicesChanged();
    Await([&]{return resolutions>resolved;},"device change did not resolve the active role");
    Require(native->opens==opens && controller.Snapshot().wasapiBridges[0].generation==generation,
        "unchanged default unnecessarily reopened stream");
    native->defaultCollision=true;
    controller.NotifyDevicesChanged(); // Windows reports the new default device.
    Await([&]{const auto s=controller.Snapshot();return s.wasapiBridges[0].generation>generation &&
        s.wasapiBridges[0].effectiveInfo && s.wasapiBridges[0].effectiveInfo->endpointId==L"render";},
        "active default-role change did not publish a new endpoint generation");
    Require(controller.Snapshot().state=="running","role change stopped master");
    controller.Stop();
}
}
void TestMaster(const std::wstring& path) {
    {
        auto state=std::make_shared<NativeState>();
        state->audition=true;
        Backend output(state);
        Require(WasapiAudition::Play(output,L"audition").empty(),"output audition failed");
        Require(!state->broken && !state->wrongThread && state->starts==1 && state->closes==1 &&
            output.consumed==33600,"shared audition must close after exactly 700 ms");
        state->offline=true;
        Require(!WasapiAudition::Play(output,L"audition").empty() && state->starts==1 &&
            state->closes==2,"failed open must not play another output");
        state->offline=false;
        state->invalidateThrough=state->serial.load();
        Require(!WasapiAudition::Play(output,L"audition").empty() && state->closes==3,
            "device loss during audition must close stream");
    }
    const auto id=WasapiMasterId(L"render:{a}");
    Require(WasapiMasterEndpoint(id)==L"render:{a}" && WasapiMasterEndpoint("wasapi-0000").empty(),"endpoint identity");
    for(bool exclusive:{false,true}){
        auto state=std::make_shared<NativeState>();state->verifyRamp=true;
        auto host=CreateWasapiClockHost(exclusive,nullptr,[state]{return std::make_unique<Backend>(state);});
        AudioClockCapabilities caps;std::string error;unsigned frame=0;
        Require(host->open(std::wstring(id.begin(),id.end()),nullptr,caps,error),"open output");
        Require(caps.preferredBufferFrames==(exclusive?128:48) && caps.outputChannels==2,"negotiated period");
        Require(host->start(caps.preferredBufferFrames,{}, {0,1},
            [](const float* const*,float* const* out,std::uint32_t n,void* context)noexcept{
                auto& index=*static_cast<unsigned*>(context);
                for(unsigned i=0;i<n;++i){out[0][i]=(index++%128)/128.f;out[1][i]=-out[0][i];}
            },&frame,error),"start render");
        Await([&]{return state->writes>=6;},"render did not advance");
        const auto mapping=AudioTimebase::Shared().Update();
        Require(mapping.referenceRunning && mapping.source==AudioTimebaseSource::Wasapi &&
            mapping.originNs==1000000000LL+static_cast<std::int64_t>(mapping.framesAtOrigin)*1000000000LL/48000,
            "MIDI reference must use WASAPI frame position and timestamp");
        state->invalidateThrough=state->serial.load();
        bool failed=false;
        Await([&]{failed=failed || host->consumeErrorCode()!=0;return failed;},"invalidation");
        host->close();
        Require(!AudioTimebase::Shared().Update().referenceRunning,"MIDI reference after invalidation");
        Require(!state->broken && !state->wrongThread && state->exclusive==exclusive,"continuous stereo render");
    }
    auto state=std::make_shared<NativeState>();
    VasioClientManager clients;
    AudioControllerConfiguration config;
    config.clockSource=AudioClockSource::WasapiExclusive;config.physicalDriverId=id;
    DeleteFileW(path.c_str());
    for (int pass=0; pass<3; ++pass) {
        AudioController controller(clients,path,path+L".profiles",
            [pass]{return std::make_unique<Clock>(nullptr,pass!=0);},
            [state]{return std::make_unique<Backend>(state);});
        Require(controller.Start(),"controller start");
        auto snapshot=controller.Snapshot();
        if (pass<2) {
            Require(snapshot.state!="running" && !snapshot.physicalDriverId && snapshot.configuredRoutes.empty()
                && snapshot.configuredWasapiBridges.empty() && !state->opens,"first run waits for user selection");
        } else {
            Require(snapshot.physicalDriverId==id && snapshot.state=="running","restore explicit WASAPI with ASIO installed");
        }
        if (pass==1) {
            Require(controller.ApplyConfiguration(config).success && state->exclusive,"explicit exclusive selection");
            auto invalid=config;invalid.physicalDriverId=WasapiMasterId(L"missing");
            Require(!controller.ApplyConfiguration(invalid).success && controller.Snapshot().state=="running" &&
                controller.Snapshot().physicalDriverId==id,"restore previous output");
        }
        controller.Stop();
        if(pass==2)DeleteFileW(path.c_str());
    }
}

int main(int argc,char** argv){
    if(argc>1&&std::string(argv[1])=="--name-probe"){Sleep(30000);return 0;}
    wchar_t temp[MAX_PATH]{};GetTempPathW(MAX_PATH,temp);
    const auto path=std::wstring(temp)+L"TimoxVasio-controller-wasapi-"+std::to_wstring(GetCurrentProcessId())+L".json";
    DeleteFileW(path.c_str());
    if(argc>1&&std::string(argv[1])=="--master"){
        try {TestMaster(path);return 0;}
        catch(const std::exception& e){std::cerr<<"::error::"<<e.what()<<std::endl;return 1;}
    }
    if(argc>1&&std::string(argv[1])=="--inventory-probe") {
        try {
            VasioClientManager clients;AudioController controller(clients,path,path+L".profiles");
            Require(controller.Start(),"inventory controller start");
            const auto before=controller.Snapshot();
            controller.EnumerateWasapiDevices();
            // The first request publishes once. The observer's initial pending
            // change must cause a SECOND publication on the idle control worker.
            Await([&]{return controller.Snapshot().revision>=before.revision+2;},"idle worker did not refresh subscribed inventory");
            const auto after=controller.Snapshot();
            Require(after.wasapiInventoryError.empty(),"real inventory refresh failed");
            Require(after.state==before.state,"inventory refresh changed audio state");
            Require(controller.EventsSince(before.revision).size()>=2,"inventory publication journal missing");
            controller.Stop();
            std::cout<<"Idle worker inventory refresh: "<<after.wasapiDevices.size()<<" endpoints; state="<<after.state<<'\n';
            DeleteFileW(path.c_str());DeleteFileW((path+L".profiles").c_str());return 0;
        }catch(const std::exception& e){std::cerr<<e.what()<<'\n';DeleteFileW(path.c_str());return 1;}
    }
    try{
        if(argc>1 && std::string(argv[1])=="--live-routing") {
            DormantNativePhysicalReservations(path);
            DeleteFileW(path.c_str());DeleteFileW((path+L".profiles").c_str());
            std::cout<<"ASIO live routing passed without stopping or restarting the master\n";
            return 0;
        }
        RecordingFileClosesOnStop(path);
        if(argc<=1 || std::string(argv[1])!="--recording-probe") {
            DeleteFileW(path.c_str());
            DormantNativePhysicalReservations(path);NativeCapacityPreparation();NameBoundProcessBridge();Transactions(path);
            OfflineRestoreAndStop(path);PublicationBackoff(path);ActiveDefaultFollowsRole(path);NativeDesireKeepsMaster(path);
        }
    }catch(const std::exception& e){std::cerr<<e.what()<<'\n';DeleteFileW(path.c_str());return 1;}
    DeleteFileW(path.c_str());DeleteFileW((path+L".profiles").c_str());
    std::cout<<"Audio controller WASAPI tests passed\n";
}
