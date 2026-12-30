// SPDX-License-Identifier: GPL-3.0
#include "audio.h"
#include "console.h"
#include "../include/link_timeline_observation.h"
#include "pipewire_time.h"
#include <spa/param/audio/format-utils.h>
#include <sys/un.h>
#include <sys/stat.h>
#include <poll.h>
#include <iostream>

using namespace timox_link;
using namespace std::chrono;
namespace {
struct Endpoint {
    LinkAudio& link;
    std::atomic_flag& clockBusy;
    std::string node,label;
    unsigned width;
    bool usePts=false;
    bool human=false;
    int64_t previousNs=0;
    std::unique_ptr<Send> tx;
    std::unique_ptr<Subscription> rx;
    pw_stream* stream=nullptr;
    pw_stream_events events{};
    spa_hook listener{};
    std::atomic<bool> valid{};
    pw_stream_state state=PW_STREAM_STATE_UNCONNECTED;
    std::atomic<unsigned> block{};
    Endpoint(LinkAudio& l,std::atomic_flag& busy,std::string name,std::string target,unsigned channels)
        :link(l),clockBusy(busy),node(name),label(target),width(channels){}
    ~Endpoint(){
        if(stream){
            spa_hook_remove(&listener);
            pw_stream_destroy(stream);
        }
    }
    Meter& meter(){return tx?static_cast<Meter&>(*tx):*rx->audio;}
    Json status(){
        auto now=link.clock().micros();
        auto s=tx?tx->status(now):rx->audio->status(now);
        s.update({{"node",node},{"channel",label},{"channels",width},{"rate",rate},
            {"timestamp",usePts?"spa.pts":tx?"pw_buffer.time":"pw_time.presentation"},
            {"blockFrames",block.load()},{"pipewire",pw_stream_state_as_string(state)}});
        return s;
    }
    void process(){
        auto* b=pw_stream_dequeue_buffer(stream);
        if(!b){++meter().rejected;return;}
        auto& d=b->buffer->datas[0];
        const unsigned stride=width*sizeof(float);
        const auto capacity=d.maxsize/stride;
        unsigned n=0;
        auto* samples=static_cast<float*>(d.data);
        if(tx) {
            if(d.chunk->offset<=d.maxsize && d.chunk->size<=d.maxsize-d.chunk->offset &&
               !(d.chunk->offset%alignof(float)) && !(d.chunk->size%stride) &&
               (!d.chunk->stride || d.chunk->stride==int(stride)) && samples) {
                samples+=d.chunk->offset/sizeof(float);
                n=d.chunk->size/stride;
            } else meter().fail("invalid capture chunk");
        } else {
            n=samples?std::min<uint64_t>(capacity,b->requested?b->requested:capacity):0;
            d.chunk->offset=0;
            d.chunk->stride=stride;
            d.chunk->size=n*stride;
            b->size=n;
        }
        block=n;
        if(n>maximum || !samples) meter().fail("unsupported PipeWire buffer");
        bool rendered=false;
        if(n && valid && !meter().fault && !clockBusy.test_and_set()) {
            // Translate graph cycle time (monotonic) to Link's monotonic-raw domain.
            pw_time t{};
            if(pw_stream_get_time_n(stream,&t,sizeof(t))<0) meter().fail("graph time unavailable");
            else if(const auto ns=firstSampleNs(t,*b,rate,bool(tx),usePts); !ns || *ns<=0 || (usePts && *ns<=previousNs))
                meter().fail(usePts?"missing or non-increasing PipeWire PTS":"invalid PipeWire sample time");
            else {
                previousNs=*ns;
                const auto now=int64_t(pw_stream_get_nsec(stream));
                const auto start=link.clock().micros()+round<Time>(nanoseconds(*ns-now));
                const auto snapshot=link.captureAudioSessionState();
                if(tx) tx->process(samples,n,snapshot,start);
                else {rx->audio->process(samples,n,snapshot,start); rendered=true;}
            }
            clockBusy.clear();
        } else if(n && !meter().fault && valid) meter().fail("concurrent Link audio clocks");
        if(rx && !rendered){
            if(n) std::fill_n(samples,n*width,0.f);
            rx->audio->silenced+=n;
        }
        if(pw_stream_queue_buffer(stream,b)<0) meter().fail("PipeWire queue error");
    }
    void open(pw_core* core){
        events.version=PW_VERSION_STREAM_EVENTS;
        events.process=[](void* data){static_cast<Endpoint*>(data)->process();};
        events.state_changed=[](void* data,pw_stream_state old,pw_stream_state state,const char*){
            auto& e=*static_cast<Endpoint*>(data);
            e.state=state;
            if(state==PW_STREAM_STATE_ERROR || (state==PW_STREAM_STATE_UNCONNECTED && old!=state))
                e.meter().fail("PipeWire disconnected");
            if(e.human){std::cout<<"\nEtat PipeWire modifie :\n";printFields(std::cout,e.status());std::cout<<"timox-link> "<<std::flush;}
            else std::cout<<e.status().dump()<<std::endl;
        };
        events.param_changed=[](void* data,uint32_t id,const spa_pod* param){
            if(id!=SPA_PARAM_Format) return;
            auto& e=*static_cast<Endpoint*>(data);
            spa_audio_info_raw info{};
            e.valid=param && spa_format_audio_raw_parse(param,&info)>=0 &&
                info.format==SPA_AUDIO_FORMAT_F32 && info.rate==rate && info.channels==e.width &&
                (e.width==1?info.position[0]==SPA_AUDIO_CHANNEL_MONO:
                info.position[0]==SPA_AUDIO_CHANNEL_FL && info.position[1]==SPA_AUDIO_CHANNEL_FR);
            if(param && !e.valid) e.meter().fail("PipeWire format mismatch");
            else if(e.valid && e.usePts){
                uint8_t bytes[256];
                spa_pod_builder builder=SPA_POD_BUILDER_INIT(bytes,sizeof(bytes));
                const auto* meta=static_cast<const spa_pod*>(spa_pod_builder_add_object(&builder,
                    SPA_TYPE_OBJECT_ParamMeta,SPA_PARAM_Meta,
                    SPA_PARAM_META_type,SPA_POD_Id(SPA_META_Header),
                    SPA_PARAM_META_size,SPA_POD_Int(int(sizeof(spa_meta_header)))));
                if(pw_stream_update_params(e.stream,&meta,1)<0) e.meter().fail("PipeWire PTS negotiation failed");
            }
        };
        auto props=pw_properties_new(PW_KEY_NODE_NAME,node.c_str(),PW_KEY_NODE_DESCRIPTION,node.c_str(),
            PW_KEY_MEDIA_TYPE,"Audio",PW_KEY_MEDIA_CATEGORY,tx?"Capture":"Playback",
            PW_KEY_MEDIA_ROLE,"DSP","node.autoconnect","false","node.dont-reconnect","true",nullptr);
        stream=pw_stream_new(core,node.c_str(),props);
        if(!stream) throw std::runtime_error("PipeWire stream unavailable");
        pw_stream_add_listener(stream,&listener,&events,this);
        uint8_t bytes[1024];
        spa_pod_builder builder=SPA_POD_BUILDER_INIT(bytes,sizeof(bytes));
        spa_audio_info_raw f{};
        f.format=SPA_AUDIO_FORMAT_F32;
        f.rate=rate;
        f.channels=width;
        f.position[0]=width==1?SPA_AUDIO_CHANNEL_MONO:SPA_AUDIO_CHANNEL_FL;
        if(width==2) f.position[1]=SPA_AUDIO_CHANNEL_FR;
        const spa_pod* params[]={spa_format_audio_raw_build(&builder,SPA_PARAM_EnumFormat,&f)};
        if(pw_stream_connect(stream,tx?PW_DIRECTION_INPUT:PW_DIRECTION_OUTPUT,PW_ID_ANY,
            pw_stream_flags(PW_STREAM_FLAG_MAP_BUFFERS|PW_STREAM_FLAG_RT_PROCESS),params,1)<0)
            throw std::runtime_error("PipeWire connect failed");
    }
};

struct Socket {
    int fd=socket(AF_UNIX,SOCK_DGRAM|SOCK_CLOEXEC|SOCK_NONBLOCK,0);
    sockaddr_un server{AF_UNIX},local{AF_UNIX};
    Socket(std::string instance,bool daemon){
        const auto dir=getenv("XDG_RUNTIME_DIR");
        struct stat st{};
        if(!dir || stat(dir,&st) || st.st_uid!=getuid() || (st.st_mode&077))
            throw std::runtime_error("private XDG_RUNTIME_DIR required");
        auto path=std::string(dir)+"/timox-link-"+instance;
        auto own=daemon?path:path+"."+std::to_string(getpid());
        if(own.size()>=sizeof(local.sun_path)) throw std::runtime_error("socket path too long");
        strcpy(server.sun_path,path.c_str());
        strcpy(local.sun_path,own.c_str());
        if(bind(fd,(sockaddr*)&local,sizeof(local))) throw std::runtime_error(strerror(errno));
    }
    ~Socket(){close(fd);unlink(local.sun_path);}
};
int number(const std::string& s,int max){
    if(s.empty() || s.find_first_not_of("0123456789")!=std::string::npos ||
       s.size()>3 || !std::stoi(s) || std::stoi(s)>max) throw std::runtime_error("invalid numeric argument");
    return std::stoi(s);
}
void checkName(const std::string& name){
    if(name.empty() || name.size()>256 || name.find('\0')!=std::string::npos)
        throw std::runtime_error("name must have 1..256 bytes");
}
struct Relay {
    pw_main_loop* mainLoop=pw_main_loop_new(nullptr);
    pw_loop* loop=pw_main_loop_get_loop(mainLoop);
    std::string instance;
    Socket socket;
    spa_source* notify;
    // Both streams share the context's single RT data loop and one Link audio clock.
    pw_context* context=nullptr;
    pw_core* core=nullptr;
    spa_hook coreListener{};
    pw_core_events coreEvents{};
    bool disconnected=false;
    bool human=false;
    std::string inputLine;
    bool discardLine=false;
    ~Relay(){
        tx.reset();
        rx.reset();
        if(core) pw_core_disconnect(core);
        if(context) pw_context_destroy(context);
    }
    LinkAudio link;
    std::atomic_flag busy=ATOMIC_FLAG_INIT;
    std::unique_ptr<Endpoint> tx,rx;
    Json status(){
        const auto session=link.captureAppSessionState();const auto time=link.clock().micros();
        auto timeline=timelineObservation(session,time,quantum);
        timeline.update({{"enabled",link.isEnabled()},{"audioEnabled",link.isLinkAudioEnabled()},{"playing",session.isPlaying()}});
        return {{"name",link.peerName()},{"peers",link.numPeers()},{"bpm",session.tempo()},
            {"session",timeline},
            {"providers",providers(link)},{"publish",tx?tx->status():Json(nullptr)},
            {"subscribe",rx?rx->status():Json(nullptr)},{"measuredLatencyMs",nullptr}};
    }
    Json command(const std::vector<std::string>& a){
        auto op=a.at(0);
        if(op=="stop" && a.size()==1) pw_main_loop_quit(mainLoop);
        else if(op=="name" && a.size()==2){checkName(a[1]);link.setPeerName(a[1]);}
        else if(op=="list" && a.size()==1) return providers(link);
        else if(op=="status" && a.size()==1) return status();
        else if(op=="unpublish" && a.size()==1 && tx) tx.reset();
        else if(op=="unsubscribe" && a.size()==1 && rx) rx.reset();
        else if((op=="publish" && (a.size()==4 || (a.size()==5 && a[4]=="--pts")) && a[3]=="--share-session") ||
                (op=="subscribe" && a.size()==4)){
            if(disconnected) throw std::runtime_error("PipeWire lost, restart explicitly");
            const bool send=op=="publish";
            auto& endpoint=send?tx:rx;
            checkName(a[1]);
            unsigned width=number(a[2],2);
            int ms=send?0:number(a[3],500);
            if(endpoint){
                if(endpoint->usePts!=(a.size()==5) || endpoint->label!=a[1] || endpoint->width!=width ||
                    (!send && endpoint->rx->audio->offset!=milliseconds(ms)) || endpoint->meter().fault)
                    throw std::runtime_error("branch in use or failed, remove explicitly first");
                return endpoint->status();
            }
            auto e=std::make_unique<Endpoint>(link,busy,"timox-"+instance+(send?"-send":"-receive"),a[1],width);
            e->human=human;
            e->usePts=a.size()==5;
            if(send) e->tx=std::make_unique<Send>(link,a[1],width);
            else e->rx=std::make_unique<Subscription>(link,a[1],width,ms);
            e->open(core);
            endpoint=std::move(e);
        } else throw std::runtime_error("invalid command, missing branch or missing --share-session consent");
        return status();
    }
    void handle(){
        char buf[4096];
        sockaddr_un from{};
        socklen_t len=sizeof(from);
        auto n=recvfrom(socket.fd,buf,sizeof(buf),0,(sockaddr*)&from,&len);
        if(n<0) return;
        Json reply;
        try {reply=command(Json::parse(buf,buf+n).get<std::vector<std::string>>());}
        catch(const std::exception& e){reply={{"failure",e.what()}};}
        auto message=reply.dump();
        if(human){printFields(std::cout,reply);std::cout<<"timox-link> "<<std::flush;}
        else std::cout<<message<<std::endl;
        if(sendto(socket.fd,message.data(),message.size(),0,(sockaddr*)&from,len)<0)
            std::cerr<<strerror(errno)<<std::endl;
    }
    void show(){
        if(human){std::cout<<'\n';printStatus(std::cout,status());std::cout<<"timox-link> "<<std::flush;}
        else std::cout<<status().dump()<<std::endl;
    }
    void readConsole(){
        char ch;
        const auto readCount=read(STDIN_FILENO,&ch,1);
        if(readCount<=0){
            if(readCount<0)std::cerr<<"Erreur lecture console : "<<strerror(errno)<<'\n';
            pw_main_loop_quit(mainLoop);return;
        }
        if(ch!='\n'){
            if(discardLine)return;
            if(inputLine.size()==4096){inputLine.clear();discardLine=true;std::cerr<<"Commande trop longue, abandonnee.\n";}
            else inputLine+=ch;
            return;
        }
        if(discardLine){discardLine=false;std::cout<<"timox-link> "<<std::flush;return;}
        auto line=std::move(inputLine);inputLine.clear();
        try {
            auto args=commandWords(line);
            if(args.size()==1 && args[0]=="help")std::cout<<consoleHelp(false);
            else if(!args.empty()){
                if(args.size()==1 && args[0]=="quit")args[0]="stop";
                const auto reply=command(args);
                if(args[0]=="list")printChannels(std::cout,reply);
                else if(reply.contains("peers"))printStatus(std::cout,reply);
                else printFields(std::cout,reply);
            }
        } catch(const std::exception& e){std::cout<<"Erreur : "<<e.what()<<'\n';}
        std::cout<<"timox-link> "<<std::flush;
    }
    Relay(std::string id,std::string name,bool interactive):instance(id),socket(id,true),human(interactive),link(120,name){
        context=pw_context_new(loop,pw_properties_new("context.num-data-loops","1",nullptr),0);
        if(!context || !(core=pw_context_connect(context,nullptr,0)))
            throw std::runtime_error("PipeWire unavailable");
        coreEvents.version=PW_VERSION_CORE_EVENTS;
        coreEvents.error=[](void* data,uint32_t id,int,int res,const char* message){
            auto& r=*static_cast<Relay*>(data);
            std::cerr<<message<<std::endl;
            if(id==PW_ID_CORE && res==-EPIPE){
                r.disconnected=true;
                if(r.tx) r.tx->meter().fail("PipeWire stopped");
                if(r.rx) r.rx->meter().fail("PipeWire stopped");
                r.show();
            }
        };
        pw_core_add_listener(core,&coreListener,&coreEvents,this);
        notify=pw_loop_add_event(loop,[](void* data,uint64_t){
            auto& r=*static_cast<Relay*>(data);
            if(r.rx) r.rx->rx->changed(r.link);
            r.show();
        },this);
        if(!notify || !pw_loop_add_io(loop,socket.fd,SPA_IO_IN,false,
            [](void* data,int,uint32_t){static_cast<Relay*>(data)->handle();},this))
            throw std::runtime_error("control loop unavailable");
        if(human && !pw_loop_add_io(loop,STDIN_FILENO,SPA_IO_IN|SPA_IO_HUP|SPA_IO_ERR,false,
            [](void* data,int,uint32_t){static_cast<Relay*>(data)->readConsole();},this))
            throw std::runtime_error("console input unavailable");
        for(int sig:{SIGINT,SIGTERM}) pw_loop_add_signal(loop,sig,[](void* data,int){
            pw_main_loop_quit(static_cast<Relay*>(data)->mainLoop);
        },this);
        link.setChannelsChangedCallback([this]{pw_loop_signal_event(loop,notify);});
        link.setNumPeersCallback([this](auto){pw_loop_signal_event(loop,notify);});
        link.setTempoCallback([this](auto){pw_loop_signal_event(loop,notify);});
        link.setStartStopCallback([this](auto){pw_loop_signal_event(loop,notify);});
        link.enableLinkAudio(true);
        link.enable(true);
    }
};
}
int main(int argc,char** argv) try {
    std::vector<std::string> a(argv+1,argv+argc);
    bool json=false;
    if(!a.empty() && a[0]=="--json"){json=true;a.erase(a.begin());}
    if(!a.empty() && a[0]=="--help"){
        std::cout<<consoleHelp(false)<<"\nLigne de commande : timox-link [--json] INSTANCE COMMANDE\n"
            "Service / script : --json INSTANCE start NOM (sans console).\n"
            "Manuel complet : man timox-link\n";
        return 0;
    }
    if(a.empty()){
        if(json)throw std::runtime_error("--json requires INSTANCE COMMANDE");
        if(!isatty(STDIN_FILENO))throw std::runtime_error("Console interactive requise ; utiliser --json INSTANCE COMMANDE pour un script");
        std::cout<<consoleHelp(false);
        std::string line;
        for(;;){
            std::cout<<"timox-link> "<<std::flush;
            line.clear();
            for(char ch;;){
                const auto count=read(STDIN_FILENO,&ch,1);
                if(count==0)return 0;
                if(count<0)throw std::runtime_error(strerror(errno));
                if(ch=='\n')break;
                if(line.size()==4096)throw std::runtime_error("Commande limitee a 4096 octets");
                line+=ch;
            }
            try {
                auto words=commandWords(line);
                if(words.empty())continue;
                if(words.size()==1 && (words[0]=="quit" || words[0]=="stop"))return 0;
                if(words.size()==1 && words[0]=="help"){std::cout<<consoleHelp(false);continue;}
                if(words.size()==1 && (words[0]=="status" || words[0]=="list")){
                    std::cout<<"Pas encore connecte a Link. Utiliser start INSTANCE \"Nom du poste\".\n";continue;
                }
                if(words.size()!=3 || words[0]!="start")throw std::runtime_error("Utiliser start INSTANCE \"Nom du poste\", status, help ou quit");
                if(words[1].empty() || words[1].size()>24 || words[1].find_first_not_of("abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789-")!=std::string::npos)
                    throw std::runtime_error("INSTANCE : 1..24 lettres ASCII, chiffres ou tirets");
                checkName(words[2]);
                a={words[1],"start",words[2]};break;
            } catch(const std::exception& e){std::cout<<"Erreur : "<<e.what()<<'\n';}
        }
    }
    auto id=a.front();a.erase(a.begin());
    if(id.empty() || id.size()>24 || !std::all_of(id.begin(),id.end(),[](unsigned char c){return isalnum(c)||c=='-';}) || a.empty())
        throw std::runtime_error("invalid instance or missing command");
    if(a[0]=="start"){
        if(a.size()!=2) throw std::runtime_error("start requires a peer name");
        checkName(a[1]);
        if(!json && !isatty(STDIN_FILENO))throw std::runtime_error("Utiliser --json pour un service sans console");
        sigset_t mask;
        sigemptyset(&mask);sigaddset(&mask,SIGINT);sigaddset(&mask,SIGTERM);
        pthread_sigmask(SIG_BLOCK,&mask,nullptr);
        pw_init(nullptr,nullptr);
        pw_main_loop* mainLoop;
        {Relay r(id,a[1],!json);mainLoop=r.mainLoop;
         r.show();
         pw_main_loop_run(mainLoop);}
        pw_main_loop_destroy(mainLoop);
        pw_deinit();
        return 0;
    }
    Socket s(id,false);
    auto msg=Json(a).dump();
    if(connect(s.fd,(sockaddr*)&s.server,sizeof(s.server)) || send(s.fd,msg.data(),msg.size(),0)<0)
        throw std::runtime_error(strerror(errno));
    pollfd p{s.fd,POLLIN,0};
    if(poll(&p,1,3000)!=1) throw std::runtime_error("response unavailable, outcome unknown");
    char buf[131072];
    auto n=recv(s.fd,buf,sizeof(buf),MSG_TRUNC);
    if(n<=0 || size_t(n)>sizeof(buf)) throw std::runtime_error("invalid reply");
    auto reply=Json::parse(buf,buf+n);
    if(json)std::cout<<reply.dump()<<std::endl;
    else if(a[0]=="list")printChannels(std::cout,reply);
    else if(reply.contains("peers"))printStatus(std::cout,reply);
    else printFields(std::cout,reply);
    return reply.contains("failure")?2:0;
} catch(const std::exception& e){
    if(argc>1 && std::string(argv[1])=="--json")std::cerr<<Json{{"failure",e.what()}}.dump()<<std::endl;
    else std::cerr<<"Erreur : "<<e.what()<<std::endl;
    return 1;
}
