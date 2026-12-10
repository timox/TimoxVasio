#include "pwar_start_request.h"
#include <cstdio>
#define CHECK(x) do {if(!(x)){std::fprintf(stderr,"line %d: %s\n",__LINE__,#x);return 1;}}while(0)
int main() {
    // Parsed like an HTTP body: positive numbers are unsigned.
    const auto base = nlohmann::json::parse(R"({"localAddress":"0.0.0.0","localPort":8321,"peerAddress":"192.168.1.20","peerPort":8322,"maxQueueMs":100})");
    PwarClientSupervisor::Network network; std::uint32_t queue = 0;
    CHECK(ParsePwarStartPayload(base, network, queue));
    CHECK(network.protocol == "pwar" && network.peerPort == 8322 && queue == 100);
    auto rtp = base; rtp["protocol"] = "rtp";
    CHECK(ParsePwarStartPayload(rtp, network, queue) && network.protocol == "rtp");
    const auto arguments = PwarClientArguments(network, queue);
    CHECK(arguments.find(L" --protocol rtp") != std::wstring::npos);
    CHECK(arguments.find(L" --peer 192.168.1.20 --peer-port 8322") != std::wstring::npos);
    for (const nlohmann::json bad : {nlohmann::json("udp"), nlohmann::json(1), nlohmann::json(nullptr)}) {
        auto payload = base; payload["protocol"] = bad;
        CHECK(!ParsePwarStartPayload(payload, network, queue));
    }
    auto extra = base; extra["other"] = 1;
    CHECK(!ParsePwarStartPayload(extra, network, queue));
    auto noPort = base; noPort.erase("peerPort");
    CHECK(!ParsePwarStartPayload(noPort, network, queue));
    auto badQueue = base; badQueue["maxQueueMs"] = 0u;
    CHECK(!ParsePwarStartPayload(badQueue, network, queue));
    CHECK(!ParsePwarStartPayload(nlohmann::json::array(), network, queue));
    return 0;
}
