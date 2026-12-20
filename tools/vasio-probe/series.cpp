#include "series_engine.h"
#include <filesystem>
int main(int argc,char** argv) try {
    if (argc<2) return 2;
    const bool smoke=std::string(argv[1])=="ci";
    if (smoke && argc < 3) return 2;
    check(std::filesystem::is_regular_file("thresholds.json") && std::filesystem::is_regular_file("vasio-probe.exe"),
          "Lance la serie depuis le dossier contenant vasio-probe.exe et thresholds.json.");
    std::filesystem::create_directories("Resultats");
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
            // At 512 frames, two seconds yield only 187 callbacks for a p99.
            auto status=_spawnl(_P_WAIT,".\\vasio-probe.exe","vasio-probe.exe","cadence","--driver","TimoxVasio",
                "--buffer",n.c_str(),"--seconds",smoke?"20":"60","--thresholds","thresholds.json","--output",path.c_str(),(char*)nullptr);
            Json r;
            std::ifstream input(path);
            check(status>=0 && input.good(),"Rapport absent.");
            input>>r;
            check(r.contains("callbackTiming") && r.at("sampleRate")==48000 && r.at("bufferFrames")==std::stoi(n) &&
                r.at("callbackCount")>1 && r.at("closed")==true && r.at("droppedCallbackEvents")==0,"Mesure incomplete.");
            const auto verdict = r.at("verdict").get<std::string>();
            if (status != 0 || verdict != "pass") {
                std::cerr << path << " : " << verdict << " (code " << status << ") "
                          << r.at("findings").dump() << std::endl;
                if (smoke) rc = 1; // Finish the series and restore the original size before failing.
            }
            std::cout<<path<<"  gigue p99 : "<<r.at("callbackTiming").at("jitterP99Ms")<<" ms"<<std::endl;
        }
    } catch (const std::exception& ex) { std::cerr<<ex.what()<<std::endl; rc=1; }
    try { setFrames(initial,original); }
    catch (...) { std::cerr<<"Restauration non confirmee. Verifie Audio setup > Clock : "<<original<<" trames."<<std::endl; return 2; }
    std::cout<<"Tampon initial confirme : "<<original<<std::endl;
    return cancel.load()?1:rc;
} catch(const std::exception& ex) { std::cerr<<ex.what()<<std::endl; return 2; }
