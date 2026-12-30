// SPDX-License-Identifier: GPL-3.0
#include "link_audio_host.h"
#include "module_hash.h"
#include <future>
#include <iostream>
#define CHECK(test) do {if(!(test))throw std::runtime_error(#test);} while(0)
int main(int argc,char** argv) try {
    CHECK(argc==2);
    using Json=nlohmann::json;
    std::string hash,error;
    CHECK(hashModule(argv[1],hash,error));
    LinkAudioHost wrong(argv[1],std::string(64,'0'));
    bool mismatch=false;
    try {wrong.Request({{"op","open"},{"frames",256},{"revision",0}});}catch(const std::runtime_error& e){mismatch=std::string(e.what()).find("SHA-256")!=std::string::npos;}
    CHECK(mismatch);
    std::mutex mutex;std::condition_variable changed;unsigned events=0;
    LinkAudioHost host(argv[1],hash);
    CHECK(host.Request({{"op","status"}}).at("audio").is_null());
    host.SetChangeListener([&]{std::lock_guard<std::mutex> lock(mutex);++events;changed.notify_one();});
    const auto state=host.Request({{"op","open"},{"frames",256},{"revision",0}});
    CHECK(state.at("audioRevision")==1);
    CHECK(state.at("channelProviders").at("peer").at("ids")==Json::array({"one","two"}));
    CHECK(state.at("session").at("tempo")==123);
    const auto eventName="Local\\LinkAudioFixture-"+std::to_string(GetCurrentProcessId());
    HANDLE release=CreateEventA(nullptr,FALSE,FALSE,eventName.c_str());CHECK(release);
    unsigned before;{std::lock_guard<std::mutex> lock(mutex);before=events;}
    auto publish=std::async(std::launch::async,[&]{
        try {host.Request({{"op","publish"},{"name",eventName},{"shareSession",true},{"revision",1}});}
        catch(const std::logic_error& e){return std::string(e.what());}
        return std::string("No refusal");
    });
    {std::unique_lock<std::mutex> lock(mutex);CHECK(changed.wait_for(lock,std::chrono::seconds(5),[&]{return events>before;}));}
    CHECK(host.Snapshot().at("audioRevision")==1);
    bool busy=false;
    try {host.Request({{"op","status"}});}catch(const std::logic_error&){busy=true;}
    CHECK(busy);
    CHECK(SetEvent(release));CloseHandle(release);
    CHECK(publish.get()=="Fixture publication refused");
    const auto closed=host.Request({{"op","close"},{"revision",1}});
    CHECK(closed.at("audio").is_null() && closed.at("audioRevision")==2);
    bool stale=false;
    try {host.Request({{"op","open"},{"frames",256},{"revision",0}});}catch(const std::logic_error&){stale=true;}
    CHECK(stale);
    host.SetChangeListener({});
    LinkAudioHost oversized(argv[1],hash);
    oversized.Request({{"op","open"},{"frames",256},{"revision",0}});
    bool bounded=false;
    try {oversized.Request({{"op","publish"},{"name","oversize"},{"shareSession",true},{"revision",1}});}
    catch(const std::runtime_error& e){bounded=std::string(e.what()).find("1 MiB")!=std::string::npos;}
    CHECK(bounded);
    CHECK(oversized.Request({{"op","close"},{"revision",1}}).at("audio").is_null());
    std::cout<<"Link Audio host: exact binary, real child, event/response distinction, refusal, close and revision passed\n";
    return 0;
} catch(const std::exception& e){std::cerr<<e.what()<<'\n';return 1;}
