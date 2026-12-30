// SPDX-License-Identifier: GPL-3.0
#include <windows.h>
#include <nlohmann/json.hpp>
#include <iostream>
int main(int argc,char** argv){
    using Json=nlohmann::json;
    if(argc!=6 || std::string(argv[1])!="--managed")return 2;
    const Json status={{"name","Fixture"},{"peers",1},
        {"audio",{{"pid",GetCurrentProcessId()},{"processStart","1"},{"running",true},{"frames",256},{"missedFrames",0},{"error",nullptr}}},
        {"session",{{"enabled",true},{"audioEnabled",true},{"tempo",123},{"playing",false},{"observedAtUs","1"},
            {"beat",0.0},{"phase",0.0},{"quantum",4.0},{"startStopSyncEnabled",false},
            {"clock","link-local-monotonic"},{"nextQuantumBeat",4.0},{"nextQuantumAtUs","1951220"},{"transportAtUs","0"},
            {"quantumStartBeat",0.0},{"quantumStartAtUs","1"}}},
        {"providers",{{"peer",{{"peerName","Linux"},{"channels",Json::array({{{"id","one"},{"name","Mix"}},{{"id","two"},{"name","Mix"}}})}}}}}};
    std::cout<<Json{{"event","starting"},{"status",status}}.dump()<<std::endl;
    std::string line;
    while(std::getline(std::cin,line)){
        const auto request=Json::parse(line);
        if(request.at("op")=="publish"){
            const auto name=request.at("name").get<std::string>();
            if(name=="oversize") {std::cout<<std::string(1048577,'x')<<std::endl;continue;}
            HANDLE ready=OpenEventA(SYNCHRONIZE,FALSE,name.c_str());
            if(!ready)return 3;
            std::cout<<Json{{"event","state_changed"},{"status",status}}.dump()<<std::endl;
            const auto result=WaitForSingleObject(ready,5000);CloseHandle(ready);
            if(result!=WAIT_OBJECT_0)return 4;
            std::cout<<Json{{"failure","Fixture publication refused"}}.dump()<<std::endl;
        } else std::cout<<status.dump()<<std::endl;
    }
    return 0;
}
