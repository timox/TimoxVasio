// Separate shared objects via driver namespace, synthetic PIDs for graph endpoints.
static bool soakHosts(unsigned n, unsigned count, bool stallFirst = false, bool loaded = false) {
    using M = AudioClientMapping;
    std::vector<std::unique_ptr<M>> hosts, owners;
    AudioRoutingLayout l;
    l.physicalDriverId = "{loop}";
    l.physicalAsioClock = true;
    l.sampleRate = 48000;
    l.bufferFrames = n;
    l.physicalInputChannels = 1;
    l.physicalOutputChannels = count;
    const auto pid = GetCurrentProcessId();
    M::ChannelMask mask{}, empty{};
    mask[0] = 1;
    for (unsigned i=0;i<count;++i) {
        auto h=M::CreateClient(i+1,pid,48000,n);
        auto o=M::OpenEngine(i+1,pid,48000);
        if (!h || !o || !o->SetEngineAttached(true) || !h->SetActiveChannels(i?empty:mask,mask,n)) return false;
        std::shared_ptr<M> view=M::OpenEngine(i+1,pid,48000);
        if (!view) return false;
        l.clients.push_back({{1,pid+i,L"host.exe"},view});
        auto id=std::to_string(i+1);
        l.routes.push_back({"out"+id,"virtual:TimoxVasio:"+std::to_string(pid+i)+":output:1","physical:{loop}:output:"+id,0.,false});
        h->PublishClientState(M::ClientState::Running);
        hosts.push_back(std::move(h)); owners.push_back(std::move(o));
    }
    auto first = l.clients.front().mapping;
    std::string err;
    auto r=AudioRoutingRuntime::Create(std::move(l),err);
    if (!r) { std::fprintf(stderr,"%s\n",err.c_str()); return false; }
    float in[256]{}, out[4][256]{};
    const float* inputs[]={in};
    float* outputs[]={out[0],out[1],out[2],out[3]};
    LARGE_INTEGER hz{};
    if (!QueryPerformanceFrequency(&hz)) return false;
    AsioDeadlineHistory history;
    std::atomic<bool> stop{false};
    std::vector<std::thread> workers;
    for (unsigned i=0;i<count;++i) workers.emplace_back([&,i]{
        auto& h=*hosts[i];
        while (!stop.load()) if (h.WaitForClientSignal(25) && h.ClientInputAvailable()==n) {
            h.MarkWorkerObservation();
            int b=h.ClientBufferIndex();
            if(b<0) return;
            h.MarkCallbackEntry();
            if (stallFirst && !i) {
                // Complete only after the engine has rejected this turn.
                Sleep(8);
            } else if (loaded && !i) {
                LARGE_INTEGER begin{}, now{};
                QueryPerformanceCounter(&begin);
                do {
                    YieldProcessor();
                    QueryPerformanceCounter(&now);
                } while (now.QuadPart - begin.QuadPart < hz.QuadPart * 3 / 1000);
            }
            std::fill_n(h.Plane(false,b,0),n,(i+1)*0.125f);
            h.MarkCallbackExit(); h.CompleteClientTurn();
        }
    });
    unsigned good=0;
    bool ok=true;
    for(unsigned k=0;k<256;++k) {
        {
            LARGE_INTEGER start{}, end{};
            QueryPerformanceCounter(&start);
            AsioCallbackWindow window(start.QuadPart, 0, hz.QuadPart*n/48000, hz.QuadPart, history);
            r->Process(inputs,outputs,n);
            QueryPerformanceCounter(&end);
            if (!window.decided) ok = false;
            window.finish(end.QuadPart);
        }
        bool all=true;
        for(unsigned i=0;i<count;++i) {
            if (!hosts[i]->SynchronousTurnActive()) ok=false;
            if(out[i][0]==0) all=false;
            else if(out[i][0]!=(i+1)*0.125f) ok=false;
        }
        if (stallFirst) {
            if (out[0][0] != 0) ok = false;
            if (out[1][0] == 0.25f) ++good;
        } else if(all) ++good;
        if (stallFirst) {
            // Begin every trial with both hosts idle. Otherwise a skipped
            // busy host could let serial observation pass this test.
            const auto until = GetTickCount64() + 500;
            while (!hosts[0]->ClientOutputAvailable() && GetTickCount64() < until) Sleep(1);
            if (!hosts[0]->ClientOutputAvailable()) { ok = false; break; }
        } else Sleep(2);
    }
    stop=true;
    for(auto& w:workers) w.join();
    if (loaded) {
        const auto accepted = first->DeadlineMeasurements().readyAfterReference.load();
        std::printf("3ms callback: %llu accepted after old limit, ", static_cast<unsigned long long>(accepted));
        if (!accepted) return false;
    }
    if (stallFirst) std::printf("stalled first host, second host only: ");
    std::printf("multi %u x %u: %u/256 complete turns\n",count,n,good);
    return ok && good>0;
}
