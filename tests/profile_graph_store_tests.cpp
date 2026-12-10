// Profile graphs: saved, read back, deleted and searched by text. Uses a temporary directory only.
#include "profile_graph.h"
#include "profile_graph_json.h"

#include <windows.h>

#include <cstdio>
#include <fstream>
#include <iterator>
#include <string>
#include <vector>

namespace {
bool require(bool condition, const char* message) {
    if (!condition) std::fprintf(stderr, "FAIL: %s\n", message);
    return condition;
}

std::wstring temporaryDirectory() {
    wchar_t directory[MAX_PATH]{};
    if (!GetTempPathW(MAX_PATH, directory)) return {};
    std::wstring path = std::wstring(directory) + L"TimoxVasio-profile-graphs-" + std::to_wstring(GetCurrentProcessId());
    CreateDirectoryW(path.c_str(), nullptr);
    return path;
}

std::string read(const std::wstring& path) {
    std::ifstream file(path, std::ios::binary);
    return {std::istreambuf_iterator<char>(file), std::istreambuf_iterator<char>()};
}

ProfileGraph renoiseToSpeakers() {
    ProfileGraph graph;
    graph.id = "renoise-live";
    graph.name = "Renoise live";
    graph.nodes = {{"daw", "asio-client", "Renoise.exe", 2, 4}, {"out", "physical-output", "", 0, 8},
        {"tone", "test-signal", "", 0, 0}};
    graph.connections = {{"daw", 1, "out", 1, -3.0, false}, {"daw", 2, "out", 2, 0.0, true},
        {"tone", 1, "daw", 1, 0.0, false}};
    return graph;
}
}

int wmain() {
    bool passed = true;
    const auto directory = temporaryDirectory();
    if (directory.empty()) return 2;
    const auto path = directory + L"\\profile-graphs.json";
    DeleteFileW(path.c_str());
    DeleteFileW((path + L".previous").c_str());
    ProfileGraphStore store(path);

    std::vector<ProfileGraph> loaded{renoiseToSpeakers()};
    std::string error;
    passed = require(store.Load(loaded, error) && loaded.empty(), "a missing file is an empty catalogue") && passed;

    const auto graph = renoiseToSpeakers();
    passed = require(ProfileGraphs::Validate(graph, error), "a well-formed graph is valid") && passed;
    passed = require(store.Put(graph, error), "a profile is saved") && passed;
    loaded.clear();
    passed = require(store.Load(loaded, error) && loaded.size() == 1, "the saved profile is read back") && passed;
    if (loaded.size() == 1) {
        const auto& read = loaded[0];
        passed = require(read.id == "renoise-live" && read.name == "Renoise live" && read.nodes.size() == 3 &&
            read.nodes[0].type == "asio-client" && read.nodes[0].targetApplication == "Renoise.exe" &&
            read.nodes[0].inputChannels == 2 && read.nodes[0].outputChannels == 4 &&
            read.connections.size() == 3 && read.connections[0].gainDb == -3.0 && read.connections[1].mute &&
            read.connections[2].sourceNodeId == "tone", "every field survives the round trip") && passed;
    }

    auto second = renoiseToSpeakers();
    second.id = "mixxx";
    second.name = "DJ set";
    second.nodes[0].targetApplication = "Mixxx.exe";
    passed = require(store.Put(second, error), "a second profile is saved") && passed;
    const auto firstVersion = read(path);
    auto renamed = graph;
    renamed.name = "Renoise studio";
    passed = require(store.Put(renamed, error), "an existing id is replaced") && passed;
    passed = require(read(path + L".previous") == firstVersion, "the previous version is kept beside the file") && passed;
    loaded.clear();
    passed = require(store.Load(loaded, error) && loaded.size() == 2 && loaded[0].id == "renoise-live" &&
        loaded[0].name == "Renoise studio" && loaded[1].id == "mixxx", "replacement keeps the catalogue order") && passed;

    // Text search on the name and the targeted applications, case ignored, stored order, nothing else.
    const auto byName = ProfileGraphs::Find(loaded, "STUDIO");
    passed = require(byName.size() == 1 && byName[0].id == "renoise-live", "search matches the name") && passed;
    const auto byApplication = ProfileGraphs::Find(loaded, "mixxx.EXE");
    passed = require(byApplication.size() == 1 && byApplication[0].id == "mixxx", "search matches a targeted application") && passed;
    const auto everything = ProfileGraphs::Find(loaded, "");
    passed = require(everything.size() == 2 && everything[0].id == "renoise-live", "an empty query lists all, in order") && passed;
    passed = require(ProfileGraphs::Find(loaded, "ableton").empty(), "no match, no suggestion") && passed;
    passed = require(ProfileGraphs::Find(loaded, "studio mixxx").empty(), "the query is one text, not keywords") && passed;

    bool removed = false;
    passed = require(store.Remove("mixxx", removed, error) && removed, "a profile is deleted") && passed;
    passed = require(store.Remove("mixxx", removed, error) && !removed, "deleting an absent id removes nothing") && passed;
    loaded.clear();
    passed = require(store.Load(loaded, error) && loaded.size() == 1 && loaded[0].id == "renoise-live",
        "the deletion is saved") && passed;

    // Invalid graphs are refused before anything is written.
    const auto before = read(path);
    const auto refused = [&](ProfileGraph candidate, const char* message) {
        std::string reason;
        const bool ok = !ProfileGraphs::Validate(candidate, reason) && !reason.empty() && !store.Put(candidate, reason);
        passed = require(ok, message) && passed;
    };
    auto bad = graph; bad.id = "has space"; refused(bad, "an id with a space is refused");
    bad = graph; bad.name.clear(); refused(bad, "an empty name is refused");
    bad = graph; bad.nodes[0].type = "midi"; refused(bad, "an unknown node type is refused");
    bad = graph; bad.nodes[1].id = "daw"; refused(bad, "duplicate node ids are refused");
    bad = graph; bad.nodes[0].inputChannels = 0; refused(bad, "an ASIO client without inputs is refused");
    bad = graph; bad.nodes[0].targetApplication.clear(); refused(bad, "an ASIO client without targeted application is refused");
    bad = graph; bad.connections[0].sourceChannel = 5; refused(bad, "a channel beyond the node is refused");
    bad = graph; bad.connections[0].destinationNodeId = "tone"; refused(bad, "a test signal is no destination");
    bad = graph; bad.connections[0].sourceNodeId = "ghost"; refused(bad, "a connection to an absent node is refused");
    bad = graph; bad.connections[0].gainDb = 30.0; refused(bad, "a gain beyond +24 dB is refused");
    bad = graph; bad.connections.push_back(bad.connections[0]); refused(bad, "a repeated connection is refused");
    passed = require(read(path) == before, "refused graphs write nothing") && passed;

    // The JSON form refuses a missing or an extra field.
    ProfileGraph parsed;
    auto json = ProfileGraphs::ToJson(graph);
    passed = require(ProfileGraphs::FromJson(json, parsed, error) && parsed.connections.size() == 3, "JSON round trip") && passed;
    json["nodes"][0].erase("targetApplication");
    passed = require(!ProfileGraphs::FromJson(json, parsed, error), "a node without targetApplication is refused") && passed;
    json = ProfileGraphs::ToJson(graph);
    json["owner"] = "x";
    passed = require(!ProfileGraphs::FromJson(json, parsed, error), "an unknown field is refused") && passed;

    // A corrupt file is reported, never silently replaced by an empty catalogue.
    { std::ofstream file(path, std::ios::binary | std::ios::trunc); file << "{"; }
    passed = require(!store.Load(loaded, error) && !error.empty(), "a corrupt file is an error") && passed;

    DeleteFileW(path.c_str());
    DeleteFileW((path + L".previous").c_str());
    RemoveDirectoryW(directory.c_str());
    if (passed) std::puts("PASS: profile graphs are saved, read back, deleted and searched by text");
    return passed ? 0 : 1;
}
