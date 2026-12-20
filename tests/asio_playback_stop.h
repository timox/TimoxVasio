// A deck stops playing, but its ASIO stream stays open. Both clients feed
// the same stereo pair. Keep the physical clock running even on a missed turn.
static bool playbackStopRegression() {
    using M = AudioClientMapping;
    constexpr unsigned frames = 256, trials = 192;
    const auto pid = GetCurrentProcessId();
    AudioRoutingLayout layout;
    layout.physicalDriverId = "{loop}";
    layout.physicalAsioClock = true;
    layout.sampleRate = 48000;
    layout.bufferFrames = frames;
    layout.physicalOutputChannels = 2;
    std::unique_ptr<M> hosts[2], owners[2];
    M::ChannelMask stereo{}, none{};
    stereo[0] = 3;
    for (unsigned i=0;i<2;++i) {
        hosts[i]=M::CreateClient(i+1,pid,48000,frames);
        owners[i]=M::OpenEngine(i+1,pid,48000);
        if (!hosts[i] || !owners[i] || !owners[i]->SetEngineAttached(true) ||
            !hosts[i]->SetActiveChannels(none,stereo,frames)) return false;
        std::shared_ptr<M> view=M::OpenEngine(i+1,pid,48000);
        if (!view) return false;
        layout.clients.push_back({{1,pid+i,L"host.exe"},view});
        for (unsigned c=1;c<=2;++c) {
            const auto port=std::to_string(c);
            layout.routes.push_back({"out"+std::to_string(i)+port,
                "virtual:TimoxVasio:"+std::to_string(pid+i)+":output:"+port,
                "physical:{loop}:output:"+port,0.,false});
        }
        hosts[i]->PublishClientState(M::ClientState::Running);
    }
    std::string error;
    auto runtime=AudioRoutingRuntime::Create(std::move(layout),error);
    LARGE_INTEGER hz{};
    if (!runtime || !QueryPerformanceFrequency(&hz)) return false;
    const auto period=hz.QuadPart*frames/48000;
    const auto now=[] { LARGE_INTEGER q{}; QueryPerformanceCounter(&q); return q.QuadPart; };
    // Tags are exact binary fractions. A stale or wrong channel fails even
    // when client timing varies. A late reply is never expected to be replayed.
    const auto value=[](unsigned i, unsigned seq, unsigned stage) {
        return i==1 && stage==1 ? 0.f : (i+1)*0.125f + seq/8192.f;
    };
    std::atomic<bool> stop{false};
    std::atomic<unsigned> section{0};
    std::vector<std::thread> workers;
    for (unsigned i=0;i<2;++i) workers.emplace_back([&,i]{
        auto& h=*hosts[i];
        unsigned seq=0;
        while (!stop.load()) {
            if (!h.WaitForClientSignal(25) || h.ClientInputAvailable()!=frames) continue;
            const int index=h.ClientBufferIndex();
            if (index<0) return;
            h.MarkWorkerObservation();
            h.MarkCallbackEntry();
            const auto phase=section.load();
            const auto end=now()+hz.QuadPart*(i==0 ? 1900 : phase==1 ? 20 : 200)/1000000;
            const auto sample=value(i,++seq,phase);
            while (now()<end) YieldProcessor();
            std::fill_n(h.Plane(false,index,0),frames,sample);
            std::fill_n(h.Plane(false,index,1),frames,-sample);
            h.MarkCallbackExit();
            h.CompleteClientTurn();
        }
    });
    AsioDeadlineHistory history;
    LONG64 previous=0;
    float left[frames]{},right[frames]{};
    float* outputs[]={left,right};
    unsigned previousLosses[2]{};
    bool ok=true;
    for (unsigned phase=0;phase<3;++phase) {
        section.store(phase);
        unsigned misses[2]{}, physicalOverruns=0;
        for (unsigned k=0;k<trials;++k) {
            while (previous && now()<previous+period) YieldProcessor();
            const auto start=now();
            AsioCallbackWindow window(start,previous,period,hz.QuadPart,history);
            previous=start;
            runtime->Process(nullptr,outputs,frames);
            const auto end=now();
            window.finish(end);
            if (end-start>period) ++physicalOverruns;
            float expected=0.f;
            for (unsigned i=0;i<2;++i) {
                auto& h=*hosts[i];
                if (!h.SynchronousTurnActive()) ok=false;
                const auto requests=phase*trials+k+1-h.ClientInputOverruns();
                const auto lost=h.ClientOutputUnderruns();
                if (lost>previousLosses[i]) ++misses[i];
                else expected+=value(i,static_cast<unsigned>(requests),phase);
                previousLosses[i]=static_cast<unsigned>(lost);
            }
            for (unsigned j=0;j<frames;++j)
                if (left[j]!=expected || right[j]!=-expected) ok=false;
        }
        std::printf("playback phase %u: missed %u/%u and %u/%u, graph overruns %u, stereo tags %s\n",
            phase,misses[0],trials,misses[1],trials,physicalOverruns,ok?"OK":"FAIL");
        if (misses[0]>trials/10 || misses[1]>trials/10) ok=false;
    }
    stop=true;
    for (auto& worker:workers) worker.join();
    return ok;
}
