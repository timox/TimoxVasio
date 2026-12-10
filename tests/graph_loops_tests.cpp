#include "graph_loops.h"

#include <cstdio>

using namespace GraphLoops;

namespace {
int failures = 0;
void check(bool ok, const char* what) {
    if (!ok) { std::fprintf(stderr, "FAIL: %s\n", what); ++failures; }
}
std::string port(const char* process, const char* direction, int channel) {
    return std::string("virtual:TimoxVasio:") + process + ":" + direction + ":" + std::to_string(channel);
}
}

int main() {
    const std::string aOut = port("100@1", "output", 1), aIn = port("100@1", "input", 1);
    const std::string bOut = port("200@2", "output", 1), bIn = port("200@2", "input", 1);
    const std::string cIn = port("300@3", "input", 1);

    // A -> B -> A: one circuit, no way out.
    std::vector<AudioRoute> routes{{"ab", aOut, bIn, 0.0, false}, {"ba", bOut, aIn, 0.0, false}};
    auto loops = Find(routes);
    check(loops.size() == 1, "A -> B -> A is one circuit");
    if (loops.size() == 1) {
        check(loops[0].nodeIds == std::vector<std::string>{"process:100@1", "process:200@2"},
            "circuit nodes use the graph-health node ids");
        check(loops[0].routeIds == std::vector<std::string>{"ab", "ba"}, "circuit lists its routes");
        check(!loops[0].hasExit, "circuit without a path to an output has no exit");
    }

    // Same circuit, B also feeds a physical output: it has an exit.
    routes.push_back({"out", bOut, "physical:{drv}:output:1", 0.0, false});
    loops = Find(routes);
    check(loops.size() == 1 && loops[0].hasExit, "B -> physical output gives the circuit an exit");
    check(loops.size() == 1 && loops[0].routeIds == std::vector<std::string>{"ab", "ba"},
        "a route leaving the circuit is not one of its routes");

    // An exit reached through a process outside the circuit, and through a render bridge or Windows output.
    for (const auto* sink : {"wasapi:speakers:output:1", "native:windows:output:1"}) {
        std::vector<AudioRoute> through{{"ab", aOut, bIn, 0.0, false}, {"ba", bOut, aIn, 0.0, false},
            {"bc", bOut, cIn, 0.0, false}, {"cx", port("300@3", "output", 1), sink, 0.0, false}};
        loops = Find(through);
        check(loops.size() == 1 && loops[0].hasExit, "an exit reached through another process counts");
    }

    // A chain without return: no circuit, even with a device that has both input and output.
    const std::vector<AudioRoute> chain{{"in", "physical:{drv}:input:1", aIn, 0.0, false},
        {"ab", aOut, bIn, 0.0, false}, {"out", bOut, "physical:{drv}:output:1", 0.0, false},
        {"win", "native:windows:input:1", bIn, 0.0, false}, {"wout", aOut, "native:windows:output:2", 0.0, false},
        {"br", "wasapi:mic:input:1", aIn, 0.0, false}, {"bw", bOut, "wasapi:mic:output:1", 0.0, false}};
    check(Find(chain).empty(), "a chain without return is no circuit; a device's sink does not feed its source");

    // A node linked to itself.
    loops = Find({{"self", aOut, aIn, 0.0, false}});
    check(loops.size() == 1 && loops[0].nodeIds == std::vector<std::string>{"process:100@1"} &&
        loops[0].routeIds == std::vector<std::string>{"self"} && !loops[0].hasExit, "a node linked to itself is a circuit");

    // Two separate circuits are reported separately.
    loops = Find({{"self", aOut, aIn, 0.0, false}, {"bc", bOut, cIn, 0.0, false},
        {"cb", port("300@3", "output", 1), bIn, 0.0, false}});
    check(loops.size() == 2, "two separate circuits");

    check(Find({}).empty(), "no routes, no circuit");

    if (failures) return 1;
    std::puts("GraphLoopsTests passed");
    return 0;
}
