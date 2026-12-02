#include <httplib.h>

#include "ssl12_control.h"

#include <windows.h>

#include <cstdio>

namespace {
httplib::Server* activeServer = nullptr;

BOOL WINAPI stopModule(DWORD event) {
    if (event != CTRL_C_EVENT && event != CTRL_BREAK_EVENT && event != CTRL_CLOSE_EVENT &&
        event != CTRL_SHUTDOWN_EVENT) return FALSE;
    if (activeServer) activeServer->stop();
    return TRUE;
}
}

void configureSsl12Routes(httplib::Server& server, Ssl12Control& ssl12);

int wmain() {
    httplib::Server server;
    Ssl12Control ssl12(false, {}, Ssl12Control::DefaultMixerPreferencesPath());
    configureSsl12Routes(server, ssl12);
    const int port = server.bind_to_any_port("127.0.0.1");
    if (port <= 0) {
        std::fprintf(stderr, "Unable to bind the SSL 12 module API to loopback.\n");
        return 1;
    }
    activeServer = &server;
    if (!SetConsoleCtrlHandler(stopModule, TRUE)) {
        std::fprintf(stderr, "Unable to initialize SSL 12 module shutdown.\n");
        activeServer = nullptr;
        return 1;
    }
    std::printf("{\"event\":\"ssl12.ready\",\"port\":%d}\n", port);
    std::fflush(stdout);
    const bool listened = server.listen_after_bind();
    SetConsoleCtrlHandler(stopModule, FALSE);
    activeServer = nullptr;
    return listened ? 0 : 1;
}
