#pragma once
#include <nlohmann/json.hpp>
#include <algorithm>
#include <charconv>
#include <iostream>
#include <sstream>
#include <stdexcept>
#include <string>
#include <vector>

namespace console {
using Json = nlohmann::json;
struct Device { std::string id, name; };

inline unsigned number(const std::string& value, unsigned limit) {
    unsigned result = 0;
    const auto end = value.data() + value.size();
    const auto parsed = std::from_chars(value.data(), end, result);
    if (parsed.ec != std::errc{} || parsed.ptr != end || !result || result > limit)
        throw std::runtime_error("Nombre invalide ou hors limites.");
    return result;
}

inline bool windows(const std::string& id) { return id.rfind("wasapi-", 0) == 0; }

inline std::vector<Device> devices(const Json& state, bool playback) {
    std::vector<Device> result;
    for (const auto& item : state.at("physicalDrivers")) {
        const auto id = item.at("id").get<std::string>();
        if (windows(id) == playback) result.push_back({id, item.at("name").get<std::string>()});
    }
    return result;
}

inline std::string read(std::istream& in, std::ostream& out, const std::string& prompt) {
    out << prompt << std::flush;
    std::string line;
    if (!std::getline(in, line)) return {};
    const auto first = line.find_first_not_of(" \t\r");
    return first == std::string::npos ? "" : line.substr(first, line.find_last_not_of(" \t\r") - first + 1);
}

// The list and revision belong to the same snapshot. A number never refers to
// a different device just because Windows reordered its inventory.
template<class Client>
class Shell {
    Client& client;
    std::istream& in;
    std::ostream& out;
    Json base;
    std::vector<Device> list;
    Device selected;
    std::string context;
    bool heard = false;
    bool exclusive = false;
    Json rate, buffer;

    bool playback() const { return context == "wasapi"; }
    void reset() {
        context.clear(); selected = {}; list.clear(); base = nullptr;
        rate = buffer = nullptr; exclusive = heard = false;
    }
    void showList(const std::vector<Device>& items) {
        if (items.empty()) out << "Aucun périphérique disponible. Vérifiez les branchements et les pilotes.\n";
        for (std::size_t i = 0; i < items.size(); ++i) {
            const auto& d = items[i];
            out << i + 1 << ". " << d.name;
            if (std::count_if(items.begin(), items.end(), [&](const Device& x){ return x.name == d.name; }) > 1)
                out << " [" << d.id << "]";
            out << '\n';
        }
    }
    void enter(const std::string& kind) {
        reset();
        base = client.state();
        context = kind;
        list = devices(base, playback());
        showList(list);
        if (!playback() && list.size() == 1) choose("1");
        else if (!list.empty()) out << "Choisissez avec select N.\n";
    }
    void choose(const std::string& index) {
        selected = list.at(number(index, static_cast<unsigned>(list.size())) - 1);
        heard = false; rate = buffer = nullptr;
        const auto& engine = base.at("engine");
        if (engine.at("physicalDriverId") == selected.id) {
            if (playback()) exclusive = engine.at("clockSource").at("kind") == "wasapiExclusive";
            else {
                rate = engine.at("sampleRate");
                buffer = engine.at("bufferFrames");
            }
        } else exclusive = false;
        out << "Sélection : " << selected.name << (playback() ? " — lancez test.\n" : " — vérifiez avec review.\n");
    }
    void checkSelection() const {
        if (selected.id.empty()) throw std::runtime_error("Choisissez une sortie avec select N.");
    }
    void checkCurrent() {
        const auto current = client.state();
        const auto available = devices(current, playback());
        if (current.at("configurationRevision") != base.at("configurationRevision") ||
            std::none_of(available.begin(), available.end(), [&](const Device& d){ return d.id == selected.id; })) {
            reset();
            throw std::runtime_error("Configuration modifiée ou périphérique absent. Recommencez avec setup.");
        }
    }
    bool yes(const std::string& prompt) {
        const auto answer = read(in, out, prompt + " [oui/N] ");
        return answer == "oui" || answer == "o" || answer == "O" || answer == "yes" || answer == "y";
    }
    void test() {
        checkSelection();
        heard = false;
        checkCurrent();
        if (!yes("Baissez le volume. Jouer deux notes en mode partagé sur " + selected.name + " ?")) return;
        client.testOutput(selected.id);
        heard = yes("Avez-vous entendu les deux notes sur la bonne sortie ?");
        if (!heard) out << "Vérifiez le volume et les câbles, puis essayez une autre sortie avec select N et test.\n";
    }
    std::string kind() const { return !playback() ? "asio" : exclusive ? "wasapiExclusive" : "wasapiShared"; }
    void review() {
        checkSelection();
        out << selected.name << " · " << kind();
        if (playback()) out << (heard ? " · écoute confirmée" : " · écoute à confirmer");
        else out << " · Hz " << (rate.is_null() ? "pilote" : rate.dump())
                 << " · trames " << (buffer.is_null() ? "pilote" : buffer.dump());
        out << "\nConnexions conservées : " << base.at("configuredRoutes").size() << ".\n";
        if (!base.at("configuredRoutes").empty() && base.at("engine").at("physicalDriverId") != selected.id)
            out << "Les connexions à l’ancienne carte resteront inactives. Aucun transfert automatique.\n";
        if (exclusive) out << "Le mode exclusif réserve la sortie. Le test partagé ne garantit pas son ouverture.\n";
    }
    void apply() {
        review();
        if (playback() && !heard) throw std::runtime_error("Confirmez l’écoute avec test avant de continuer.");
        checkCurrent();
        if (!yes("Appliquer et enregistrer ? Le son peut être interrompu.")) {
            out << "Aucune modification appliquée.\n"; return;
        }
        checkCurrent();
        // Omitted bridge and default channel fields are preserved by API 2.0.
        const Json payload{{"physicalDriverId", selected.id}, {"clockSource", {{"kind",kind()}}},
            {"sampleRate",rate}, {"bufferFrames",buffer}, {"routes",base.at("configuredRoutes")},
            {"expectedConfigurationRevision",base.at("configurationRevision")}};
        if (client.apply(payload).at("accepted") != true) throw std::runtime_error("Configuration refusée.");
        const auto engine = client.state().at("engine");
        const bool ok = engine.at("physicalDriverId") == selected.id && engine.at("clockSource").at("kind") == kind()
            && (engine.at("state") == "running" || engine.at("state") == "stopped" || engine.at("state") == "idle");
        reset();
        if (!ok) throw std::runtime_error("Résultat non confirmé. Vérifiez show state avant toute nouvelle action.");
        out << "Configuration confirmée. Choisissez TimoxVasio dans votre application ASIO, puis reliez ses sorties dans Routing.\n";
    }
public:
    void setup() {
        reset();
        const auto state = client.state();
        const auto asio = devices(state, false).size(), wasapi = devices(state, true).size();
        out << "Pilotes ASIO : " << asio << " · sorties Windows : " << wasapi << "\n";
        if (!asio && !wasapi) { out << "Connectez une carte son puis relancez setup.\n"; return; }
        std::string choice;
        if (asio && wasapi) {
            choice = read(in, out, "1. Interface ASIO  2. Son Windows (WASAPI)  [Entrée pour annuler] ");
            if (choice.empty()) return;
            if (choice != "1" && choice != "2") throw std::runtime_error("Choix invalide. Relancez setup.");
        }
        enter(!asio || choice == "2" ? "wasapi" : "asio");
        if (list.empty()) return;
        while (selected.id.empty()) {
            const auto index = read(in, out, "Numéro du périphérique [Entrée pour annuler] ");
            if (index.empty()) { reset(); return; }
            try { choose(index); } catch (const std::runtime_error& e) { out << e.what() << '\n'; }
        }
        if (playback()) {
            test();
            if (!heard) {
                out << "Sélection non appliquée. Tapez list, select N puis test, ou back pour annuler.\n";
                return;
            }
        }
        apply();
    }
    Shell(Client& control, std::istream& input, std::ostream& output):client(control),in(input),out(output){}
    void midiCommand(const std::string& operation, const Json& value) {
        if (!value.is_object()) throw std::runtime_error("Expected a JSON object");
        if (operation == "apply") {
            if (!value.contains("routes") || !value.at("routes").is_array())
                throw std::runtime_error("Expected a complete MIDI configuration with routes");
            out << client.replaceMidiConfiguration(value).at("configuration").dump(2) << '\n';
        } else if (operation == "clock" || operation == "learn") {
            const auto result = operation == "clock" ? client.setMidiClock(value) : client.learnMidiClock(value);
            out << result.at("engineClock").dump(2) << '\n';
        } else throw std::runtime_error("midi clock | learn | apply");
    }
    void show(const std::string& what) {
        if (what == "midi" || what == "midi-config" || what == "midi-clock" || what == "midi-routes") {
            const auto snapshot = client.midi();
            Json result;
            if (what == "midi-config") result = snapshot.at("configuration");
            else if (what == "midi-clock") result = {{"engineClock",snapshot.at("engineClock")},
                                                    {"referenceClock",snapshot.at("referenceClock")}};
            else if (what == "midi-routes") result = {{"rules",snapshot.at("configuration").at("routes")},
                                                     {"status",snapshot.at("routes")}};
            else {
                result = {{"available",snapshot.at("available")},{"error",snapshot.at("error")},
                          {"ports",Json::array()}};
                for (const auto& port : snapshot.at("ports"))
                    result["ports"].push_back({{"id",port.at("id")},{"name",port.at("name")},
                        {"source",port.at("source")},{"destination",port.at("destination")},
                        {"online",port.at("online")}});
            }
            out << result.dump(2) << '\n';
            return;
        }
        const auto state = client.state();
        if (what == "state") out << state.at("engine").dump(2) << '\n';
        else if (what == "clients") {
            Json clients=Json::array();
            for(const auto& driver:state.at("virtualDrivers")) for(const auto& item:driver.at("clients")) {
                Json row={{"driver",driver.at("id")}};
                for(auto key:{"pid","processStart","processName","routingConfiguration","buffersReady","missingInputs","missingOutputs","activity"})
                    if(item.contains(key)) row[key]=item.at(key);
                clients.push_back(row);
            }
            out << clients.dump(2) << '\n';
        }
        else if (what == "routes") out << state.at("configuredRoutes").dump(2) << '\n';
        else if (what == "devices") {
            out << "ASIO\n"; showList(devices(state,false));
            out << "WASAPI\n"; showList(devices(state,true));
        } else throw std::runtime_error("show state | clients | devices | routes | midi | midi-clock | midi-routes | midi-config");
    }
    void run() {
        out << "TimoxVasio · setup pour le guide, ? pour les commandes, exit pour quitter.\n";
        while (in) {
            const auto line = read(in, out, "timox" + (context.empty() ? "" : " " + context) + "> ");
            if (line.empty()) continue;
            if (line == "exit" || line == "quit") return;
            try {
                std::istringstream words(line);
                std::string cmd, arg, extra;
                words >> cmd >> arg;
                if (cmd == "midi") {
                    std::string payload;
                    std::getline(words,payload);
                    midiCommand(arg,Json::parse(payload));
                    continue;
                }
                words >> extra;
                if (!extra.empty()) throw std::runtime_error("Trop de paramètres.");
                if (line == "?" || line == "help") {
                    out << "setup | show state | show clients | show devices | show routes | show midi | show midi-clock | show midi-routes | show midi-config | midi clock|learn|apply JSON | asio | wasapi | exit\n";
                    if (!context.empty()) out << "list | select N | " << (playback() ? "test | mode shared|exclusive" :
                        "rate Hz|default | buffer N|default") << " | review | apply | back (annuler)\n";
                } else if (line == "setup") setup();
                else if (cmd == "show") show(arg);
                else if (line == "asio" || line == "wasapi") enter(line);
                else if (line == "back" || line == "cancel") reset();
                else if (context.empty()) out << "Entrez asio ou wasapi, ou lancez setup.\n";
                else if (line == "list") showList(list);
                else if (cmd == "select") choose(arg);
                else if (line == "review") review();
                else if (line == "apply") apply();
                else if (playback() && line == "test") test();
                else if (playback() && (line == "mode shared" || line == "mode exclusive")) exclusive = arg == "exclusive";
                else if (!playback() && (cmd == "rate" || cmd == "buffer")) {
                    checkSelection();
                    (cmd == "rate" ? rate : buffer) = arg == "default" ? Json(nullptr) : Json(number(arg, cmd == "rate" ? 768000 : 65536));
                } else out << "Commande inconnue. Tapez ?.\n";
            } catch (const std::exception& e) { out << "Erreur : " << e.what() << '\n'; }
        }
    }
};
}
