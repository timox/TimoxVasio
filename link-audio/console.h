// SPDX-License-Identifier: GPL-3.0
#pragma once
#include <nlohmann/json.hpp>
#include <iomanip>
#include <sstream>
#include <vector>

namespace timox_link {
inline std::vector<std::string> commandWords(const std::string& line) {
    if(line.size()>4096) throw std::runtime_error("Commande limitee a 4096 octets");
    std::istringstream input(line);
    std::vector<std::string> args;
    std::string value;
    while(input >> std::ws && !input.eof()) {
        if(!(input >> std::quoted(value))) throw std::runtime_error("Guillemets non fermes");
        args.push_back(value);
    }
    return args;
}
inline std::string consoleHelp(bool windows) {
    return std::string(R"(Timox Link - envoyer ou recevoir du son sur le reseau local

Link decouvre automatiquement les participants presents sur le reseau local.
Il n'existe pas de liste de sessions nommees a choisir ou a fermer a distance.
Un participant partage le tempo et la timeline ; un canal annonce du son.
Rejoindre Link ne lance ni morceau, ni publication, ni abonnement audio.

1. Rejoindre depuis cette console :
)")+(windows ? "   start TRAMES \"Nom du poste\" (moteur TimoxVasio actif a 48 kHz ; meme taille de bloc)\n"
              : "   start INSTANCE \"Nom du poste\" (session PipeWire de cet utilisateur, sans sudo)\n   INSTANCE : nom local du relais, 1..24 lettres ASCII, chiffres ou tirets.\n   name \"Nouveau nom\" renomme le participant actif.\n")+R"(
2. status : etat de notre participation, nombre de pairs, tempo et compteurs.
   Un pair de tempo seul n'annonce pas necessairement de canal audio.
   list : canaux audio annonces, avec participant, nom et identifiant ID.
   Zero pair signifie qu'aucun autre participant n'est actuellement decouvert.
3. Recevoir un canal de list :
)"+(windows ? "   subscribe ID DELAI_MS\n" : "   subscribe ID 1|2 DELAI_MS\n")+R"(   DELAI_MS : marge de reception explicite de 1 a 500 ms (exemple : 160).
   Une marge plus grande augmente le delai, sans garantir l'absence de coupures.
4. Envoyer votre son :
)"+(windows ? "   publish \"Nom du son\" --share-session\n" : "   publish \"Nom du son\" 1|2 --share-session [--pts]\n")+R"(   --share-session autorise les autres participants a recevoir ce son.
)"+(windows ? "   Reliez la source et la sortie dans le graphe TimoxVasio. Stereo uniquement.\n"
              : "   Reliez les ports du relais dans le graphe PipeWire. 1 = mono, 2 = stereo.\n")+R"(
unsubscribe : arreter de recevoir ; unpublish : retirer notre canal annonce.
stop ou quit : quitter Link et fermer ce programme, sans arreter les autres.
help : revoir cette aide. Les noms contenant des espaces prennent des guillemets.

Les canaux annonces ne sont pas un annuaire de tous les pairs de tempo.
Link ne fournit pas ici leurs noms ni une commande de fermeture collective.
Si aucun pair attendu n'apparait : verifier Link sur les deux postes,
le reseau local et le pare-feu. Aucun abonnement n'est choisi automatiquement.
)";
}
inline void printChannels(std::ostream& out,const nlohmann::json& providers) {
    if(providers.empty()) {out<<"Aucun canal audio annonce.\n";return;}
    for(const auto& peer:providers.items()) {
        out<<"Participant : "<<peer.value().at("peerName").get<std::string>()<<" ("<<peer.key()<<")\n";
        for(const auto& channel:peer.value().at("channels"))
            out<<"  "<<channel.at("id").get<std::string>()<<"  "<<channel.at("name").get<std::string>()<<'\n';
    }
}
inline void printFields(std::ostream& out,const nlohmann::json& value,unsigned indent=0) {
    static const std::pair<const char*,const char*> labels[]{
        {"session","Session Link"},{"enabled","Participation Link active"},{"audioEnabled","Partage audio active"},
        {"tempo","Tempo (BPM)"},{"bpm","Tempo (BPM)"},{"playing","Transport local en lecture"},
        {"beat","Position observee (beats)"},{"phase","Phase observee (beats)"},{"quantum","Quantum (beats)"},
        {"startStopSyncEnabled","Suivi du transport active"},{"observedAtUs","Instant monotone local (us)"},
        {"audio","Moteur audio"},{"publish","Emission locale"},{"subscribe","Reception locale"},
        {"frames","Trames / taille de bloc"},{"signalBlockFrames","Trames de blocs avec signal"},
        {"receivedFrames","Trames recues"},{"silencedFrames","Trames remplacees par du silence"},
        {"lateFrames","Trames tardives"},{"missingSequences","Sequences manquantes"},
        {"foreignBlocks","Blocs d'une autre session"},{"rejectedBlocks","Blocs refuses"},
        {"missedFrames","Trames moteur manquees"},{"error","Erreur"},{"failure","Echec"},
        {"active","Activite recente"},{"running","Moteur en cours"},{"offsetMs","Marge de reception (ms)"},
        {"correctionPpm","Correction de cadence (ppm)"},{"filterDelayUs","Delai du filtre (us)"},
        {"clockSource","Horloge audio de reference"},{"clockRateHz","Cadence observee (Hz)"},
        {"clockDriftPpm","Ecart de cadence local (ppm)"},{"clockSpanSeconds","Duree observee (s)"},
        {"measuredLatencyMs","Latence mesuree (ms)"},{"node","Port PipeWire"},{"channel","Canal audio"},
        {"channels","Nombre de canaux"},{"rate","Frequence audio (Hz)"},{"blockFrames","Taille du bloc (trames)"},
        {"pipewire","Etat PipeWire"},{"timestamp","Origine de l'horodatage"},{"name","Nom"},{"id","Identifiant du canal"},
        {"pid","Processus"},{"processStart","Identite de demarrage du processus"}
        ,{"clock","Domaine d'horloge"},{"nextQuantumBeat","Beat du prochain premier temps"},
        {"nextQuantumAtUs","Instant du prochain premier temps (us locaux)"},
        {"transportAtUs","Instant de l'intention de transport (us locaux)"}
        ,{"quantumStartBeat","Premier beat du quantum courant"},{"quantumStartAtUs","Debut du quantum courant (us locaux)"}
    };
    for(const auto& item:value.items()) {
        std::string label=item.key();
        for(const auto& entry:labels)if(item.key()==entry.first){label=entry.second;break;}
        out<<std::string(indent,' ')<<label<<" : ";
        if(item.value().is_object() || item.value().is_array()) {
            out<<'\n';printFields(out,item.value(),indent+2);
        } else if(item.value().is_null()) out<<"aucun / non mesure\n";
        else if(item.value().is_boolean()) out<<(item.value().get<bool>()?"oui":"non")<<'\n';
        else if(item.value().is_string()) out<<item.value().get<std::string>()<<'\n';
        else out<<item.value()<<'\n';
    }
}
inline void printStatus(std::ostream& out,const nlohmann::json& state) {
    out<<"Participant local : "<<state.at("name").get<std::string>()
       <<"\nAutres participants Link : "<<state.at("peers")<<'\n';
    for(const auto& item:state.items()) {
        if(item.key()=="name" || item.key()=="peers")continue;
        if(item.key()=="providers") {printChannels(out,item.value());continue;}
        printFields(out,nlohmann::json{{item.key(),item.value()}});
    }
}
}
