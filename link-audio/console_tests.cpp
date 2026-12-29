// SPDX-License-Identifier: GPL-3.0
#include "console.h"
#include <iostream>
#define CHECK(test) do {if(!(test))throw std::runtime_error(#test);} while(0)
int main() try {
    using namespace timox_link;
    CHECK(commandWords("publish \"Mix stereo\" 2 --share-session")==
        std::vector<std::string>({"publish","Mix stereo","2","--share-session"}));
    CHECK(commandWords("  ").empty());
    for(const auto& invalid:{std::string("publish \"unfinished"),std::string(4097,'x')}){
        bool refused=false;
        try {commandWords(invalid);} catch(const std::runtime_error&){refused=true;}
        CHECK(refused);
    }
    std::ostringstream text;
    printStatus(text,{{"name","Studio"},{"peers",0},{"providers",nlohmann::json::object()},
        {"subscribe",nullptr},{"audio",{{"running",true},{"rejectedBlocks",12},{"error","Source perdue"}}}});
    CHECK(text.str().find("Studio")!=std::string::npos);
    CHECK(text.str().find("Aucun canal audio annonce")!=std::string::npos);
    CHECK(text.str().find("Blocs refuses : 12")!=std::string::npos);
    CHECK(text.str().find("Source perdue")!=std::string::npos);
    CHECK(text.str().find('{')==std::string::npos);
    CHECK(text.str().find("Moteur en cours : oui")!=std::string::npos);
    text.str("");
    printChannels(text,{{"peer-id",{{"peerName","Autre poste"},{"channels",nlohmann::json::array({{{"id","channel-id"},{"name","Piano"}}})}}}});
    CHECK(text.str().find("Autre poste (peer-id)")!=std::string::npos);
    CHECK(text.str().find("channel-id  Piano")!=std::string::npos);
    for(bool windows:{false,true}){
        const auto help=consoleHelp(windows);
        CHECK(help.find("automatiquement")!=std::string::npos);
        CHECK(help.find("sans arreter les autres")!=std::string::npos);
        CHECK(help.find("subscribe ID")!=std::string::npos);
    }
    std::cout<<"Console: parsing, readable status, channel identities and lifecycle help passed\n";
    return 0;
} catch(const std::exception& e){std::cerr<<e.what()<<'\n';return 1;}
