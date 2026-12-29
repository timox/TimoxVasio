// SPDX-License-Identifier: GPL-3.0
#pragma once
#include "audio.h"
#include "block_clock.h"
#include "audio_transport.h"
#include "realtime_callback_slot.h"
#include <thread>
#include <type_traits>

// An external client process owns this SDK v10 mapping. The engine is the server.
struct LinkPorts {
    using Mapping=AudioClientMapping;
    using State=Mapping::ClientState;
    using Json=nlohmann::json;
    using Send=timox_link::Send;
    using Subscription=timox_link::Subscription;
    struct Publication {
        ableton::LinkAudio session;
        Send audio;
        Publication(ableton::LinkAudio& reference,const std::string& name)
            :session(reference.captureAppSessionState().tempo(),reference.peerName()),audio(session,name,2){
            // The SDK exposes sinks to other participants, including our receiver.
            session.enableLinkAudio(true);
            session.enable(true);
        }
    };
    ableton::LinkAudio& link;
    const unsigned frames;
    const std::shared_ptr<std::atomic<bool>> activity;
    const HANDLE readyEvent;
    const bool managed;
    std::unique_ptr<Mapping> client;
    std::unique_ptr<Publication> tx;
    std::unique_ptr<Subscription> rx;
    timox_link::BlockClock clock;
    struct RenderContext {
        const timox_link::BlockClock& clock;
        ableton::LinkAudio& link;
        Publication* tx;
        timox_link::Receive* rx;
    };
    std::unique_ptr<RenderContext> rendering;
    RealtimeCallbackSlot callbacks{&LinkPorts::Render};
    std::atomic<bool> stop{},running{};
    std::atomic<const char*> error{};
    std::atomic<uint64_t> missed{};
    std::thread worker;

    LinkPorts(ableton::LinkAudio& session,unsigned n,std::shared_ptr<std::atomic<bool>> changed,HANDLE ready=nullptr,bool managedMode=false)
        :link(session),frames(n),activity(changed),readyEvent(ready),managed(managedMode),
         client(Mapping::CreateClient(1,GetCurrentProcessId(),timox_link::rate,n)){
        if(!client) throw std::runtime_error("SDK v10 mapping unavailable");
        client->PublishClientRequestedFormat(timox_link::rate,n);
        client->PublishClientState(State::Initialized);
        rendering=std::make_unique<RenderContext>(RenderContext{clock,link,nullptr,nullptr});
        callbacks.Publish(rendering.get());
        worker=std::thread([this]{run();});
    }
    void observe(){
        link.setChannelsChangedCallback([changed=activity,event=readyEvent]{
            if(changed) changed->store(true);
            if(event) SetEvent(event);
        });
    }
    ~LinkPorts(){
        observe();
        stop=true;
        client->SignalClient();
        worker.join();
        client->PublishClientState(State::Stopped);
        if(client->AudioEpoch()) client->RetireAudioGeneration();
        client->PublishClientState(State::Detached);
    }
    void fail(const char* msg){error=msg;running=false;if(readyEvent) SetEvent(readyEvent);}
    bool compatible(){
        return client->EngineAttached() && client->SampleRate()==timox_link::rate &&
               client->BlockFrames()==frames;
    }
    void run(){
        if(!client->EngineAttached() && !client->WaitForClientSignal(5000))
            return fail("SDK attach deadline exceeded");
        if(stop) return;
        if(!compatible()) return fail("expected attached engine at 48000 Hz and selected block size");
        Mapping::ChannelMask mask{};
        mask[0]=3;
        if(!client->SetActiveChannels(mask,mask,0,true)) return fail("SDK stereo allocation failed");
        client->PublishClientState(State::BuffersReady);
        const auto deadline=GetTickCount64()+5000;
        while(!client->AudioGenerationAcknowledged()){
            const auto now=GetTickCount64();
            if(stop) return;
            if(!compatible() || now>=deadline || !client->WaitForClientSignal(DWORD(deadline-now)))
                return fail("SDK generation changed or not acknowledged");
        }
        std::array<float,timox_link::maximum*2> input{},output{};
        client->PublishClientState(State::Running);
        running=true;
        if(readyEvent) SetEvent(readyEvent);
        unsigned reportFrames=0;
        while(!stop){
            // Wait between callbacks on the SDK client thread. Never wait in render().
            if(!client->WaitForClientSignal(2000)) return fail("SDK audio clock stopped");
            if(stop) return;
            if(!compatible() || !client->AudioGenerationAcknowledged()) return fail("SDK format or generation changed");
            auto available=client->ClientInputAvailable();
            if(!available) continue; // SDK state notification
            if(available%frames) return fail("unaligned SDK input");
            while(available>frames){
                if(client->ReadClientInput(input.data(),frames)!=frames) return fail("short expired block");
                available-=frames;
                missed+=frames;
            }
            AudioBlockTime stamp{};
            if(client->ReadClientInput(input.data(),frames,&stamp)!=frames) return fail("short timed SDK input");
            // The engine has already consumed this cycle's output. Our first
            // output follows the next cycle boundary and any pending PCM.
            if(auto reason=clock.advance(stamp,timox_link::rate,frames+client->ClientOutputAvailable()))
                return fail(reason);
            render(input.data(),output.data());
            const bool written=client->WriteClientOutput(output.data(),frames);
            client->PublishClientExchange(written?frames:0);
            if(!written) return fail("SDK output full");
            // Coalesce managed observations by exchanged audio frames. The control
            // thread owns serialization and discovery, never the render callback.
            if(managed && (reportFrames+=frames)>=timox_link::rate/2){
                reportFrames-=timox_link::rate/2;
                SetEvent(readyEvent);
            }
        }
    }
    static void Render(const float* const* in,float* const* out,uint32_t n,void* context) noexcept {
        auto& current=*static_cast<RenderContext*>(context);
        if(current.tx) current.tx->audio.process(in[0],n,
            current.tx->session.captureAudioSessionState(),current.clock.capture);
        if(current.rx) current.rx->process(out[0],n,
            current.link.captureAudioSessionState(),current.clock.playback);
    }
    void render(const float* in,float* out){
        std::fill_n(out,2*frames,0.f);
        const float* inputs[]{in};
        float* outputs[]{out};
        RealtimeCallbackSlot::Dispatch(inputs,outputs,frames,&callbacks);
    }
    template<class T>
    void replace(std::unique_ptr<T>& slot,std::unique_ptr<T> prepared={}){
        auto next=std::make_unique<RenderContext>(RenderContext{clock,link,tx.get(),rx?rx->audio.get():nullptr});
        if constexpr(std::is_same_v<T,Publication>) next->tx=prepared.get();
        else next->rx=prepared?prepared->audio.get():nullptr;
        auto retired=std::move(rendering);
        rendering=std::move(next);
        callbacks.Publish(rendering.get());
        callbacks.WaitForQuiescence(); // retire borrowed contexts off the audio thread
        slot.swap(prepared);
    }
    void change(const Json& request){
        auto op=request.at("op").get<std::string>();
        if(op=="unpublish" && tx){replace(tx);return;}
        if(op=="unsubscribe" && rx){replace(rx);observe();return;}
        if(!running || error) throw std::runtime_error("SDK client not running");
        if(op=="publish" && request.at("shareSession")==true){
            auto name=request.at("name").get<std::string>();
            if(name.empty() || name.size()>256 || name.find('\0')!=std::string::npos)
                throw std::runtime_error("expected 1..256 UTF-8 bytes");
            if(!tx) replace(tx,std::make_unique<Publication>(link,name));
            else if(tx->audio.sink.name()!=name) throw std::runtime_error("publication changed");
            return;
        }
        if(op=="subscribe" || op=="switch" || op=="set-delay"){
            auto id=request.at("id").get<std::string>();
            auto ms=request.at("offsetMs");
            if(!ms.is_number_unsigned() || ms<1 || ms>500) throw std::runtime_error("offset must be 1..500 ms");
            if(op=="set-delay"){
                if(!rx || id!=rx->id || request.at("previousOffsetMs")!=rx->audio->offset.count()/1000)
                    throw std::runtime_error("delay change requires the current subscription and offset");
                if(rx->audio->fault) throw std::runtime_error("subscription failed; unsubscribe explicitly");
                if(ms.get<unsigned>()*1000==rx->audio->offset.count())
                    throw std::runtime_error("delay is unchanged");
                // Explicit resubscription: release the SDK source before reopening it.
                replace(rx);
                observe();
                if(readyEvent) SetEvent(readyEvent);
            }
            if(op=="switch"){
                if(!rx || request.at("previousId")!=rx->id || rx->id==id)
                    throw std::runtime_error("switch requires the current subscription and a different channel");
                // Construct first. An unavailable target must leave the old stream intact.
            } else if(rx){
                if(rx->id!=id || rx->audio->offset.count()!=ms.get<int>()*1000 || rx->audio->fault)
                    throw std::runtime_error("subscription changed or failed");
                return;
            }
            replace(rx,std::make_unique<Subscription>(link,id,2,ms.get<unsigned>()));
            auto check=[a=rx->audio,id,session=&link,changed=activity,event=readyEvent]{
                if(changed) changed->store(true);
                for(auto& c:session->channels()) if(timox_link::key(c.id)==id){
                    if(event) SetEvent(event);
                    return;
                }
                a->fail("channel withdrawn");
                if(event) SetEvent(event);
            };
            link.setChannelsChangedCallback(check);
            check();
            return;
        }
        throw std::runtime_error("invalid Link audio command or inactive branch");
    }
    Json status(){
        auto now=link.clock().micros();
        auto failure=error.load();
        Json result={{"pid",GetCurrentProcessId()},{"processStart",std::to_string(client->ProcessCreationTime())},{"frames",frames},{"running",running.load()},
            {"missedFrames",missed.load()},{"error",failure?Json(failure):Json(nullptr)}};
        const auto measured=clock.reference.Current();
        if(measured.referenceRunning && running.load()){
            switch(measured.source){
                case AudioTimebaseSource::Asio: result["clockSource"]="ASIO"; break;
                case AudioTimebaseSource::Software: result["clockSource"]="Software"; break;
                case AudioTimebaseSource::Wasapi: result["clockSource"]="WASAPI"; break;
                default: break;
            }
            result["clockRateHz"]=measured.measuredRate;
            result["clockDriftPpm"]=measured.driftPpm;
            result["clockSpanSeconds"]=measured.spanSeconds;
        }
        if(tx){result["publish"]=tx->audio.status(now);result["publish"]["name"]=tx->audio.sink.name();}
        if(rx){result["subscribe"]=rx->audio->status(now);result["subscribe"]["id"]=rx->id;}
        return result;
    }
};
