#include <winsock2.h>
#include "engine_client.h"
#include "engine_plan.h"
#include <windows.h>
#include <process.h>
#include <fstream>
#include <iostream>
using Json = nlohmann::json;
static EngineClient api(52525);
static std::atomic<bool> cancel{false};
static BOOL WINAPI interrupt(DWORD code) {
    if (code != CTRL_C_EVENT && code != CTRL_BREAK_EVENT) return FALSE;
    cancel.store(true);
    return TRUE;
}
static Json state() {
    Json s;
    std::string err;
    if (!api.get("/api/v1/state", s, err)) throw std::runtime_error(err);
    return s;
}
static void check(bool valid, const char* message) {
    if (!valid) throw std::runtime_error(message);
}
static void setFrames(const Json& initial, int frames) {
    auto s = state();
    auto& e = s.at("engine");
    check(e.at("physicalDriverId")==initial.at("physicalDriverId") && e.at("sampleRate")==48000 &&
        e.at("clockSource")==initial.at("clockSource"), "Horloge modifiee, operation annulee.");
    if (e.at("bufferFrames")==frames && e.at("state")=="running") return;
    auto config = planLoopbackConfiguration(s).originalConfiguration;
    config["routes"] = s.at("configuredRoutes");
    config["expectedConfigurationRevision"] = s.at("configurationRevision");
    config["bufferFrames"] = frames;
    std::string err;
    if (!api.applyConfiguration(config,err)) throw std::runtime_error(err);
    for (int i=0;i<80;i++) {
        Sleep(250);
        auto now=state().at("engine");
        if (now.at("state")=="running" && now.at("bufferFrames")==frames &&
            now.at("sampleRate")==48000 && now.at("physicalDriverId")==initial.at("physicalDriverId")) return;
    }
    throw std::runtime_error("Tampon non confirme par le moteur.");
}
int main(int argc,char** argv) try {
    if (argc<2) return 2;
    const bool smoke=std::string(argv[1])=="ci";
    auto s=state();
    auto initial=s.at("engine");
    auto info=describeAudioSetup(s,0);
    check(initial.at("state")=="running" && initial.at("sampleRate")==48000,"Demarre le moteur a 48000 Hz.");
    check(smoke ? info.at("clockSource")=="software" :
        info.at("clockSource")=="asio" && info.at("physicalInterface").is_object() &&
        info.at("physicalInterface").at("name")=="SSL ASIO Driver 1","Choisis SSL ASIO Driver 1 dans TimoxVasio.");
    check(info.at("otherAsioClients")==0,"Ferme les autres clients ASIO.");
    const int original=initial.at("bufferFrames").get<int>();
    std::cout<<"Tampon initial : "<<original<<" trames"<<std::endl;
    SetConsoleCtrlHandler(interrupt,TRUE);
    int rc=0;
    try {
        for(int i=smoke?2:1;i<argc && !cancel.load();i++) {
            std::string n=argv[i];
            check(n=="512" || n=="256" || n=="128" || n=="64","Taille inconnue.");
            auto path="Resultats/B-Timox-"+n+"-"+std::to_string(GetTickCount64())+".json";
            std::cout<<"Test B : "<<n<<" trames"<<std::endl;
            setFrames(initial,std::stoi(n));
            if (cancel.load()) break;
            auto status=_spawnl(_P_WAIT,".\\vasio-probe.exe","vasio-probe.exe","cadence","--driver","TimoxVasio",
                "--buffer",n.c_str(),"--seconds",smoke?"2":"60","--thresholds","thresholds.json","--output",path.c_str(),(char*)nullptr);
            Json r;
            std::ifstream input(path);
            check(status>=0 && input.good(),"Rapport absent.");
            input>>r;
            check(r.contains("callbackTiming") && r.at("sampleRate")==48000 && r.at("bufferFrames")==std::stoi(n) &&
                r.at("callbackCount")>1 && r.at("closed")==true && r.at("droppedCallbackEvents")==0,"Mesure incomplete.");
            std::cout<<path<<"  gigue p99 : "<<r.at("callbackTiming").at("jitterP99Ms")<<" ms"<<std::endl;
        }
    } catch (const std::exception& ex) { std::cerr<<ex.what()<<std::endl; rc=1; }
    try { setFrames(initial,original); }
    catch (...) { std::cerr<<"Restauration non confirmee. Verifie Audio setup > Clock : "<<original<<" trames."<<std::endl; return 2; }
    std::cout<<"Tampon initial confirme : "<<original<<std::endl;
    return cancel.load()?1:rc;
} catch(const std::exception& ex) { std::cerr<<ex.what()<<std::endl; return 2; }
