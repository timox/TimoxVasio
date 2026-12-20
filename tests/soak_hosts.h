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
        unsigned sequence = 0;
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
            std::fill_n(h.Plane(false,b,0),n,(i+1)*0.125f + (++sequence)/4096.f);
            h.MarkCallbackExit(); h.CompleteClientTurn();
        }
    });
    unsigned good=0, misses[4]{};
    bool ok=true;
    for(unsigned k=0;k<256;++k) {
        {
            LARGE_INTEGER start{}, end{};
            QueryPerformanceCounter(&start);
            const auto period = hz.QuadPart*n/48000;
            // Deliberately vary the previous timestamp independently of Sleep.
            const auto jitter = loaded ? 0LL : (k % 2 ? 1LL : -1LL)*period*9/16;
            AsioCallbackWindow window(start.QuadPart, start.QuadPart-period-jitter, period, hz.QuadPart, history);
            r->Process(inputs,outputs,n);
            QueryPerformanceCounter(&end);
            if (!window.decided) ok = false;
            window.finish(end.QuadPart);
        }
        bool all=true;
        for(unsigned i=0;i<count;++i) {
            if (!hosts[i]->SynchronousTurnActive()) ok=false;
            const bool silent = out[i][0] == 0;
            if (silent) { all=false; ++misses[i]; }
            const float expected = silent ? 0.f : (i+1)*0.125f + (k+1)/4096.f;
            for (unsigned j=0;j<n;++j) if (out[i][j]!=expected) ok=false;
        }
        if (stallFirst) {
            if (out[0][0] != 0) ok = false;
            if (out[1][0] != 0) ++good;
        } else if(all) ++good;
        // Drain late callbacks outside Process so tag k always denotes trial k.
        // A skipped pending host must not make a serial wait look successful.
        const auto until = GetTickCount64() + 500;
        for (auto& h : hosts) {
            while (!h->ClientOutputAvailable() && GetTickCount64()<until) Sleep(1);
            if (!h->ClientOutputAvailable()) { ok = false; break; }
        }
        if (!ok) break;
        if (!stallFirst) Sleep(2);
    }
    stop=true;
    for(auto& w:workers) w.join();
    if (loaded) {
        const auto accepted = first->DeadlineMeasurements().readyAfterReference.load();
        std::printf("3ms callback: %llu accepted after old limit, ", static_cast<unsigned long long>(accepted));
        if (accepted < 244) return false;
    }
    if (stallFirst) std::printf("stalled first host, second host only: ");
    std::printf("multi %u x %u: %u/256 complete turns\n",count,n,good);
    for (unsigned i=0;i<count;++i) {
        std::printf("host %u missed %u/256\n", i, misses[i]);
        if (hosts[i]->ClientOutputUnderruns() != misses[i]) ok=false;
    }
    // Scheduling smoke test only, never a production stability threshold.
    return ok && good >= 244;
}
