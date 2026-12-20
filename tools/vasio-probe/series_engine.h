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
