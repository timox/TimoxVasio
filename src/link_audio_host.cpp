// SPDX-License-Identifier: GPL-3.0
#include "link_audio_host.h"
#include "module_hash.h"
#include <array>
#include <chrono>
#include <set>

LinkAudioHost::LinkAudioHost(std::filesystem::path executable,std::string sha256)
    :executable_(std::move(executable)),sha256_(std::move(sha256)){}

void LinkAudioHost::changed(){if(changed_)changed_();}
void LinkAudioHost::SetChangeListener(std::function<void()> listener){std::lock_guard<std::mutex> lock(state_);changed_=std::move(listener);}
void LinkAudioHost::SetLogger(std::function<void(bool,const std::string&)> logger){std::lock_guard<std::mutex> lock(state_);logger_=std::move(logger);}
LinkAudioHost::Json LinkAudioHost::Snapshot() const {
    std::lock_guard<std::mutex> lock(state_);
    auto result=observation_;result["audioRevision"]=revision_;return result;
}
void LinkAudioHost::observe(const Json& status){
    const auto fault=observation_.at("error");
    Json providers=Json::object();
    for(const auto& peer:status.at("providers").items()){
        Json ids=Json::array(),names=Json::array();
        for(const auto& channel:peer.value().at("channels")){ids.push_back(channel.at("id"));names.push_back(channel.at("name"));}
        providers[peer.key()]={{"peerName",peer.value().at("peerName")},{"ids",ids},{"channels",names}};
    }
    observation_={{"name",status.at("name")},{"audio",status.at("audio")},{"session",status.at("session")},
        {"peers",status.at("peers")},{"channelProviders",providers},{"error",broken_?fault:Json(nullptr)}};
}
void LinkAudioHost::failure(const std::string& message){
    std::lock_guard<std::mutex> lock(state_);
    broken_=true;refusal_=message;complete_=true;observation_["error"]=message;
    changed();answered_.notify_all();
}
void LinkAudioHost::line(const std::string& text){
    try {
        const auto value=Json::parse(text);
        std::lock_guard<std::mutex> lock(state_);
        if(value.value("event",std::string{})=="state_changed"){
            observe(value.at("status"));changed();return;
        }
        if(pending_.empty() || pending_=="close" || complete_)throw std::runtime_error("Unexpected Link Audio response");
        if(value.contains("failure"))refusal_=value.at("failure").get<std::string>();
        else {
            const bool starting=value.value("event",std::string{})=="starting";
            if(starting!=(pending_=="open"))throw std::runtime_error("Link Audio response does not match pending operation "+pending_);
            observe(starting?value.at("status"):value);
            if(pending_!="status")++revision_;
        }
        complete_=true;changed();answered_.notify_all();
    } catch(const std::exception& e){failure(std::string("Invalid Link Audio response: ")+e.what());}
}
void LinkAudioHost::read(HANDLE pipe,bool diagnostic){
    std::array<char,4096> bytes{};std::string partial;
    bool oversized=false;
    auto diagnose=[this](const std::string& text){
        std::function<void(bool,const std::string&)> logger;
        {std::lock_guard<std::mutex> lock(state_);logger=logger_;}
        if(logger)logger(true,text);
        const auto value=Json::parse(text,nullptr,false);
        if(value.is_object() && value.contains("failure") && value.at("failure").is_string())failure(value.at("failure").get<std::string>());
    };
    DWORD count=0;
    for(;;){
        if(!ReadFile(pipe,bytes.data(),DWORD(bytes.size()),&count,nullptr)){
            const auto code=GetLastError();
            if(code!=ERROR_BROKEN_PIPE)failure("Link Audio pipe read failed (Windows error "+std::to_string(code)+")");
            break;
        }
        if(!count)break;
        for(DWORD i=0;i<count;++i){
            if(bytes[i]=='\n'){
                if(oversized){oversized=false;continue;}
                if(!partial.empty() && partial.back()=='\r')partial.pop_back();
                if(diagnostic)diagnose(partial);
                else line(partial);
                partial.clear();
            } else {
                if(oversized)continue;
                if(partial.size()==1048576){failure("Link Audio control line exceeds 1 MiB");partial.clear();oversized=true;continue;}
                partial+=bytes[i];
            }
        }
    }
    if(!partial.empty()){
        if(diagnostic)diagnose(partial);
        else failure("Link Audio control pipe ended with an incomplete response");
    }
}
void LinkAudioHost::exited(){
    const auto wait=WaitForSingleObject(process_.process,INFINITE);
    if(output_.joinable())output_.join();if(error_.joinable())error_.join();
    DWORD code=0;const bool known=wait==WAIT_OBJECT_0 && GetExitCodeProcess(process_.process,&code);
    std::lock_guard<std::mutex> lock(state_);
    closed_=true;++revision_;
    const auto previous=observation_.at("error");
    const auto error=closing_ && known && code==0?std::string{}:
        (previous.is_string()?previous.get<std::string>()+"; ":std::string{})+
        "Link Audio client exited "+(known?std::to_string(code):std::string("without an exit status"));
    observation_={{"audio",nullptr},{"session",nullptr},{"peers",0},{"channelProviders",Json::object()},
        {"error",error.empty()?Json(nullptr):Json(error)}};
    if(pending_=="close"){refusal_=error;complete_=true;}
    else if(!pending_.empty() && !complete_){refusal_=error.empty()?"Link Audio client exited during "+pending_:error;complete_=true;}
    changed();answered_.notify_all();
}
void LinkAudioHost::release(){
    if(exit_.joinable())exit_.join();
    if(output_.joinable())output_.join();if(error_.joinable())error_.join();
    for(auto h:{process_.process,process_.input,process_.output,process_.error})if(h && !CloseHandle(h) && logger_)
        logger_(true,"Link Audio handle cleanup failed (Windows error "+std::to_string(GetLastError())+")");
    process_={};
}
LinkAudioHost::Json LinkAudioHost::Request(const Json& command){
    std::unique_lock<std::mutex> operation(operation_,std::try_to_lock);
    if(!operation)throw std::logic_error("Link Audio operation already in progress");
    const auto op=command.at("op").get<std::string>();
    std::set<std::string> fields{"op","revision"};
    if(op=="status")fields={"op"};
    else if(op=="open")fields.insert("frames");
    else if(op=="publish"){fields.insert("name");fields.insert("shareSession");}
    else if(op=="subscribe"){fields.insert("id");fields.insert("offsetMs");}
    else if(op=="switch"){fields.insert("id");fields.insert("offsetMs");fields.insert("previousId");}
    else if(op=="set-delay"){fields.insert("id");fields.insert("offsetMs");fields.insert("previousOffsetMs");}
    else if(op!="close" && op!="unpublish" && op!="unsubscribe")throw std::invalid_argument("Unknown Link Audio operation: "+op);
    for(const auto& item:command.items())if(!fields.count(item.key()))throw std::invalid_argument("Unexpected Link Audio field: "+item.key());
    if(op!="status" && !command.at("revision").is_number_unsigned() && !command.at("revision").is_number_integer())
        throw std::invalid_argument("Expected integer Link Audio revision");
    std::unique_lock<std::mutex> lock(state_);
    if(op!="status" && command.at("revision")!=revision_)throw std::logic_error("Link Audio revision changed: expected "+std::to_string(revision_)+", observed "+command.at("revision").dump());
    if(op=="status" && closed_){auto result=observation_;result["audioRevision"]=revision_;return result;}
    if(op=="open"){
        if(!closed_)throw std::logic_error("Link Audio client is already open");
        if(!command.at("frames").is_number_unsigned() && !command.at("frames").is_number_integer())throw std::invalid_argument("Expected integer frames");
        if(command.at("frames")<1 || command.at("frames")>4096)throw std::invalid_argument("Expected 1..4096 frames");
        const auto frames=command.at("frames").get<unsigned>();
        lock.unlock();release();
        std::string actual,error;
        if(!hashModule(executable_,actual,error))throw std::runtime_error(error);
        if(sha256_.empty() || actual!=sha256_)throw std::runtime_error("Link Audio client SHA-256 differs from engine build");
        lock.lock();pending_=op;complete_=false;refusal_.clear();closing_=false;broken_=false;
        if(!LaunchManagedClient(executable_,L" --managed --frames "+std::to_wstring(frames)+L" --name \"TimoxVasio Audio\"",process_,error)){
            pending_.clear();throw std::runtime_error(error);
        }
        closed_=false;
        try {
            output_=std::thread(&LinkAudioHost::read,this,process_.output,false);
            error_=std::thread(&LinkAudioHost::read,this,process_.error,true);
            exit_=std::thread(&LinkAudioHost::exited,this);
        } catch(const std::exception& e){
            broken_=true;pending_.clear();lock.unlock();
            Shutdown();
            throw std::runtime_error(std::string("Cannot supervise Link Audio client: ")+e.what());
        }
    } else {
        if(closed_)throw std::logic_error("Link Audio client is closed");
        if(broken_ && op!="close")throw std::runtime_error("Link Audio control failed; close explicitly before a new open");
        pending_=op;complete_=false;refusal_.clear();
        if(op=="close"){
            closing_=true;
            if(!CloseHandle(process_.input)){pending_.clear();throw std::runtime_error("Cannot close Link Audio input pipe");}
            process_.input=nullptr;
        } else {
            const auto text=command.dump()+"\n";DWORD written=0;
            if(!WriteFile(process_.input,text.data(),DWORD(text.size()),&written,nullptr) || written!=text.size()){
                broken_=true;pending_.clear();observation_["error"]="Cannot write Link Audio command";changed();throw std::runtime_error("Cannot write Link Audio command");
            }
        }
    }
    const bool ready=answered_.wait_for(lock,std::chrono::seconds(12),[this]{return complete_;});
    pending_.clear();
    if(!ready){broken_=true;observation_["error"]="Link Audio deadline exceeded during "+op;changed();throw std::runtime_error(observation_["error"].get<std::string>());}
    if(!refusal_.empty()){
        if(broken_)throw std::runtime_error(refusal_);
        throw std::logic_error(refusal_);
    }
    auto result=observation_;result["audioRevision"]=revision_;return result;
}
void LinkAudioHost::Shutdown(){
    if(!process_.process)return;
    {std::lock_guard<std::mutex> lock(state_);closing_=true;}
    if(process_.input){
        if(!CloseHandle(process_.input) && logger_)logger_(true,"Link Audio input cleanup failed (Windows error "+std::to_string(GetLastError())+")");
        process_.input=nullptr;
    }
    if(WaitForSingleObject(process_.process,5000)!=WAIT_OBJECT_0){
        if(logger_)logger_(true,"Link Audio cleanup deadline exceeded; terminating owned child");
        if(!TerminateProcess(process_.process,ERROR_CANCELLED) && logger_)logger_(true,"Link Audio cleanup could not terminate owned child");
    }
    release();
    std::lock_guard<std::mutex> lock(state_);
    if(!closed_){
        closed_=true;++revision_;observation_["audio"]=nullptr;observation_["session"]=nullptr;
        observation_["peers"]=0;observation_["channelProviders"]=Json::object();changed();
    }
}
LinkAudioHost::~LinkAudioHost(){Shutdown();}
