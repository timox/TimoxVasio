    static Json midiSnapshotJson(const MidiPatchbaySnapshot& snapshot) {
        const auto monitorMessages = [](const std::vector<MidiMessageSnapshot>& packets, bool sent) {
            Json messages = Json::array();
            for (const auto& message : packets) {
                const auto source = sent ? (message.scheduled ? "scheduled" : "submission") :
                    (message.fromService ? "service" : "arrival");
                messages.push_back({{"sequence", message.sequence}, {"unixMs", message.unixMs},
                    {"words", std::vector<std::uint32_t>(message.words.begin(), message.words.begin() + message.wordCount)},
                    {"eventNs", std::to_string(message.eventNs)}, {"timestampSource", source},
                    {"frame", message.frame ? Json(*message.frame) : Json(nullptr)},
                    {"generation", message.frame ? Json(message.generation) : Json(nullptr)}});
            }
            return messages;
        };
        Json ports = Json::array();
        for (const auto& port : snapshot.ports)
            ports.push_back({{"id", port.id}, {"name", port.name}, {"kind", port.kind},
                {"endpointId", port.endpointId.empty() ? Json(nullptr) : Json(port.endpointId)},
                {"endpointName", port.endpointName.empty() ? Json(nullptr) : Json(port.endpointName)},
                {"framework", port.framework.empty() ? Json(nullptr) : Json(port.framework)},
                {"transport", port.endpointTransport.empty() ? Json(nullptr) : Json(port.endpointTransport)},
                {"manufacturer", port.manufacturer.empty() ? Json(nullptr) : Json(port.manufacturer)},
                {"serialNumber", port.serialNumber.empty() ? Json(nullptr) : Json(port.serialNumber)},
                {"vendorId", port.vendorId.empty() ? Json(nullptr) : Json(port.vendorId)},
                {"productId", port.productId.empty() ? Json(nullptr) : Json(port.productId)},
                {"nativeDataFormat", port.nativeDataFormat.empty() ? Json(nullptr) : Json(port.nativeDataFormat)},
                {"supportsMultiClient", port.kind == "port" && port.online ? Json(port.supportsMultiClient) : Json(nullptr)},
                {"activeClients", port.activeClients ? Json(*port.activeClients) : Json(nullptr)},
                {"clients", [&] {
                    Json clients = Json::array();
                    for (const auto& client : port.clients)
                        clients.push_back({{"processId", client.processId},
                            {"processName", client.processName}, {"sessionName", client.sessionName}});
                    return clients;
                }()},
                {"group", port.group}, {"source", port.source}, {"destination", port.destination},
                {"online", port.online}, {"open", port.open},
                {"received", port.received}, {"sent", port.sent}, {"refused", port.refused},
                {"lastReceivedUnixMs", port.lastReceivedUnixMs > 0 ? Json(port.lastReceivedUnixMs) : Json(nullptr)},
                {"lastSentUnixMs", port.lastSentUnixMs > 0 ? Json(port.lastSentUnixMs) : Json(nullptr)},
                {"activity", {{"messages", port.activity},
                    {"lastUnixMs", port.lastActivityUnixMs > 0 ? Json(port.lastActivityUnixMs) : Json(nullptr)}}},
                {"clock", {{"ticks", port.clockTicks}, {"running", port.clockRunning},
                    {"bpm", port.clockBpm > 0 ? Json(port.clockBpm) : Json(nullptr)},
                    {"lastLightBeatUnixMs", port.lastLightBeatUnixMs > 0 ? Json(port.lastLightBeatUnixMs) : Json(nullptr)},
                    {"lastTickUnixMs", port.lastClockUnixMs > 0 ? Json(port.lastClockUnixMs) : Json(nullptr)},
                    {"echoSuspected", port.clockEchoSuspected},
                    {"transport", port.transport.empty() ? Json(nullptr) : Json(port.transport)},
                    {"transportUnixMs", port.transportUnixMs > 0 ? Json(port.transportUnixMs) : Json(nullptr)}}},
                {"activeSensing", {{"messages", port.activeSensing},
                    {"lastUnixMs", port.lastActiveSensingUnixMs > 0 ? Json(port.lastActiveSensingUnixMs) : Json(nullptr)}}},
                {"recentMessages", monitorMessages(port.recentMessages, false)},
                {"recentSentMessages", monitorMessages(port.recentSentMessages, true)},
                {"inputEndpointId", port.inputEndpointId.empty() ? Json(nullptr) : Json(port.inputEndpointId)},
                {"outputEndpointId", port.outputEndpointId.empty() ? Json(nullptr) : Json(port.outputEndpointId)},
                {"error", port.error.empty() ? Json(nullptr) : Json(port.error)}});
        Json routes = Json::array();
        for (const auto& route : snapshot.routes)
            routes.push_back({{"id", route.id}, {"active", route.active},
                {"forwarded", route.forwarded}, {"filtered", route.filtered}, {"reclocked", route.reclocked},
                {"dominantChannel", route.dominantChannel ? Json(*route.dominantChannel + 1) : Json(nullptr)},
                {"dominantChannelMessages", route.dominantChannelMessages}, {"dominantChannelTie", route.dominantChannelTie}});
        auto configuration = Json::parse(midi_patchbay_json::Encode(snapshot.configuration));
        configuration.erase("version");
        Json resultJson{{"available", snapshot.available}, {"supportsRouteActions", true},
            {"backend", snapshot.backend.empty() ? Json(nullptr) : Json(snapshot.backend)},
            {"error", snapshot.error.empty() ? Json(nullptr) : Json(snapshot.error)},
            {"configuration", std::move(configuration)}, {"ports", std::move(ports)},
            {"routes", std::move(routes)},
            {"referenceClock", {{"source", snapshot.referenceClock.source},
                {"nominalSampleRate", snapshot.referenceClock.running ? Json(snapshot.referenceClock.nominalRate) : Json(nullptr)},
                {"measuredSampleRate", snapshot.referenceClock.spanSeconds > 0 ? Json(snapshot.referenceClock.measuredRate) : Json(nullptr)},
                {"driftPpm", snapshot.referenceClock.spanSeconds > 0 ? Json(snapshot.referenceClock.driftPpm) : Json(nullptr)},
                {"measuredOverSeconds", snapshot.referenceClock.spanSeconds}}},
            {"engineClock", {{"bpm", snapshot.engineClock.bpm}, {"running", snapshot.engineClock.running},
                {"waitingForReferenceClock", snapshot.engineClock.waitingForReferenceClock},
                {"ticks", snapshot.engineClock.ticks},
                {"transport", snapshot.engineClock.transport.empty() ? Json(nullptr) : Json(snapshot.engineClock.transport)},
                {"mode", snapshot.engineClock.mode},
                {"source", snapshot.engineClock.source.empty() ? Json(nullptr) : Json(snapshot.engineClock.source)},
                {"ratio", snapshot.engineClock.ratio},
                {"locked", snapshot.engineClock.locked},
                {"linkPeers", snapshot.engineClock.linkPeers},
                {"startPending", snapshot.engineClock.startPending},
                {"learningSlot", snapshot.engineClock.learningSlot.empty() ? Json(nullptr) : Json(snapshot.engineClock.learningSlot)},
                {"learnedSignals", [&] { Json result = Json::object(); for (const auto& item : snapshot.engineClock.learnedSignals)
                    result[item.first] = {{"port", item.second.portId}, {"status", item.second.status},
                        {"channel", item.second.channel ? Json(*item.second.channel) : Json(nullptr)},
                        {"data1", item.second.data1}, {"data2", item.second.data2 ? Json(*item.second.data2) : Json(nullptr)}}; return result; }()}}}};
        if (snapshot.linkClock) {
            const auto& link = *snapshot.linkClock;
            const auto& peer = link.mixxxPeer;
            resultJson["linkClock"] = {{"mixxxDeck", peer && peer->connected ? peer->deck : 0}, {"standalone", link.standalone}, {"enabled", link.enabled}, {"running", link.running}, {"startPending", link.startPending},
                {"bpm", (link.enabled || link.standalone) ? Json(link.bpm) : Json(nullptr)}, {"peers", link.peers}, {"ticks", link.ticks},
                {"transport", link.transport.empty() ? Json(nullptr) : Json(link.transport)}};
            if (peer) resultJson["linkClock"]["mixxxPeer"] = *peer;
        }
        if (snapshot.clockTrace) {
            const auto& trace = *snapshot.clockTrace;
            Json samples = Json::array();
            for (const auto& sample : trace.samples) {
                samples.push_back({{"source", sample.source}, {"destination", sample.destination},
                    {"routeId", sample.source != sample.destination && sample.routeIndex < snapshot.routes.size()
                        ? Json(snapshot.routes[sample.routeIndex].id) : Json(nullptr)},
                    {"eventNs", std::to_string(sample.eventNs)}, {"observedNs", std::to_string(sample.observedNs)},
                    {"dispatchNs", sample.source == sample.destination || sample.dispatchNs < 0 ? Json(nullptr) : Json(sample.dispatchNs)},
                    {"sendDurationNs", sample.source == sample.destination || sample.sendDurationNs < 0 ? Json(nullptr) : Json(sample.sendDurationNs)},
                    {"originNs", sample.originNs ? Json(std::to_string(sample.originNs)) : Json(nullptr)},
                    {"beat", sample.beat}, {"accepted", sample.accepted}, {"scheduled", sample.scheduled}});
            }
            resultJson["clockTrace"] = {{"ports", trace.ports}, {"session", std::to_string(trace.session)},
                {"cursor", trace.cursor}, {"missed", trace.missed}, {"generation", trace.generation},
                {"samples", std::move(samples)}};
        }
#ifdef TIMOX_MIDI_GROUPS
        resultJson["supportsMidiGroups"] = true;
#endif
        return resultJson;
    }

    void addInputProbe(Json& snapshot) {
        auto& probe = AudioTimebase::Shared().input1;
        const auto now = std::chrono::duration_cast<std::chrono::nanoseconds>(
            std::chrono::steady_clock::now().time_since_epoch()).count();
        probe.Renew(now);
        Json attacks = Json::array();
        probe.Read(now, [&](auto time) { attacks.push_back(std::to_string(time)); });
        snapshot["clockTrace"]["input1"] = {{"active", probe.Active(now)}, {"attacks", std::move(attacks)}};
    }

    struct StreamCursor {
        unsigned version = 0;
        std::uint64_t cursor = 0;
        ULONGLONG nextTrace = 0;
        std::map<std::string, std::uint64_t> after;
    };

    Json streamSnapshot(StreamCursor& stream, unsigned version, std::atomic<bool>& devicesChanged) {
        if (stream.version != version) {
            // The epoch also changes when a different client joins or leaves.
            // Never replay the clock ring to an existing measurement.
            if (!(version & stream.version & 2u)) {
                stream.cursor = 0;
                stream.nextTrace = 0;
            }
            if (!(version & stream.version & 1u)) stream.after.clear();
            stream.version = version;
        }
        const auto now = GetTickCount64();
        const bool trace = (version & 2u) && now >= stream.nextTrace;
        if (trace) stream.nextTrace = now + ((version & 12u) ? 200 : 500);
        if (devicesChanged.exchange(false)) midi->Refresh(false);
        const auto state = midi->Snapshot(stream.after, trace ? std::optional<std::uint64_t>(stream.cursor) : std::nullopt);
        auto json = midiSnapshotJson(state);
        static const auto instance = std::to_string(GetCurrentProcessId()) + "-" + std::to_string(GetTickCount64());
        json["streamInstance"] = instance;
        if (trace && !state.clockTrace) json["clockTrace"] = nullptr;
        if (state.clockTrace && (version & 4u)) addInputProbe(json);
        if (state.clockTrace) stream.cursor = state.clockTrace->cursor;
        for (const auto& port : state.ports) {
            if (!port.recentMessages.empty()) stream.after[port.id] = port.recentMessages.back().sequence;
            if (!port.recentSentMessages.empty()) stream.after["sent:" + port.id] = port.recentSentMessages.back().sequence;
        }
        return json;
    }

    void notifyMidiMap() {
#if defined(TIMOX_ENGINE_MIDI) && !defined(TIMOX_MIDI_COMPANION)
        if (midiWake->map.load()) SetEvent(midiWake->changed);
#endif
    }

    void configureMidiRoutes() {
        server.Get("/api/v1/midi", [this](const httplib::Request& request, httplib::Response& response) {
            setCors(request, response);
            if (!midi) {
                response.status = 503;
                response.set_content(Json{{"code", "MIDI_UNAVAILABLE"},
                    {"message", "The MIDI patchbay is not running in this engine"}}.dump(), "application/json; charset=utf-8");
                return;
            }
            std::optional<std::set<std::string>> monitoredPorts;
            if (request.has_param("monitor")) {
                monitoredPorts.emplace();
                const auto ports = request.params.equal_range("monitor");
                for (auto it = ports.first; it != ports.second; ++it)
                    if (!it->second.empty()) monitoredPorts->insert(it->second);
            }
            std::map<std::string, std::uint64_t> after;
            const auto cursors = request.params.equal_range("after");
            for (auto it = cursors.first; it != cursors.second; ++it) {
                const auto& text = it->second;
                const auto separator = text.find(':');
                if (separator == std::string::npos || separator + 1 == text.size()) continue;
                std::uint64_t sequence = 0;
                const auto end = text.data() + separator;
                const auto parsed = std::from_chars(text.data(), end, sequence);
                if (parsed.ec == std::errc{} && parsed.ptr == end)
                    after[text.substr(separator + 1)] = sequence;
            }
            std::optional<std::uint64_t> clockAfter;
            if (request.has_param("clockAfter")) {
                const auto value = request.get_param_value("clockAfter");
                std::uint64_t cursor = 0;
                const auto end = value.data() + value.size();
                const auto parsed = std::from_chars(value.data(), end, cursor);
                if (parsed.ec == std::errc{} && parsed.ptr == end) clockAfter = cursor;
            }
            const bool observe = request.get_param_value("observe") == "1";
            if (!clockAfter || monitoredPorts || !observe) {
                midi->Refresh(!observe, std::move(monitoredPorts));
                notifyMidiMap();
            }
            auto snapshot = midiSnapshotJson(midi->Snapshot(after, clockAfter));
            if (clockAfter && request.get_param_value("input1") == "1" && snapshot.contains("clockTrace")) {
                addInputProbe(snapshot);
            }
            response.set_content(snapshot.dump(), "application/json; charset=utf-8");
        });
        server.Put("/api/v1/midi/clock", [this](const httplib::Request& request, httplib::Response& response) {
            setCors(request, response);
            if (!midi) {
                response.status = 503;
                response.set_content(Json{{"code", "MIDI_UNAVAILABLE"},
                    {"message", "The MIDI patchbay is not running in this engine"}}.dump(), "application/json; charset=utf-8");
                return;
            }
            std::optional<double> bpm;
            std::string transport;
            std::optional<std::string> source;
            std::optional<double> ratio;
            bool link = false;
            try {
                const auto body = Json::parse(request.body);
                bool valid = body.is_object() && !body.empty() && body.size() <= 4;
                if (valid) for (const auto& entry : body.items()) {
                    if (entry.key() == "bpm" && entry.value().is_number()) bpm = entry.value().get<double>();
                    else if (entry.key() == "transport" && entry.value().is_string()) transport = entry.value().get<std::string>();
                    else if (entry.key() == "source" && entry.value().is_string()) source = entry.value().get<std::string>();
                    else if (entry.key() == "ratio" && entry.value().is_number()) ratio = entry.value().get<double>();
                    else if (entry.key() == "clock" && entry.value() == "link") link = true;
                    else valid = false;
                }
                // The Link clock takes its tempo from the session.
                if (!valid || (link && (body.size() != 2 || transport.empty()))) throw std::invalid_argument("shape");
            } catch (const std::exception&) {
                response.status = 400;
                response.set_content(Json{{"code", "INVALID_MIDI_CLOCK"},
                    {"message", "Expected bpm (20 to 300), source, ratio (0.5, 1 or 2), and/or transport (start, stop, continue), or clock link with transport (start, stop)"}}.dump(),
                    "application/json; charset=utf-8");
                return;
            }
            const auto applied = link ? midi->SetLinkClock(transport)
                : midi->SetEngineClock(bpm, transport, source, ratio);
            if (!applied.success) {
                const auto state = midi->Snapshot();
                const bool unavailable = !state.available;
                const bool noReference = !unavailable && !link && state.engineClock.mode != "link" && !state.referenceClock.running &&
                    (transport == "start" || transport == "continue");
                response.status = unavailable ? 503 : noReference ? 409 : 400;
                response.set_content(Json{{"code", unavailable ? "MIDI_UNAVAILABLE" : noReference ? "NO_REFERENCE_CLOCK" : "INVALID_MIDI_CLOCK"},
                    {"message", applied.error}}.dump(), "application/json; charset=utf-8");
                return;
            }
            notifyMidiMap();
            response.set_content(midiSnapshotJson(midi->Snapshot()).dump(), "application/json; charset=utf-8");
        });
        server.Put("/api/v1/midi/clock/learn", [this](const httplib::Request& request, httplib::Response& response) {
            setCors(request, response);
            if (!midi) { response.status = 503; response.set_content(Json{{"code", "MIDI_UNAVAILABLE"}}.dump(), "application/json; charset=utf-8"); return; }
            try {
                const auto body = Json::parse(request.body);
                if (!body.is_object() || !body.contains("slot") || !body["slot"].is_string()) throw std::invalid_argument("slot");
                const auto slot = body["slot"].get<std::string>();
                const auto action = body.value("action", "begin");
                const auto port = body.value("port", std::string{});
                const auto result = action == "commit" ? midi->CommitMidiClockLearn(slot)
                    : action == "cancel" ? midi->CancelMidiClockLearn() : midi->BeginMidiClockLearn(slot, port);
                if (!result.success) { response.status = 400; response.set_content(Json{{"code", "INVALID_MIDI_LEARN"}, {"message", result.error}}.dump(), "application/json; charset=utf-8"); return; }
                notifyMidiMap();
                response.set_content(midiSnapshotJson(midi->Snapshot()).dump(), "application/json; charset=utf-8");
            } catch (const std::exception&) {
                response.status = 400; response.set_content(Json{{"code", "INVALID_MIDI_LEARN"}, {"message", "Expected slot and optional action begin, commit or cancel"}}.dump(), "application/json; charset=utf-8");
            }
        });
        server.Put("/api/v1/midi/configuration", [this](const httplib::Request& request, httplib::Response& response) {
            setCors(request, response);
            if (!midi) {
                response.status = 503;
                response.set_content(Json{{"code", "MIDI_UNAVAILABLE"},
                    {"message", "The MIDI patchbay is not running in this engine"}}.dump(), "application/json; charset=utf-8");
                return;
            }
            MidiPatchbayConfiguration configuration;
            std::string error;
            if (!midi_patchbay_json::Decode(request.body, configuration, error) ||
                !midi->ValidateConfiguration(configuration, error)) {
                response.status = 400;
                response.set_content(Json{{"code", "INVALID_MIDI_CONFIGURATION"}, {"message", error}}.dump(),
                    "application/json; charset=utf-8");
                return;
            }
            const auto before = midi->Snapshot();
            if (!before.available) {
                response.status = 503;
                response.set_content(Json{{"code", "MIDI_UNAVAILABLE"}, {"message", before.error}}.dump(),
                    "application/json; charset=utf-8");
                return;
            }
            const auto applied = midi->Apply(configuration);
            if (!applied.success) {
                diagnostics.Write(EngineDiagnostics::Level::Error, "midi", applied.error);
                response.status = 500;
                response.set_content(Json{{"code", "MIDI_CONFIGURATION_FAILED"}, {"message", applied.error}}.dump(),
                    "application/json; charset=utf-8");
                return;
            }
            diagnostics.Write(EngineDiagnostics::Level::Info, "midi", "MIDI patchbay applied with " +
                std::to_string(configuration.routes.size()) + " routes");
            notifyMidiMap();
            response.set_content(midiSnapshotJson(midi->Snapshot()).dump(), "application/json; charset=utf-8");
        });
    }
