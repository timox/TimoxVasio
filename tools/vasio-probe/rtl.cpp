#include "series_engine.h"
#include "audio_transport.h"
#include "asiolist.h"
#include "iasiodrv.h"
#include "asio_sample_conversion.h"
#include <cmath>
#include <algorithm>
#include <vector>

// The only generated output is a short, tapered, -36 dBFS peak sweep.
// No captured audio is sent to any output or stored in the report.
constexpr int L=1024, span=12000, count=12, length=span*(count+2);
static float signalBlock[length+512]{}, recorded[length+512]{}, silence[512]{};
static ASIOBufferInfo io[2]{};
static AsioSampleConversion::EncodeBlockFn encode;
static AsioSampleConversion::DecodeBlockFn decode;
static std::atomic<bool> armed{false}, fault{false};
static std::atomic<int> cursor{0};
static int frames;
static std::atomic<unsigned> callbacks{0};
static void block(long i,ASIOBool) {
    if(i<0||i>1){fault=true; return;}
    auto out=static_cast<uint8_t*>(io[1].buffers[i]);
    if (!armed) callbacks.fetch_add(1, std::memory_order_relaxed);
    int pos=cursor.load();
    if(!armed||fault||cancel||pos>=length) {encode(out,silence,frames);return;}
    decode(recorded+pos,static_cast<uint8_t*>(io[0].buffers[i]),frames);
    for(int f=0;f<frames;f++) if(!(std::abs(recorded[pos+f])<0.7f)) fault=true;
    encode(out,fault?silence:signalBlock+pos,frames);
    cursor.store(pos+frames);
}
static ASIOTime* timed(ASIOTime* t,long i,ASIOBool b){block(i,b);return t;}
static void changed(ASIOSampleRate){fault=true;}
static long message(long s,long v,void*,double*) {
    if(s==kAsioSelectorSupported) return v==kAsioSupportsTimeInfo||v==kAsioEngineVersion||
        v==kAsioResetRequest||v==kAsioResyncRequest||v==kAsioBufferSizeChange;
    if(s==kAsioEngineVersion)return 2;
    if(s==kAsioSupportsTimeInfo)return 1;
    if(s==kAsioResetRequest||s==kAsioBufferSizeChange||s==kAsioResyncRequest){if(armed)fault=true;return 1;}
    return 0;
}
static void generate(){
    for(int k=1;k<=count;k++)for(int i=0;i<L;i++){
        double u=double(i)/L;
        signalBlock[k*span+i]=float(.0158*std::pow(std::sin(3.14159265*u),2)*
            std::sin(6.283185307*L*u*(500+7500*u)/48000));
    }
}
static Json analyse(){
    Json results=Json::array();
    std::vector<int> delays;
    double ref=0;
    for(int i=0;i<L;i++) ref+=signalBlock[span+i]*signalBlock[span+i];
    for(int k=1;k<=count;k++){
        const auto x=recorded+k*span;
        double best=0,energy=0,peak=0; int lag=0;
        for(int i=0;i<span;i++)peak=std::max(peak,std::abs(double(x[i])));
        for(int j=0;j<=4800;j++){
            double dot=0;
            for(int i=0;i<L;i++)dot+=signalBlock[span+i]*x[j+i];
            if(std::abs(dot)>best){best=std::abs(dot);lag=j;}
        }
        for(int i=0;i<L;i++)energy+=x[lag+i]*x[lag+i];
        double score=energy>0?best/std::sqrt(ref*energy):0;
        bool ok=lag>0&&lag<4800&&score>.45&&peak>.00001;
        if(ok)delays.push_back(lag);
        results.push_back({{"valid",ok},{"frames",lag},{"correlation",score},{"peak",peak}});
    }
    Json r={{"pulses",results},{"valid",delays.size()}};
    if(delays.size()>=10){
        std::sort(delays.begin(),delays.end());
        double median=(delays[(delays.size()-1)/2]+delays[delays.size()/2])/2.;
        r["medianFrames"]=median;r["medianMs"]=median/48.;r["minFrames"]=delays.front();r["maxFrames"]=delays.back();
    }
    return r;
}
static void applyRoutes(const Json& s,Json routes){
    auto c=planLoopbackConfiguration(s).originalConfiguration;
    c["routes"]=routes;c["expectedConfigurationRevision"]=s.at("configurationRevision");
    std::string err;
    if(!api.applyConfiguration(c,err))throw std::runtime_error(err);
}
static std::string tag;
static void cleanup(){
    auto s=state(); auto r=s.at("configuredRoutes");
    auto n=r.size();
    r.erase(std::remove_if(r.begin(),r.end(),[](const Json& x){
        auto id=x.at("id").get<std::string>();return id==tag||id==tag+"-in";
    }),r.end());
    if(n!=r.size())applyRoutes(s,r);
}
static void route(bool ci){
    for(int i=0;i<60;i++){
        auto s=state(); auto plan=planLoopbackConfiguration(s);
        if(!addLoopbackRoute(plan,s,GetCurrentProcessId(),1,tag)){Sleep(50);continue;}
        auto r=s.at("configuredRoutes");
        if(ci)r.push_back(plan.route);
        else{
            std::string p="physical:"+s.at("engine").at("physicalDriverId").get<std::string>()+":";
            auto out=plan.route,in=plan.route;
            for(auto& x:r)check(x.at("destinationEndpointId")!=p+"output:3" &&
                x.at("sourceEndpointId")!=p+"input:2" &&
                x.at("destinationEndpointId")!=out.at("destinationEndpointId") &&
                x.at("sourceEndpointId")!=out.at("sourceEndpointId"),"Route existante sur les ports du test.");
            out["destinationEndpointId"]=p+"output:3";in["sourceEndpointId"]=p+"input:2";in["id"]=tag+"-in";
            r.push_back(out);r.push_back(in);
        }
        applyRoutes(s,r);return;
    }
    throw std::runtime_error("Client ASIO introuvable.");
}
static int matrixFrames(long preferred){
    check(preferred==64||preferred==128||preferred==256||preferred==512,
          "Matrix : choisir 128, 256, 512 ou 64 trames sur le maitre SSL.");
    return static_cast<int>(preferred);
}
// Outside the callback. These snapshots bracket the narrower hardware capture.
static Json syncSnapshot(){
    try {
        const auto s=state();
        const auto& clients=s.at("virtualDrivers").at(0).at("clients");
        for (const auto& client:clients)
            if(client.at("pid")==GetCurrentProcessId())
                return client.at("activity").at("syncTurns");
    } catch (const std::exception&) {}
    return nullptr;
}
// Read-only system snapshot, outside audio callbacks. This is neither ASIO
// latency nor a guarantee about user-mode waits on this Windows version.
static Json timerSnapshot() {
    using Query = LONG (NTAPI*)(PULONG, PULONG, PULONG);
    const auto module=GetModuleHandleW(L"ntdll.dll");
    const auto query=module?reinterpret_cast<Query>(GetProcAddress(module,"NtQueryTimerResolution")):nullptr;
    ULONG coarse{},fine{},current{};
    if(!query || query(&coarse,&fine,&current)<0 || !current) return nullptr;
    return Json{{"systemResolutionMs",current/10000.0},{"finestMs",fine/10000.0},{"coarsestMs",coarse/10000.0}};
}

// Subtract monotonic snapshots outside the ASIO callback. Signal overlaps
// dispatch and render happens after the decision. Neither is a deadline bin.
static Json phaseSummary(const Json& before,const Json& after) {
    Json summary=Json::object();
    if(!before.contains("phases") || !after.contains("phases") ||
       before.at("qpcHz")!=after.at("qpcHz")) return summary;
    for(const auto& item:after.at("phases").items()) {
        const auto& a=before.at("phases").at(item.key());
        const auto& b=item.value();
        const auto delta=[&](const char* key){
            return b.at(key).get<long long>()-a.at(key).get<long long>();
        };
        auto n=delta("samples"), ticks=delta("ticks"), late=delta("crossed");
        if(n<=0 || ticks<0 || late<0) continue;
        summary[item.key()]={{"samples",n},{"meanUs",ticks*1e6/after.at("qpcHz").get<double>()/n},{"crossed",late}};
        std::cout<<item.key()<<" : "<<summary[item.key()]["meanUs"]<<" us, echeances franchies : "<<late<<std::endl;
    }
    return summary;
}

static Json run(const std::string& mode,int n,bool expectSync,Json& diagnostic){
    const bool direct=mode=="A",ci=mode=="ci",matrix=mode=="C";
    AsioDriverList list; int idx=-1;
    std::string name=direct?"SSL ASIO Driver 1":matrix?"VB-Matrix VASIO-8":"TimoxVasio";
    for(int i=0;i<list.asioGetNumDev();i++){
        char label[MAXDRVNAMELEN]{};
        if(!list.asioGetDriverName(i,label,sizeof(label))&&name==label){check(idx<0,"Pilote ambigu");idx=i;}
    }
    IASIO* driver=nullptr;
    check(idx>=0&&!list.asioOpenDriver(idx,reinterpret_cast<void**>(&driver))&&driver,"Pilote indisponible");
    bool created=false,running=false,touched=false;
    std::string error;
    ASIOCallbacks cb{};
    cb.bufferSwitch=block;cb.bufferSwitchTimeInfo=timed;cb.sampleRateDidChange=changed;cb.asioMessage=message;
    frames=n;cursor=0;fault=false;armed=false;
    tag="rtl-"+std::to_string(GetCurrentProcessId())+"-"+std::to_string(GetTickCount64());
    Json result={{"mode",mode},{"driver",name},{"sampleRate",48000},{"bufferFrames",n}};
    try{
        check(driver->init(GetConsoleWindow())==ASIOTrue,"Initialisation ASIO refusee");
        ASIOSampleRate rate=0;long lo=0,hi=0,pref=0,gran=0,inputs=0,outputs=0;
        check(driver->getSampleRate(&rate)==ASE_OK&&rate==48000,"Regler 48000 Hz");
        check(driver->getBufferSize(&lo,&hi,&pref,&gran)==ASE_OK,"Tampon inconnu");
        if(matrix){
            frames=n=matrixFrames(pref);
            result["bufferFrames"]=n;
            std::cout<<name<<" : "<<n<<" trames (maitre Matrix)"<<std::endl;
        }
        check(n>=lo&&n<=hi,"Tampon indisponible");
        check(driver->getChannels(&inputs,&outputs)==ASE_OK&&inputs>=(direct?2:1)&&outputs>=(direct?3:1),"Ports absents");
        for(int i=0;i<2;i++){
            io[i]={}; io[i].isInput=i?ASIOFalse:ASIOTrue; io[i].channelNum=direct?i+1:0;
            ASIOChannelInfo info{}; info.channel=io[i].channelNum;info.isInput=io[i].isInput;
            check(driver->getChannelInfo(&info)==ASE_OK,"Canal absent");
            if(i) encode=AsioSampleConversion::SelectEncoder(info.type);
            else decode=AsioSampleConversion::SelectDecoder(info.type);
        }
        check(encode&&decode,"Format non pris en charge");
        created=driver->createBuffers(io,2,n,&cb)==ASE_OK;check(created,"Tampon refuse");
        for(auto ptr:io[1].buffers)encode(static_cast<uint8_t*>(ptr),silence,n);
        long in=0,out=0;
        if(driver->getLatencies(&in,&out)==ASE_OK)result["reportedFrames"]=in+out;
        running=driver->start()==ASE_OK;check(running,"Demarrage refuse");
        if(ci||mode=="B"){touched=true;route(ci);}
        Sleep(800);
        // The ASIO host can see the initial pipeline before the graph is live.
        if (mode == "B" && driver->getLatencies(&in,&out)==ASE_OK) {
            if (result.contains("reportedFrames"))
                result["reportedBeforeStartFrames"]=result.at("reportedFrames");
            result["reportedFrames"]=in+out;
        }
        std::unique_ptr<AudioClientMapping> view;
        std::uint64_t underruns=0, overruns=0;
        if(mode=="B"){
            view=AudioClientMapping::OpenEngine(1,GetCurrentProcessId(),48000);
            check(view && view->EngineAttached() && view->PlaneFrames()==n,"Planes inactif. Relancer le moteur avec le lanceur.");
            const auto deadline=GetTickCount64()+5000;
            unsigned stable=0;
            auto last=callbacks.load();
            while(!cancel && !fault && GetTickCount64()<deadline && stable<5) {
                MSG msg{};
                while(PeekMessage(&msg,nullptr,0,0,PM_REMOVE)){TranslateMessage(&msg);DispatchMessage(&msg);}
                Sleep(50);
                const auto now=callbacks.load();
                stable=(last!=now && view->EngineAttached() && view->AudioEpoch()==view->PublishedAudioEpoch() &&
                        expectSync==view->SynchronousTurnActive()) ? stable+1 : 0;
                last=now;
            }
            const auto epoch=view->AudioEpoch();
            const auto pre=state();
            const auto setup=describeAudioSetup(pre,GetCurrentProcessId());
            diagnostic["otherAsioClients"]=setup.at("otherAsioClients");
            diagnostic["nativeEnabled"]=pre.value("nativeAudio",Json::object()).value("enabled",false);
            diagnostic["wasapiCount"]=pre.value("wasapiBridges",Json::array()).size();
            diagnostic["stableChecks"]=stable;
            const bool synchronous=view->SynchronousTurnActive();
            result["transport"]=synchronous?"sync":"async";
            std::cout<<"Mode effectif : "<<result.at("transport")<<std::endl;
            diagnostic["transport"]=result.at("transport");
            diagnostic["before"]=syncSnapshot();
            check(synchronous==expectSync,"Mode inattendu. Mesure annulee avant emission.");
            check(stable==5 && !cancel && !fault && setup.at("otherAsioClients")==0,
                  "Client ou mode instable. Garder le jack debranche.");
            const auto& engine=pre.at("engine");
            check(engine.at("sampleRate")==48000 && engine.at("bufferFrames")==256 &&
                  setup.at("physicalInterface").at("name")=="SSL ASIO Driver 1","Verifier le moteur SSL.");
            const auto prefix="physical:"+engine.at("physicalDriverId").get<std::string>()+":";
            int ins=0,outs=0;
            for(const auto& route:pre.at("configuredRoutes")) {
                if(route.at("destinationEndpointId")==prefix+"output:3") {
                    check(route.at("id")==tag,"Sortie 3 occupee."); ++outs;
                }
                if(route.at("sourceEndpointId")==prefix+"input:2") {
                    check(route.at("id")==tag+"-in","Entree 2 occupee."); ++ins;
                }
            }
            check(ins==1 && outs==1,"Routes de mesure absentes.");
            if(expectSync) {
                std::cout<<"Diagnostic silencieux de 4 secondes. Garder le jack debranche."<<std::endl;
                diagnostic["timerBefore"]=timerSnapshot();
                if(diagnostic.at("timerBefore").is_object()) std::cout<<"Resolution systeme Windows (ms) : "<<diagnostic.at("timerBefore").value("systemResolutionMs",0.0)<<std::endl;
                const auto before=syncSnapshot();
                const auto drops=view->ClientOutputUnderruns(), gaps=view->ClientInputOverruns();
                const auto first=callbacks.load();
                const auto until=GetTickCount64()+4000;
                while(!cancel && !fault && GetTickCount64()<until) {
                    MSG msg{};
                    while(PeekMessage(&msg,nullptr,0,0,PM_REMOVE)){TranslateMessage(&msg);DispatchMessage(&msg);}
                    Sleep(5);
                }
                const auto turns=callbacks.load()-first;
                const auto missed=view->ClientOutputUnderruns()-drops, skipped=view->ClientInputOverruns()-gaps;
                const auto after=syncSnapshot();
                diagnostic["timerAfter"]=timerSnapshot();
                diagnostic["silent"]={{"before",before},{"after",after},{"callbacks",turns},
                    {"missedOutputs",missed},{"missedInputs",skipped},{"phases",phaseSummary(before,after)}};
                std::cout<<turns<<" callbacks, "<<missed<<" sorties manquees, "<<skipped<<" entrees manquees."<<std::endl;
                check(!cancel && !fault && turns && !missed && !skipped && view->EngineAttached() &&
                      view->SynchronousTurnActive() && view->AudioEpoch()==epoch &&
                      view->PublishedAudioEpoch()==epoch && state().at("configurationRevision")==pre.at("configurationRevision"),
                      "Diagnostic instable. Aucune emission. Garder le jack debranche.");
            }
            std::cout<<"Mode valide. Ecoutes coupees, LINE 2, gain mini, 48V off, aucun retour 2 vers 3."<<std::endl
                     <<"Si tout est verifie, brancher Line Out 3 vers Line In 2. Pret ? O puis Entree : "<<std::flush;
            std::string answer;
            std::getline(std::cin,answer);
            check(answer=="O" || answer=="o","Annule sans emission.");
            const auto live=state();
            check(!cancel && !fault && live.at("configurationRevision")==pre.at("configurationRevision") &&
                  live.at("configuredRoutes")==pre.at("configuredRoutes") &&
                  describeAudioSetup(live,GetCurrentProcessId()).at("otherAsioClients")==0 &&
                  view->EngineAttached() && view->AudioEpoch()==epoch && view->PublishedAudioEpoch()==epoch &&
                  view->SynchronousTurnActive()==expectSync,"Configuration modifiee. Debrancher le jack.");
            diagnostic["before"]=syncSnapshot();
            if(driver->getLatencies(&in,&out)==ASE_OK)result["reportedFrames"]=in+out;
            underruns=view->ClientOutputUnderruns();
            overruns=view->ClientInputOverruns();
        }
        armed=true;
        auto start=GetTickCount64();
        while(cursor<length&&!cancel&&!fault&&GetTickCount64()-start<8000){
            MSG msg{};
            while(PeekMessage(&msg,nullptr,0,0,PM_REMOVE)){TranslateMessage(&msg);DispatchMessage(&msg);}
            Sleep(5);
        }
        if(view) {
            result["missedOutputs"]=view->ClientOutputUnderruns()-underruns;
            result["missedInputs"]=view->ClientInputOverruns()-overruns;
            check(view->EngineAttached() && view->AudioEpoch()==view->PublishedAudioEpoch() &&
                  expectSync==view->SynchronousTurnActive(),"Changement de transport");
            diagnostic["after"]=syncSnapshot();
            if(expectSync)diagnostic["phases"]=phaseSummary(diagnostic.at("before"),diagnostic.at("after"));
            std::cout<<"Sorties manquees : "<<result.at("missedOutputs")<<std::endl;
        }
        check(!fault,"Niveau trop fort ou reinitialisation ASIO");
        check(cursor>=length&&!cancel,"Test interrompu ou incomplet");
    }catch(const std::exception& ex){error=ex.what();}
    armed=false;
    if(touched)try{cleanup();}catch(...){error="Controle les routes temporaires rtl- dans TimoxVasio";}
    if(running&&driver->stop()!=ASE_OK)error="Arret ASIO refuse";
    if(created)driver->disposeBuffers();
    list.asioCloseDriver(idx);
    if(!error.empty())throw std::runtime_error(error);
    result.update(analyse());
    return result;
}
static std::string blockers(const Json& s, Json& facts) {
    const auto setup=describeAudioSetup(s,GetCurrentProcessId());
    const auto& e=s.at("engine");
    const auto& device=setup.at("physicalInterface");
    const auto name=device.is_object()?device.value("name",std::string{}):std::string{};
    facts={{"state",e.at("state")},{"sampleRate",e.at("sampleRate")},{"bufferFrames",e.at("bufferFrames")},
           {"clock",setup.at("clockSource")},{"driver",name},{"otherAsioClients",setup.at("otherAsioClients")}};
    std::string why;
    if(e.at("state")!="running") why+="Moteur : "+e.at("state").dump()+". ";
    if(setup.at("clockSource")!="asio" || name!="SSL ASIO Driver 1")
        why+="Pilote actuel : "+(name.empty()?setup.at("clockSource").dump():name)+". Attendu : SSL ASIO Driver 1. ";
    if(e.at("sampleRate")!=48000) why+="Frequence actuelle : "+e.at("sampleRate").dump()+" Hz. Attendu : 48000 Hz. ";
    if(e.at("bufferFrames")!=256) why+="Tampon actuel : "+e.at("bufferFrames").dump()+". Attendu : 256 trames. ";
    for(const auto& d:s.value("virtualDrivers",Json::array()))
        for(const auto& c:d.value("clients",Json::array()))
            if(c.at("pid")!=GetCurrentProcessId())
                why+="Client ASIO ouvert : "+c.value("processName",std::string{"inconnu"})+" (PID "+c.at("pid").dump()+"). ";
    return why;
}
static Json preflight(Json& facts) {
    const auto until=GetTickCount64()+15000;
    std::string why;
    do {
        Json s;
        if(!api.get("/api/v1/state",s,why)) why="Moteur inaccessible sur le port 52525. "+why;
        else {
            why=blockers(s,facts);
            if(why.empty()) {
                const auto& e=s.at("engine");
                auto p="physical:"+e.at("physicalDriverId").get<std::string>()+":";
                for(const auto& x:s.at("configuredRoutes")){
                    check(x.at("destinationEndpointId")!=p+"output:3","Sortie 3 deja utilisee.");
                    check(x.at("sourceEndpointId")!=p+"input:2","Entree 2 deja utilisee.");
                }
                std::cout<<"SSL ASIO Driver 1 - 48000 Hz - 256 trames - aucun autre client ASIO."<<std::endl;
                return e;
            }
        }
        Sleep(350);
    } while(!cancel && GetTickCount64()<until);
    throw std::runtime_error(why);
}
int main(int argc,char** argv) try {
    generate();
    if(argc==2&&std::string(argv[1])=="selftest"){
        std::cout<<"System timer snapshot: "<<timerSnapshot()<<std::endl;
        Json sample={{"engine",{{"state","running"},{"physicalDriverId","ssl"},{"sampleRate",48000},{"bufferFrames",256}}}};
        sample["physicalDrivers"]=Json::array({Json{{"id","ssl"},{"name","SSL ASIO Driver 1"}}});
        Json facts;
        check(blockers(sample,facts).empty(),"Ready SSL rejected");
        sample["engine"]["sampleRate"]=44100;
        sample["engine"]["state"]="stopped";
        sample["virtualDrivers"][0]["clients"][0]={{"pid",7777777},{"processName","host.exe"}};
        const auto issues=blockers(sample,facts);
        check(issues.find("44100")!=std::string::npos && issues.find("stopped")!=std::string::npos &&
              issues.find("host.exe")!=std::string::npos && issues.find("7777777")!=std::string::npos,"Missing preflight details");
        Json a={{"qpcHz",10000000}}, b=a;
        a["phases"]["dispatch"]={{"samples",5},{"ticks",400},{"crossed",1}};
        b["phases"]["dispatch"]={{"samples",7},{"ticks",2400},{"crossed",2}};
        auto summary=phaseSummary(a,b).at("dispatch");
        check(summary.at("meanUs")==100. && summary.at("crossed")==1,"phase delta");
        check(matrixFrames(256)==256,"Matrix");
        for(long bad:{0,192,1024}){
            bool rejected=false;
            try{matrixFrames(bad);}catch(const std::runtime_error&){rejected=true;}
            check(rejected,"Invalid Matrix buffer accepted");
        }
        check(analyse()["valid"]==0,"Silence");
        for(int i=0;i<length-137;i++)recorded[i+137]=-.01f*signalBlock[i];
        check(analyse()["medianFrames"]==137,"Delay");
        return 0;
    }
    check(argc==3&&std::string(argv[2])=="line3-2","Utiliser le lanceur.");
    const std::string request=argv[1];
    check(request=="sync" || request=="async","Utiliser Mesure.cmd");
    std::string mode="B";
    bool ci=mode=="ci",timox=ci||mode=="B";
    check(timox||mode=="A"||mode=="C","Mode inconnu");
    check(CoInitializeEx(nullptr,COINIT_APARTMENTTHREADED)>=0,"COM");
    SetConsoleCtrlHandler(interrupt,TRUE);
    Json initial;
    std::string path="RTL-"+request+"-"+std::to_string(GetTickCount64())+".json";
    Json report={{"requested",request},{"mode",mode},{"runs",Json::array()}};
    bool ok=true;
    // VASIO follows the Matrix master. Never change its buffer or routes.
    const std::vector<int> sizes{256};
    for(int n:sizes){
        if(cancel){ok=false;break;}
        try{
            std::cout<<"Verification du moteur, jack debranche (15 s maximum hors delais reseau)..."<<std::endl;
            initial=preflight(report["preflight"]);

            report["engineVersion"]=initial.at("version");
            report["engineRevision"]=initial.at("revision");
            auto r=run(mode,n,request=="sync",report["diagnostic"]);
            report["runs"].push_back(r);
            if(!r.contains("medianMs") && (r.at("missedOutputs")!=0 || r.at("missedInputs")!=0))
                throw std::runtime_error("Blocs audio manques. Latence non valide. Garder les reglages SSL.");
            check(r.contains("medianMs"),"Moins de 10 impulsions reconnues sur 12. Latence non valide.");
            if(r.at("missedOutputs")!=0 || r.at("missedInputs")!=0 || r.at("valid")!=count){
                ok=false;
                report["warning"]="Blocs manques ou impulsions invalides. Stabilite non validee.";
                std::cerr<<report.at("warning")<<std::endl;
            }
            std::cout<<r.at("medianMs")<<" ms ("<<r.at("valid")<<"/12)"<<std::endl;
        }catch(const std::exception& ex){report["error"]=ex.what();std::cerr<<ex.what()<<std::endl;ok=false;break;}
    }

    std::ofstream file(path);file<<report.dump(2)<<std::endl;check(file.good(),"Ecriture impossible");
    std::cout<<path<<std::endl;
    CoUninitialize();return ok?0:1;
}catch(const std::exception& ex){std::cerr<<ex.what()<<std::endl;return 1;}
