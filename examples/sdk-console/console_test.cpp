#include "console.h"

using console::Json;
struct Fake {
    Json stateData = {
        {"configurationRevision",7},
        {"engine",{{"physicalDriverId",nullptr},{"state","idle"},{"clockSource",{{"kind","asio"}}}}},
        {"physicalDrivers",Json::array({{{"id","first"},{"name","USB"}},{{"id","second"},{"name","USB"}},
            {{"id","wasapi-0078"},{"name","HDMI"}},{{"id","wasapi-0079"},{"name","Casque"}}})},
        {"configuredRoutes",Json::array({{{"id","saved"}}})}, {"routes",Json::array()}
    };
    Json midiData = {{"available",true},{"error",nullptr},{"ports",Json::array()},
        {"configuration",{{"routes",Json::array()}}},{"routes",Json::array()},
        {"referenceClock",{{"source","asio"}}},{"engineClock",{{"bpm",120}}}};
    Json learned;
    Json midi() { return midiData; }
    Json replaceMidiConfiguration(const Json& value) { midiData["configuration"]=value; return midiData; }
    Json setMidiClock(const Json& value) { midiData["engineClock"]=value; return midiData; }
    Json learnMidiClock(const Json& value) { learned=value; return midiData; }
    Json applied;
    std::string tested;
    bool conflict=false, missing=false, failTest=false;
    unsigned reads=0;
    Json state() {
        if (++reads==2) {
            if (conflict) stateData["configurationRevision"]=8;
            if (missing) stateData["physicalDrivers"].erase(0);
        }
        return stateData;
    }
    void testOutput(const std::string& id) {
        if (failTest) throw std::runtime_error("Output busy");
        tested=id;
    }
    Json apply(const Json& payload) {
        applied=payload;
        stateData["engine"]={{"physicalDriverId",payload.at("physicalDriverId")},
            {"state","running"},{"clockSource",payload.at("clockSource")}};
        return {{"accepted",true}};
    }
};
std::string session(Fake& client,const std::string& commands) {
    std::istringstream input(commands);
    std::ostringstream output;
    console::Shell<Fake>(client,input,output).run();
    return output.str();
}
void check(bool ok, const char* name) { if(!ok) throw std::runtime_error(name); }

int main() try {
    Fake stopped;
    stopped.stateData["virtualDrivers"][0]["id"]="TimoxVasio";
    stopped.stateData["virtualDrivers"][0]["clients"][0]={{"pid",42},{"routingConfiguration","configured"},{"buffersReady",false},{"activity",{{"state","stopped"}}}};
    const auto clients=session(stopped,"show clients\n");
    check(clients.find("configured")!=std::string::npos && clients.find("stopped")!=std::string::npos,"separate configuration and audio");
    Fake midi;
    const auto output=session(midi,R"(show midi
midi clock {"bpm": 125}
midi learn {"action":"cancel","slot":"start"}
midi apply {"routes":[{"action":"deny","source":"A","destination":"B"}]}
midi apply {}
show midi-config
show midi-clock
show midi-routes
)");
    check(output.find("asio")!=std::string::npos && output.find("deny")!=std::string::npos &&
        midi.midiData.at("configuration").at("routes").size()==1 &&
        midi.midiData.at("engineClock").at("bpm")==125 && midi.learned.at("action")=="cancel" &&
        midi.reads==0 && midi.applied.is_null(),"MIDI commands independent from audio");
    Fake asio;
    auto log=session(asio,"setup\n1\n2\noui\n");
    check(asio.applied.at("physicalDriverId")=="second" && asio.applied.at("clockSource").at("kind")=="asio","explicit ASIO");
    check(asio.applied.at("expectedConfigurationRevision")==7 && asio.applied.at("routes")==asio.stateData.at("configuredRoutes")
        && !asio.applied.contains("wasapiBridges") && !asio.applied.contains("defaultClientChannels"),"preserve saved settings");
    check(log.find("Configuration confirmée")!=std::string::npos,"read back");
    Fake single;
    single.stateData["physicalDrivers"].erase(1);
    session(single,"asio\nrate 44100\nbuffer 128\napply\noui\n");
    check(single.applied.at("sampleRate")==44100 && single.applied.at("bufferFrames")==128,"ASIO settings");
    Fake windows;
    session(windows,"setup\n2\n2\noui\noui\noui\n");
    check(windows.tested=="wasapi-0079" && windows.applied.at("physicalDriverId")==windows.tested &&
        windows.applied.at("clockSource").at("kind")=="wasapiShared" && windows.applied.at("sampleRate").is_null(),"listen and apply");
    Fake exclusive;
    session(exclusive,"wasapi\nselect 1\nmode exclusive\ntest\no\no\napply\no\n");
    check(exclusive.applied.at("clockSource").at("kind")=="wasapiExclusive","exclusive");
    for (auto commands : {"setup\n1\n\n","asio\napply\noui\n","asio\nselect 1\napply\n",
            "asio\nselect 1\napply\nnon\n","wasapi\nselect 1\napply\noui\n",
            "wasapi\nselect 1\ntest\noui\nnon\napply\noui\n",
            "wasapi\nselect 1\ntest\no\no\nselect 2\napply\no\n",
            "asio\nselect 2\nback\napply\noui\n"}) {
        Fake cancel;
        session(cancel,commands);
        check(cancel.applied.is_null(),"no implicit write");
    }
    Fake conflict, missing, busy;
    conflict.conflict=true; missing.missing=true; busy.failTest=true;
    for (auto client : {&conflict,&missing}) {
        session(*client,"asio\nselect 1\napply\noui\n");
        check(client->applied.is_null(),"stale draft");
    }
    session(busy,"setup\n2\n1\no\no\no\n");
    check(busy.applied.is_null(),"failed test");
    std::cout << "Guided configuration passed\n";
} catch (const std::exception& e) { std::cerr << e.what() << '\n'; return 1; }
