#include "audio_routing_runtime.h"
#include "asio_sync_budget.h"
#include "wasapi_master.h"
#include "spsc_audio_ring.h"
#include "native_audio_backend.h"

#include <algorithm>
#include <charconv>
#include <cmath>
#include <limits>
#include <set>
#include <utility>
#include <unordered_map>
#include <unordered_set>

namespace {
std::array<double, 5> makeHighShelf(double sampleRate) {
    constexpr double pi = 3.14159265358979323846;
    constexpr double frequency = 1681.974450955533;
    constexpr double gainDb = 3.999843853973347;
    constexpr double q = 0.7071752369554196;
    const double a = std::pow(10.0, gainDb / 40.0);
    const double w = 2.0 * pi * frequency / sampleRate;
    const double cosine = std::cos(w);
    const double alpha = std::sin(w) / (2.0 * q);
    const double sqrtA = std::sqrt(a);
    const double a0 = (a + 1.0) - (a - 1.0) * cosine + 2.0 * sqrtA * alpha;
    return {{
        a * ((a + 1.0) + (a - 1.0) * cosine + 2.0 * sqrtA * alpha) / a0,
        -2.0 * a * ((a - 1.0) + (a + 1.0) * cosine) / a0,
        a * ((a + 1.0) + (a - 1.0) * cosine - 2.0 * sqrtA * alpha) / a0,
        2.0 * ((a - 1.0) - (a + 1.0) * cosine) / a0,
        ((a + 1.0) - (a - 1.0) * cosine - 2.0 * sqrtA * alpha) / a0
    }};
}

std::array<double, 5> makeLufsHighPass(double sampleRate) {
    constexpr double pi = 3.14159265358979323846;
    constexpr double frequency = 38.13547087602444;
    constexpr double q = 0.5003270373238773;
    const double w = 2.0 * pi * frequency / sampleRate;
    const double cosine = std::cos(w);
    const double alpha = std::sin(w) / (2.0 * q);
    const double a0 = 1.0 + alpha;
    return {{
        ((1.0 + cosine) * 0.5) / a0,
        (-(1.0 + cosine)) / a0,
        ((1.0 + cosine) * 0.5) / a0,
        (-2.0 * cosine) / a0,
        (1.0 - alpha) / a0
    }};
}

double processBiquad(double input, const std::array<double, 5>& coefficients,
                     double& z1, double& z2) noexcept {
    const double output = coefficients[0] * input + z1;
    z1 = coefficients[1] * input - coefficients[3] * output + z2;
    z2 = coefficients[2] * input - coefficients[4] * output;
    return output;
}

std::string virtualPrefix(std::uint32_t driverId, std::uint32_t processId) {
    (void)driverId;
    return "virtual:TimoxVasio:" + std::to_string(processId) + ":";
}

bool physicalChannel(const std::string& endpoint, const std::string& prefix, std::uint32_t& channel) {
    if (endpoint.rfind(prefix, 0) != 0) return false;
    const auto text = endpoint.data() + prefix.size();
    const auto end = endpoint.data() + endpoint.size();
    std::uint32_t oneBased = 0;
    const auto result = std::from_chars(text, end, oneBased);
    if (result.ec != std::errc{} || result.ptr != end || oneBased == 0) return false;
    channel = oneBased - 1;
    return true;
}
}

AudioRoutingRuntime::AudioRoutingRuntime(std::uint32_t frames, std::uint32_t sampleRate,
    std::size_t endpointCount,
    long inputChannels, long outputChannels)
    : bufferFrames_(frames), sampleRate_(sampleRate), endpointCount_(endpointCount),
      physicalInputChannels_(inputChannels), physicalOutputChannels_(outputChannels),
      physicalOutputBase_(static_cast<std::size_t>(inputChannels)),
      sourceSamples_(endpointCount * frames, 0.0f),
      destinationSamples_(endpointCount * frames, 0.0f),
      sourceBlocks_(endpointCount + 1, nullptr), destinationBlocks_(endpointCount, nullptr),
      peakLinear_(std::make_unique<std::atomic<float>[]>(endpointCount)),
      shortTermLufs_(std::make_unique<std::atomic<float>[]>(endpointCount)),
      shortTermLufsReady_(std::make_unique<std::atomic<bool>[]>(endpointCount)),
      meterFilterStates_(endpointCount),
      lufsBucketFrames_((std::max)(1u, sampleRate / 10u)) {
    static_assert(std::atomic<float>::is_always_lock_free,
        "Realtime peak meters require lock-free float atomics");
    testSignalSine_.resize(2048);
    for (std::size_t index = 0; index < testSignalSine_.size(); ++index)
        testSignalSine_[index] = static_cast<float>(std::sin(2.0 * 3.14159265358979323846 *
            static_cast<double>(index) / static_cast<double>(testSignalSine_.size())));
    testSignalPhaseStep_ = 1000.0 * static_cast<double>(testSignalSine_.size()) /
        static_cast<double>(sampleRate_);
    lufsShelf_ = makeHighShelf(static_cast<double>(sampleRate_));
    lufsHighPass_ = makeLufsHighPass(static_cast<double>(sampleRate_));
    for (std::size_t index = 0; index < endpointCount_; ++index) {
        peakLinear_[index].store(0.0f, std::memory_order_relaxed);
        shortTermLufs_[index].store(-120.0f, std::memory_order_relaxed);
        shortTermLufsReady_[index].store(false, std::memory_order_relaxed);
    }
}

std::unique_ptr<AudioRoutingRuntime> AudioRoutingRuntime::Create(AudioRoutingLayout layout,
    std::string& error) {
    error.clear();
    if (layout.sampleRate == 0 || layout.bufferFrames == 0 ||
        layout.physicalInputChannels < 0 || layout.physicalOutputChannels < 0) {
        error = "Audio runtime requires positive rate and buffer size and non-negative channel counts";
        return {};
    }

    std::vector<RoutingEndpoint> endpoints;
    endpoints.reserve(static_cast<std::size_t>(layout.physicalInputChannels) +
        static_cast<std::size_t>(layout.physicalOutputChannels));
    for (long channel = 0; channel < layout.physicalInputChannels; ++channel) {
        endpoints.push_back({"physical:" + layout.physicalDriverId + ":input:" +
            std::to_string(channel + 1), RoutingEndpointType::PhysicalInput, layout.sampleRate});
    }
    for (long channel = 0; channel < layout.physicalOutputChannels; ++channel) {
        endpoints.push_back({"physical:" + layout.physicalDriverId + ":output:" +
            std::to_string(channel + 1), RoutingEndpointType::PhysicalOutput, layout.sampleRate});
    }

    struct ClientIndices {
        std::array<std::size_t, AudioClientMapping::kChannelCount> inputs;
        std::array<std::size_t, AudioClientMapping::kChannelCount> outputs;
    };
    std::vector<ClientIndices> clientIndices;
    clientIndices.reserve(layout.clients.size());
    std::vector<VasioClientSnapshot> activeClients;
    activeClients.reserve(layout.clients.size());
    for (auto& client : layout.clients) {
        if (client.info.driverId != 1 || !client.mapping) continue;
        if (client.mapping->SampleRate() != layout.sampleRate) {
            error = "VASIO client sample rate differs from the selected physical clock";
            return {};
        }
        // Detached (for instance by another engine process): skip it so other routes keep running;
        // the client manager re-attaches it and the next reconcile includes it again.
        if (!client.mapping->EngineAttached()) continue;
        AudioClientMapping::ChannelMask activeInputs{};
        AudioClientMapping::ChannelMask activeOutputs{};
        if (!client.mapping->GetActiveChannels(activeInputs, activeOutputs)) {
            error = "Unable to read a consistent TimoxVasio channel snapshot";
            return {};
        }
        ClientIndices indices{};
        constexpr auto inactiveEndpoint = static_cast<std::size_t>(-1);
        indices.inputs.fill(inactiveEndpoint);
        indices.outputs.fill(inactiveEndpoint);
        const auto prefix = virtualPrefix(client.info.driverId, client.info.processId);
        for (std::uint32_t channel = 0; channel < AudioClientMapping::kChannelCount; ++channel) {
            const auto apiChannel = channel + 1;
            const auto active = std::uint64_t{1} << (channel % 64);
            if (activeInputs[channel / 64] & active) {
                indices.inputs[channel] = endpoints.size();
                endpoints.push_back({prefix + "input:" + std::to_string(apiChannel),
                    RoutingEndpointType::VirtualInput, layout.sampleRate});
            }
            if (activeOutputs[channel / 64] & active) {
                indices.outputs[channel] = endpoints.size();
                endpoints.push_back({prefix + "output:" + std::to_string(apiChannel),
                    RoutingEndpointType::VirtualOutput, layout.sampleRate});
            }
        }
        clientIndices.push_back(std::move(indices));
        activeClients.push_back(std::move(client));
    }

    std::unordered_set<const WasapiBridgeIo*> bridgePointers;
    std::unordered_map<std::string, const WasapiRoutingBinding*> bridgeEndpoints;
    std::unordered_map<std::string, std::size_t> bridgeBasesById;
    std::vector<std::size_t> bridgeBases;
    for (const auto& binding : layout.wasapiBindings) {
        const bool validId = !binding.bridgeId.empty() &&
            std::all_of(binding.bridgeId.begin(), binding.bridgeId.end(), [](unsigned char c) {
                return (c >= 'a' && c <= 'z') || (c >= 'A' && c <= 'Z') ||
                    (c >= '0' && c <= '9') || c == '_' || c == '-';
            });
        if (!validId || !binding.io || binding.resolvedEndpointId.empty() ||
            !bridgePointers.insert(binding.io.get()).second) {
            error = "WASAPI bindings require stable IDs, unique IO generations and resolved endpoints";
            return {};
        }
        const auto& format = binding.io->Format();
        const bool capture = format.direction == WasapiBridgeDirection::Capture;
        const auto logicalChannels=binding.logicalChannels?binding.logicalChannels:format.channels;
        if ((binding.groupedProcessLoopback && (!capture || binding.endpointLoopback)) ||
            format.graphSampleRate != layout.sampleRate || format.maxQuantum < layout.bufferFrames ||
            !format.channels || logicalChannels<format.channels || logicalChannels>256 ||
            (binding.endpointLoopback && !capture)) {
            error = "WASAPI generation format or loopback direction does not match the graph";
            return {};
        }
        const auto existing = bridgeBasesById.find(binding.bridgeId);
        if (existing != bridgeBasesById.end()) {
            const auto* first = bridgeEndpoints.at("wasapi:" + binding.bridgeId + ":input:1");
            const auto& firstFormat = first->io->Format();
            const auto firstChannels=first->logicalChannels?first->logicalChannels:firstFormat.channels;
            if (!binding.groupedProcessLoopback || !first->groupedProcessLoopback || !capture ||
                first->endpointLoopback || binding.endpointLoopback ||
                logicalChannels!=firstChannels || format.graphSampleRate != firstFormat.graphSampleRate ||
                format.maxQuantum != firstFormat.maxQuantum) {
                error = "Duplicate WASAPI bridge IDs are allowed only for compatible grouped process loopback sources";
                return {};
            }
            bridgeBases.push_back(existing->second);
            continue;
        }
        bridgeBases.push_back(endpoints.size());
        bridgeBasesById.emplace(binding.bridgeId, bridgeBases.back());
        for (std::size_t channel = 0; channel < logicalChannels; ++channel) {
            const auto id = "wasapi:" + binding.bridgeId + (capture ? ":input:" : ":output:") +
                std::to_string(channel + 1);
            endpoints.push_back({id, capture ? RoutingEndpointType::WasapiCapture : RoutingEndpointType::WasapiRender,
                layout.sampleRate});
            bridgeEndpoints.emplace(id, &binding);
        }
    }
    const auto masterOutput = WasapiMasterEndpoint(layout.physicalDriverId);
    for (const auto& route : layout.routes) {
        const auto source = bridgeEndpoints.find(route.sourceEndpointId);
        const auto destination = bridgeEndpoints.find(route.destinationEndpointId);
        if (source == bridgeEndpoints.end() || !source->second->endpointLoopback) continue;
        const auto& captured = source->second->resolvedEndpointId;
        if ((!masterOutput.empty() && captured == masterOutput &&
                route.destinationEndpointId.rfind("physical:" + layout.physicalDriverId + ":output:", 0) == 0) ||
            (destination != bridgeEndpoints.end() &&
                destination->second->io->Format().direction == WasapiBridgeDirection::Render &&
                captured == destination->second->resolvedEndpointId)) {
            error = "Direct endpoint loopback to its own render device is not supported";
            return {};
        }
    }
    std::vector<std::size_t> nativeBases;
    std::unordered_set<std::string> nativeIds;
    for (const auto& binding : layout.nativeBindings) {
        const auto& generation = binding.generation;
        if (binding.id != "windows" || !nativeIds.insert(binding.id).second || !generation ||
            !generation->epoch || !generation->wireGeneration) {
            error = "Native bindings require the unique windows identity and a live generation";
            return {};
        }
        nativeBases.push_back(endpoints.size());
        for (const bool source : {true, false}) {
            const auto& io = source ? generation->windowsRenderSource : generation->windowsCaptureDestination;
            if (!io || !bridgePointers.insert(io.get()).second) {
                error = "Native IO must be present and unique across all native and WASAPI bindings";
                return {};
            }
            const auto& format = io->Format();
            if (format.generationId != generation->epoch || format.channels != 2 ||
                format.graphSampleRate != layout.sampleRate || format.maxQuantum < layout.bufferFrames ||
                format.direction != (source ? WasapiBridgeDirection::Capture : WasapiBridgeDirection::Render)) {
                error = "Native IO epoch, stereo format, rate, quantum or direction does not match the graph";
                return {};
            }
            for (unsigned channel = 1; channel <= 2; ++channel)
                endpoints.push_back({"native:" + binding.id + (source ? ":input:" : ":output:") +
                    std::to_string(channel), source ? RoutingEndpointType::NativeSource : RoutingEndpointType::NativeDestination,
                    layout.sampleRate});
        }
        if (generation->windowsRenderSource->Format().maxQuantum !=
            generation->windowsCaptureDestination->Format().maxQuantum) {
            error = "Native duplex IO must share the same maximum quantum";
            return {};
        }
    }
    const auto testSignalEndpointIndex = endpoints.size();
    endpoints.push_back({"test-signal:source", RoutingEndpointType::VirtualOutput, layout.sampleRate});
    // Native metadata cannot identify feedback through Windows/WASAPI. Preserve
    // the explicit WASAPI loopback guard above; do not claim cross-backend loop detection.
    const auto actualEndpointCount = endpoints.size();
    if (actualEndpointCount > (std::numeric_limits<std::size_t>::max)() / layout.bufferFrames / sizeof(float)) {
        error = "Audio runtime sample storage dimensions overflow";
        return {};
    }
    auto runtime = std::unique_ptr<AudioRoutingRuntime>(new AudioRoutingRuntime(layout.bufferFrames,
        layout.sampleRate,
        actualEndpointCount, layout.physicalInputChannels, layout.physicalOutputChannels));
    runtime->testSignalEndpointIndex_ = testSignalEndpointIndex;
    std::string graphError;
    runtime->graph_ = RoutingGraph::Create(endpoints, layout.routes, layout.sampleRate, graphError);
    if (!runtime->graph_) {
        error = std::move(graphError);
        return {};
    }
    runtime->bridges_.reserve(layout.wasapiBindings.size() + layout.nativeBindings.size() * 2);
    std::size_t groupedCaptureChannels = 0;
    std::unordered_set<std::string> groupedCaptureIds;
    for (const auto& binding : layout.wasapiBindings) {
        if (binding.groupedProcessLoopback && !groupedCaptureIds.insert(binding.bridgeId).second)
            groupedCaptureChannels = (std::max)(groupedCaptureChannels, binding.io->Format().channels);
    }
    runtime->captureMixScratch_.resize(groupedCaptureChannels * layout.bufferFrames);
    groupedCaptureIds.clear();
    for (std::size_t index = 0; index < layout.wasapiBindings.size(); ++index) {
        BridgeBuffers buffers;
        buffers.owner = std::move(layout.wasapiBindings[index].io);
        buffers.io = buffers.owner.get();
        buffers.endpointBase = bridgeBases[index];
        buffers.logicalChannels=layout.wasapiBindings[index].logicalChannels?
            layout.wasapiBindings[index].logicalChannels:buffers.io->Format().channels;
        buffers.capture = buffers.io->Format().direction == WasapiBridgeDirection::Capture;
        const bool firstGroupedMember=layout.wasapiBindings[index].groupedProcessLoopback &&
            groupedCaptureIds.insert(layout.wasapiBindings[index].bridgeId).second;
        buffers.mixIntoCaptureSource = buffers.capture && layout.wasapiBindings[index].groupedProcessLoopback &&
            !firstGroupedMember;
        buffers.clearCaptureGroup=buffers.capture && firstGroupedMember;
        for (std::size_t channel = 0; channel < buffers.io->Format().channels; ++channel) {
            const auto offset = (buffers.endpointBase + channel) * layout.bufferFrames;
            if (buffers.capture) {
                const auto scratchOffset = channel * layout.bufferFrames;
                buffers.capturePlanes.push_back(buffers.mixIntoCaptureSource
                    ? runtime->captureMixScratch_.data() + scratchOffset
                    : runtime->sourceSamples_.data() + offset);
            }
            else buffers.renderPlanes.push_back(runtime->destinationSamples_.data() + offset);
        }
        runtime->bridges_.push_back(std::move(buffers));
    }
    runtime->nativeGenerations_.reserve(layout.nativeBindings.size());
    for (std::size_t index = 0; index < layout.nativeBindings.size(); ++index) {
        auto generation = std::move(layout.nativeBindings[index].generation);
        for (const bool source : {true, false}) {
            BridgeBuffers buffers;
            buffers.owner = source ? generation->windowsRenderSource : generation->windowsCaptureDestination;
            buffers.io = buffers.owner.get();
            buffers.endpointBase = nativeBases[index] + (source ? 0 : 2);
            buffers.capture = source;
            for (unsigned channel = 0; channel < 2; ++channel) {
                const auto offset = (buffers.endpointBase + channel) * layout.bufferFrames;
                if (source) buffers.capturePlanes.push_back(runtime->sourceSamples_.data() + offset);
                else buffers.renderPlanes.push_back(runtime->destinationSamples_.data() + offset);
            }
            runtime->bridges_.push_back(std::move(buffers));
        }
        runtime->nativeGenerations_.push_back(std::move(generation));
    }
    std::set<std::uint32_t> routedInputs;
    std::set<std::uint32_t> routedOutputs;
    const auto physicalPrefix = "physical:" + layout.physicalDriverId + ":";
    for (const auto& route : layout.routes) {
        std::uint32_t channel = 0;
        const bool input = physicalChannel(route.sourceEndpointId, physicalPrefix + "input:", channel);
        if (input)
            routedInputs.insert(channel);
        const bool output = physicalChannel(route.destinationEndpointId, physicalPrefix + "output:", channel);
        if (output)
            routedOutputs.insert(channel);
    }
    runtime->routedPhysicalInputChannels_.assign(routedInputs.begin(), routedInputs.end());
    runtime->routedPhysicalOutputChannels_.assign(routedOutputs.begin(), routedOutputs.end());
    runtime->clients_.reserve(activeClients.size());
    for (std::size_t index = 0; index < activeClients.size(); ++index) {
        ClientBuffers buffers;
        buffers.client = std::move(activeClients[index]);
        const auto& mapping = *buffers.client.mapping;
        buffers.inputStride = mapping.InputStride();
        buffers.outputStride = mapping.OutputStride();
        buffers.inputEndpointIndices.reserve(buffers.inputStride);
        buffers.outputEndpointIndices.reserve(buffers.outputStride);
        for (std::uint32_t slot = 0; slot < buffers.inputStride; ++slot) {
            const int channel = mapping.InputChannelAt(slot);
            if (channel < 0 || channel >= static_cast<int>(AudioClientMapping::kChannelCount)) {
                error = "Invalid compact input channel in TimoxVasio transport";
                return {};
            }
            buffers.inputEndpointIndices.push_back(clientIndices[index].inputs[static_cast<std::size_t>(channel)]);
        }
        for (std::uint32_t slot = 0; slot < buffers.outputStride; ++slot) {
            const int channel = mapping.OutputChannelAt(slot);
            if (channel < 0 || channel >= static_cast<int>(AudioClientMapping::kChannelCount)) {
                error = "Invalid compact output channel in TimoxVasio transport";
                return {};
            }
            buffers.outputEndpointIndices.push_back(clientIndices[index].outputs[static_cast<std::size_t>(channel)]);
        }
        if (mapping.PlaneFrames()) {
            // Immutable silence for missing ASIO output, shared by every inactive lane.
            buffers.clientOutput.resize(layout.bufferFrames, 0.0f);
            runtime->clients_.push_back(std::move(buffers));
            continue;
        }
        buffers.clientOutput.resize(static_cast<std::size_t>(buffers.outputStride) * layout.bufferFrames);
        buffers.clientInput.resize(static_cast<std::size_t>(buffers.inputStride) * layout.bufferFrames);
        runtime->clients_.push_back(std::move(buffers));
    }

    for (std::size_t endpointIndex = 0; endpointIndex < endpoints.size(); ++endpointIndex) {
        const auto& endpoint = endpoints[endpointIndex];
        const bool usedByRoute = std::any_of(layout.routes.begin(), layout.routes.end(),
            [&endpoint](const AudioRoute& route) {
                return route.sourceEndpointId == endpoint.id ||
                    route.destinationEndpointId == endpoint.id;
            });
        if (!usedByRoute) continue;

        MeterBinding binding;
        binding.endpointId = endpoint.id;
        binding.endpointIndex = endpointIndex;
        binding.clientOutput = endpoint.type == RoutingEndpointType::VirtualOutput;
        if (endpoint.type == RoutingEndpointType::VirtualInput || binding.clientOutput) {
            for (auto& client : runtime->clients_) {
                const auto prefix = virtualPrefix(client.client.info.driverId,
                    client.client.info.processId);
                if (endpoint.id.rfind(prefix, 0) == 0) {
                    binding.clientMapping = client.client.mapping.get();
                    break;
                }
            }
        }
        runtime->meterBindings_.push_back(std::move(binding));
    }
    // This prototype is a single dependency barrier. Reject feedback and
    // virtual chains, which would need a topological scheduler.
    wchar_t opt[2]{};
    const auto mode = AudioClientMapping::requestedMode.load();
    const bool selected = mode == AudioClientMapping::Mode::Sync;
    const bool multi = selected || (GetEnvironmentVariableW(L"TIMOX_TEST_MULTI", opt, 2) == 1 && opt[0] == L'1');
    if (layout.physicalAsioClock && !runtime->clients_.empty() &&
        runtime->clients_.size() <= (multi ? 4u : 1u) &&
        layout.clients.size() == runtime->clients_.size() &&
        AudioClientMapping::SyncRequested(mode)) {

        const bool simple = std::all_of(layout.routes.begin(), layout.routes.end(), [](const AudioRoute& r) {
            return r.sourceEndpointId.rfind("virtual:", 0) != 0 ||
                   r.destinationEndpointId.rfind("virtual:", 0) != 0;
        });
        LARGE_INTEGER hz{};
        if (simple && std::all_of(runtime->clients_.begin(), runtime->clients_.end(), [&](const auto& c) {
                return c.client.mapping->PlaneFrames() == layout.bufferFrames &&
                    (multi || c.inputStride) && c.outputStride && c.inputStride <= 8 && c.outputStride <= 8;
            }) &&
            QueryPerformanceFrequency(&hz)) {
            // Absolute cutoff from Process entry, including the first graph pass.
            runtime->syncBudgetTicks_ = asioSyncBudget(hz.QuadPart, layout.bufferFrames, layout.sampleRate);
            runtime->syncInputs_.resize(actualEndpointCount);
            runtime->syncOutputs_.resize(actualEndpointCount);
            // Capture is available before the client turn. Mix bridge renders
            // once alongside physical outputs, including on a client timeout.
            for (const auto& bridge : runtime->bridges_)
                for (std::size_t channel = 0; channel < bridge.renderPlanes.size(); ++channel) {
                    const auto index = bridge.endpointBase + channel;
                    runtime->syncOutputs_[index] = runtime->destinationSamples_.data() + index * layout.bufferFrames;
                }
        }
    }
    return runtime;
}

// Serialized by AudioController. Never destroy buffers while a callback owns them.
std::shared_ptr<const SignalQuality> AudioRoutingRuntime::Quality(const QualityRequest& request) {
    auto state = phase_.load(std::memory_order_acquire);
    if (request.action == "start") {
        if (state != Phase::Idle && state != Phase::Done)
            throw std::runtime_error("Another signal test is running");
        auto index = [&](const std::string& id) -> const MeterBinding& {
            for (const auto& entry : meterBindings_) if (entry.endpointId == id) return entry;
            throw std::invalid_argument("Select an active routed endpoint");
        };
        const auto& from = index(request.source);
        const auto& to = index(request.destination);
        const bool cable = !request.input.empty();
        const auto target = cable ? index(request.input).endpointIndex : to.endpointIndex;
        if (cable && (target >= physicalOutputBase_ || request.source == request.input))
            throw std::invalid_argument("Choose a separate active physical input without feedback");
        auto graph = graph_->ForMeasurement(from.endpointIndex, to.endpointIndex, request.inject, cable);
        auto data = std::make_shared<SignalQuality>(request.session, sampleRate_, bufferFrames_,
            request.inject ? endpointCount_ : from.endpointIndex, target, request.inject, cable);
        qualityClient_ = request.inject ? nullptr : from.clientMapping;
        if (qualityClient_) {
            missedBase_ = qualityClient_->ClientOutputUnderruns();
            overrunBase_ = qualityClient_->ClientOutputOverruns();
        }
        quality_ = std::move(data);
        probeGraph_ = std::move(graph);
        phase_.store(Phase::Ready, std::memory_order_release);
        signalFlags_.fetch_or(Probe, std::memory_order_release);
        return {};
    }
    if (!quality_ || request.session != quality_->session)
        throw std::runtime_error("Test ended or routing changed");
    if (request.action == "stop") {
        signalFlags_.fetch_and(~Probe, std::memory_order_release);
        while (state == Phase::Ready || state == Phase::Writing) {
            const auto next = state == Phase::Writing ? Phase::Cancel : Phase::Idle;
            if (phase_.compare_exchange_strong(state, next, std::memory_order_acq_rel)) {
                state = next;
                break;
            }
        }
        if (state != Phase::Cancel) {
            quality_.reset();
            probeGraph_.reset();
            phase_.store(Phase::Idle, std::memory_order_release);
        }
        return {};
    }
    if (state == Phase::Idle || state == Phase::Cancel) throw std::runtime_error("Test stopped");
    if (state != Phase::Done) return {};
    probeGraph_.reset();
    phase_.store(Phase::Idle, std::memory_order_release);
    return std::move(quality_);
}

bool AudioRoutingRuntime::StartTestSignal() noexcept {
    if (testSignalEndpointIndex_ >= endpointCount_) return false;
    signalFlags_.fetch_or(Generator, std::memory_order_release);
    return true;
}

void AudioRoutingRuntime::StopTestSignal() noexcept {
    signalFlags_.fetch_and(~Generator, std::memory_order_release);
}

std::vector<AudioMeterSnapshot> AudioRoutingRuntime::ReadMeters() {
    std::vector<AudioMeterSnapshot> result;
    result.reserve(meterBindings_.size());
    for (const auto& binding : meterBindings_) {
        AudioMeterSnapshot meter;
        meter.endpointId = binding.endpointId;
        meter.peakLinear = peakLinear_[binding.endpointIndex].load(std::memory_order_acquire);
        meter.shortTermLufs = shortTermLufs_[binding.endpointIndex].load(std::memory_order_acquire);
        meter.shortTermLufsReady = shortTermLufsReady_[binding.endpointIndex].load(std::memory_order_acquire);
        if (binding.clientMapping) {
            if (binding.clientOutput) {
                meter.underruns = binding.clientMapping->ClientOutputUnderruns();
                meter.overruns = binding.clientMapping->ClientOutputOverruns();
            } else {
                meter.underruns = binding.clientMapping->ClientInputUnderruns();
                meter.overruns = binding.clientMapping->ClientInputOverruns();
            }
        }
        result.push_back(std::move(meter));
    }
    return result;
}

bool AudioRoutingRuntime::SetCorrelationPair(const std::string& leftEndpointId,
                                             const std::string& rightEndpointId) noexcept {
    std::size_t left = static_cast<std::size_t>(-1);
    std::size_t right = static_cast<std::size_t>(-1);
    for (const auto& binding : meterBindings_) {
        if (!binding.clientOutput) continue;
        if (binding.endpointId == leftEndpointId) left = binding.endpointIndex;
        if (binding.endpointId == rightEndpointId) right = binding.endpointIndex;
    }
    if (left == static_cast<std::size_t>(-1) || right == static_cast<std::size_t>(-1) || left == right)
        return false;

    correlationGeneration_.fetch_add(1, std::memory_order_acq_rel);
    correlationLeftIndex_.store(left, std::memory_order_relaxed);
    correlationRightIndex_.store(right, std::memory_order_relaxed);
    correlationGeneration_.fetch_add(1, std::memory_order_release);
    return true;
}

bool AudioRoutingRuntime::SetRecordingEndpoints(const std::string& leftEndpointId,
    const std::string& rightEndpointId, SpscAudioRing* ring) noexcept {
    if (!ring) {
        recordingRing_.store(nullptr, std::memory_order_release);
        recordingLeftIndex_.store(static_cast<std::size_t>(-1), std::memory_order_relaxed);
        recordingRightIndex_.store(static_cast<std::size_t>(-1), std::memory_order_relaxed);
        return true;
    }
    std::size_t left = static_cast<std::size_t>(-1), right = static_cast<std::size_t>(-1);
    for (const auto& binding : meterBindings_) {
        if (binding.endpointId == leftEndpointId) left = binding.endpointIndex;
        if (binding.endpointId == rightEndpointId) right = binding.endpointIndex;
    }
    if (left == static_cast<std::size_t>(-1) || right == static_cast<std::size_t>(-1) || left == right) return false;
    recordingLeftIndex_.store(left, std::memory_order_relaxed);
    recordingRightIndex_.store(right, std::memory_order_relaxed);
    recordingRing_.store(ring, std::memory_order_release);
    return true;
}

void AudioRoutingRuntime::StopCorrelation() noexcept {
    correlationGeneration_.fetch_add(1, std::memory_order_acq_rel);
    correlationLeftIndex_.store(static_cast<std::size_t>(-1), std::memory_order_relaxed);
    correlationRightIndex_.store(static_cast<std::size_t>(-1), std::memory_order_relaxed);
    correlationGeneration_.fetch_add(1, std::memory_order_release);
}

AudioCorrelationSnapshot AudioRoutingRuntime::ReadCorrelation() const noexcept {
    const auto generation = correlationGeneration_.load(std::memory_order_acquire);
    if ((generation & 1u) || generation == 0 ||
        correlationLeftIndex_.load(std::memory_order_relaxed) == static_cast<std::size_t>(-1) ||
        correlationRightIndex_.load(std::memory_order_relaxed) == static_cast<std::size_t>(-1) ||
        correlationPublishedGeneration_.load(std::memory_order_acquire) != generation)
        return {};
    return {true, correlationHasSignal_.load(std::memory_order_relaxed),
        correlationValue_.load(std::memory_order_relaxed)};
}

void AudioRoutingRuntime::ProcessSynchronous(const RoutingGraph& graph, LONG64 start, bool precleared) noexcept {
    for (auto& c : clients_)
        for (auto endpoint : c.inputEndpointIndices)
            if (endpoint != static_cast<std::size_t>(-1))
                syncInputs_[endpoint] = destinationBlocks_[endpoint];
    graph.Process(sourceBlocks_.data(), syncInputs_.data(), bufferFrames_);
    // Wake every independent host before waiting. One deadline for the entire graph.
    for (auto& c : clients_) {
        auto& mapping = *c.client.mapping;
        const auto turn = c.turn;
        if (turn.input < 0 || !mapping.EngineAttached() || mapping.AudioEpoch() != mapping.PublishedAudioEpoch()) {
            c.turn = {};
            continue;
        }
        for (unsigned i = 0; i < c.inputStride; ++i) {
            auto* plane = mapping.Plane(true, turn.input, i);
            const auto endpoint = c.inputEndpointIndices[i];
            if (endpoint != static_cast<std::size_t>(-1))
                std::copy_n(syncInputs_[endpoint], bufferFrames_, plane);
            else std::fill_n(plane, bufferFrames_, 0.f);
        }
        mapping.PublishInputs(turn, start);
    }
    // Check every pending client before yielding. A slow first host must
    // never consume the observation window of a faster one.
    using Poll = AudioClientMapping::Poll;
    auto* window = AsioCallbackWindow::current;
    const LONG64 reference = start + syncBudgetTicks_;
    const LONG64 deadline = window ? window->deadline(reference) : reference;
    unsigned pending = 0;
    for (auto& c : clients_) {
        c.awaiting = c.turn.input >= 0;
        if (c.awaiting) ++pending;
    }
    while (pending) {
        bool yield = false;
        for (auto& c : clients_) {
            if (!c.awaiting) continue;
            auto& mapping = *c.client.mapping;
            const auto result = mapping.PollSynchronousTurn(c.turn, deadline, yield);
            if (result == Poll::Pending) continue;
            c.awaiting = false;
            --pending;
            if (window) mapping.RecordSyncDeadline(start, deadline, reference, result);
            if (result != Poll::Ready) continue;
            for (unsigned i = 0; i < c.outputStride; ++i) {
                const auto endpoint = c.outputEndpointIndices[i];
                if (endpoint != static_cast<std::size_t>(-1))
                    sourceBlocks_[endpoint] = mapping.Plane(false, c.turn.input, i);
            }
        }
        if (pending) {
            if (yield) SwitchToThread();
            else YieldProcessor();
        }
    }
    if (window) {
        LARGE_INTEGER decision{};
        window->limit = deadline;
        if (QueryPerformanceCounter(&decision)) window->decided = decision.QuadPart;
    }
    for (long i = 0; i < physicalOutputChannels_; ++i)
        syncOutputs_[physicalOutputBase_ + i] = destinationBlocks_[physicalOutputBase_ + i];
    graph.Process(sourceBlocks_.data(), syncOutputs_.data(), bufferFrames_, precleared);
    if (window) {
        LARGE_INTEGER mixed{};
        if (QueryPerformanceCounter(&mixed)) window->mixed = mixed.QuadPart;
    }
    for (auto& c : clients_) {
        if (c.turn.input >= 0) c.client.mapping->MarkRenderEnd();
        c.turn = {};
    }
}

void AudioRoutingRuntime::Process(const float* const* physicalInputs, float* const* physicalOutputs,
                                  std::uint32_t frames, bool physicalOutputsPrecleared) noexcept {
    if (frames != bufferFrames_ || !graph_) {
        if (physicalOutputs) {
            for (long channel = 0; channel < physicalOutputChannels_; ++channel)
                if (physicalOutputs[channel]) std::fill_n(physicalOutputs[channel], frames, 0.0f);
        }
        return;
    }

    const bool sampleStages = stageMeasurementsEnabled_.load(std::memory_order_relaxed) &&
        (++stageSampleIndex_ % 16u == 0);
    LARGE_INTEGER readStart{};
    if (sampleStages || syncBudgetTicks_) QueryPerformanceCounter(&readStart);
    bool observedClient = false;

    std::fill_n(sourceBlocks_.begin(), endpointCount_, nullptr);
    std::fill(destinationBlocks_.begin(), destinationBlocks_.end(), nullptr);
    for (long channel = 0; channel < physicalInputChannels_; ++channel)
        sourceBlocks_[static_cast<std::size_t>(channel)] = physicalInputs ? physicalInputs[channel] : nullptr;
    for (long channel = 0; channel < physicalOutputChannels_; ++channel)
        destinationBlocks_[physicalOutputBase_ + static_cast<std::size_t>(channel)] =
            physicalOutputs ? physicalOutputs[channel] : nullptr;

    for (auto& client : clients_) {
        auto& mapping = *client.client.mapping;
        const bool attached = mapping.EngineAttached();
        const bool currentGeneration = mapping.AudioEpoch() &&
            mapping.AudioEpoch() == mapping.PublishedAudioEpoch();
        if (mapping.PlaneFrames()) {
            client.turn = {};
            if (attached && currentGeneration)
                mapping.AnnounceSynchronousTurn(syncBudgetTicks_ != 0);
            if (attached && currentGeneration && mapping.PlaneFrames() == frames) {
                observedClient = true;
                client.turn = mapping.BeginEngineTurn();
            } else if (attached) {
                mapping.SignalClient();
            }
            // Keep the recording timeline intact even while the host owns both planes.
            for (std::uint32_t slot = 0; slot < client.outputStride; ++slot) {
                const auto endpoint = client.outputEndpointIndices[slot];
                if (endpoint != static_cast<std::size_t>(-1))
                    sourceBlocks_[endpoint] = !syncBudgetTicks_ && client.turn.output >= 0
                        ? mapping.Plane(false, client.turn.output, slot) : client.clientOutput.data();
            }
            // The input mix remains observable by meters and recording even
            // when the application cannot take ownership of another block.
            for (std::uint32_t slot = 0; slot < client.inputStride; ++slot) {
                const auto endpoint = client.inputEndpointIndices[slot];
                auto* plane = !syncBudgetTicks_ && client.turn.input >= 0 ? mapping.Plane(true, client.turn.input, slot) : nullptr;
                if (endpoint != static_cast<std::size_t>(-1))
                    destinationBlocks_[endpoint] = plane ? plane : destinationSamples_.data() + endpoint * bufferFrames_;
                else if (plane)
                    std::fill_n(plane, frames, 0.0f);
            }
            continue;
        }
        if (attached && currentGeneration)
        {
            observedClient = true;
            mapping.ReadClientOutput(client.clientOutput.data(), frames);
        }
        else std::fill(client.clientOutput.begin(), client.clientOutput.end(), 0.0f);
        for (std::uint32_t slot = 0; slot < client.outputStride; ++slot) {
            const auto sourceIndex = client.outputEndpointIndices[slot];
            if (sourceIndex != static_cast<std::size_t>(-1)) {
                if (client.outputStride == 1) {
                    sourceBlocks_[sourceIndex] = client.clientOutput.data();
                    continue;
                }
                auto* plane = sourceSamples_.data() + sourceIndex * bufferFrames_;
                for (std::uint32_t frame = 0; frame < frames; ++frame)
                    plane[frame] = client.clientOutput[static_cast<std::size_t>(frame) *
                        client.outputStride + slot];
                sourceBlocks_[sourceIndex] = plane;
            }
        }
        for (std::uint32_t slot = 0; slot < client.inputStride; ++slot) {
            const auto destinationIndex = client.inputEndpointIndices[slot];
            if (destinationIndex == static_cast<std::size_t>(-1)) continue;
            auto* destination = destinationSamples_.data() + destinationIndex * bufferFrames_;
            destinationBlocks_[destinationIndex] = destination;
        }
    }

    LARGE_INTEGER readEnd{};
    if (sampleStages) QueryPerformanceCounter(&readEnd);
    if (sampleStages && observedClient && readEnd.QuadPart >= readStart.QuadPart)
        clientReadTiming_.Add(static_cast<std::uint64_t>(readEnd.QuadPart - readStart.QuadPart));

    for (auto& bridge : bridges_) {
        if (bridge.capture) {
            if(bridge.clearCaptureGroup)for(std::size_t channel=0;channel<bridge.logicalChannels;++channel)
                std::fill_n(sourceSamples_.data()+(bridge.endpointBase+channel)*bufferFrames_,frames,0.0f);
            bridge.io->ReadCaptureBlock(bridge.capturePlanes.data(), frames, bridge.capturePlanes.size());
            for (std::size_t channel = 0; channel < bridge.capturePlanes.size(); ++channel) {
                auto* source = sourceSamples_.data() + (bridge.endpointBase + channel) * bufferFrames_;
                if (bridge.mixIntoCaptureSource) {
                    for (std::uint32_t frame = 0; frame < frames; ++frame)
                        source[frame] += bridge.capturePlanes[channel][frame];
                }
                sourceBlocks_[bridge.endpointBase + channel] = source;
            }
        } else {
            for (std::size_t channel = 0; channel < bridge.renderPlanes.size(); ++channel)
                destinationBlocks_[bridge.endpointBase + channel] =
                    destinationSamples_.data() + (bridge.endpointBase + channel) * bufferFrames_;
        }
    }
    const unsigned signals = signalFlags_.load(std::memory_order_acquire);
    if ((signals & Generator) && testSignalEndpointIndex_ < endpointCount_) {
        auto* samples = sourceSamples_.data() + testSignalEndpointIndex_ * bufferFrames_;
        constexpr float amplitude = 0.0316227766f; // 1 kHz at -30 dBFS.
        for (std::uint32_t frame = 0; frame < frames; ++frame) {
            samples[frame] = testSignalSine_[testSignalPhaseIndex_] * amplitude;
            testSignalPhaseFraction_ += testSignalPhaseStep_;
            const auto advance = static_cast<std::size_t>(testSignalPhaseFraction_);
            testSignalPhaseIndex_ = (testSignalPhaseIndex_ + advance) % testSignalSine_.size();
            testSignalPhaseFraction_ -= static_cast<double>(advance);
        }
        sourceBlocks_[testSignalEndpointIndex_] = samples;
    }
    // Preserve the existing client-read and graph-only measurements. Bridge IO
    // does not get attributed to either stage; separate bridge timing is future work.
    LARGE_INTEGER routingStart = readEnd;
    if (sampleStages && !bridges_.empty()) QueryPerformanceCounter(&routingStart);

    SignalQuality* capture = nullptr;
    const auto* graph = graph_.get();
    if (signals & Probe) {
        auto expected = Phase::Ready;
        if (phase_.compare_exchange_strong(expected, Phase::Writing, std::memory_order_acquire)) {
            capture = quality_.get();
            if (capture->reference) {
                graph = probeGraph_.get();
                sourceBlocks_[endpointCount_] = capture->sent.data() + capture->cursor;
            }
        }
    }
    if (syncBudgetTicks_) ProcessSynchronous(*graph, readStart.QuadPart, physicalOutputsPrecleared);
    else graph->Process(sourceBlocks_.data(), destinationBlocks_.data(), frames, physicalOutputsPrecleared);
    if (capture) {
        const auto* measured = capture->physical ? sourceBlocks_[capture->destination]
                                                : destinationBlocks_[capture->destination];
        const bool done = capture->Capture(sourceBlocks_[capture->source], measured, frames);
        if (done && qualityClient_) {
            capture->missed = qualityClient_->ClientOutputUnderruns() - missedBase_;
            capture->overruns = qualityClient_->ClientOutputOverruns() - overrunBase_;
        }
        if (done) signalFlags_.fetch_and(~Probe, std::memory_order_release);
        auto writing = Phase::Writing;
        if (!phase_.compare_exchange_strong(writing, done ? Phase::Done : Phase::Ready,
                                             std::memory_order_release))
            phase_.store(Phase::Idle, std::memory_order_release); // cancelled in this block
    }
    if (sampleStages) {
        LARGE_INTEGER routingEnd{};
        QueryPerformanceCounter(&routingEnd);
        if ((observedClient || !bridges_.empty()) && routingEnd.QuadPart >= routingStart.QuadPart)
            routingTiming_.Add(static_cast<std::uint64_t>(routingEnd.QuadPart - routingStart.QuadPart));
    }
    // The legacy ring copies private inputs, so it can wake clients early.
    for (auto& client : clients_) {
        auto& mapping = *client.client.mapping;
        if (mapping.PlaneFrames() || !mapping.EngineAttached()) continue;
        const bool currentGeneration = mapping.AudioEpoch() &&
            mapping.AudioEpoch() == mapping.PublishedAudioEpoch();
        // The layout is immutable. Unmapped slots stay zero from construction.
        const float* input = client.clientInput.data();
        for (std::uint32_t slot = 0; slot < client.inputStride; ++slot) {
            const auto sourceIndex = client.inputEndpointIndices[slot];
            if (sourceIndex == static_cast<std::size_t>(-1)) continue;
            const auto* source = destinationSamples_.data() + sourceIndex * bufferFrames_;
            if (client.inputStride == 1) {
                input = source;
                break;
            }
            for (std::uint32_t frame = 0; frame < frames; ++frame) {
                client.clientInput[static_cast<std::size_t>(frame) *
                    client.inputStride + slot] =
                    source[frame];
            }
        }
        if (currentGeneration) mapping.WriteEngineInput(input, frames);
        mapping.SignalClient();
    }

    for (auto& bridge : bridges_)
        if (!bridge.capture)
            bridge.io->WriteRenderBlock(bridge.renderPlanes.data(), frames, bridge.renderPlanes.size());

    const auto correlationGeneration = correlationGeneration_.load(std::memory_order_acquire);
    if ((correlationGeneration & 1u) != 0) {
        correlationSamples_ = 0;
        correlationSumLeft_ = correlationSumRight_ = 0.0;
        correlationSumLeftSquared_ = correlationSumRightSquared_ = correlationSumProduct_ = 0.0;
    } else if (correlationGeneration != callbackCorrelationGeneration_) {
        callbackCorrelationGeneration_ = correlationGeneration;
        correlationSamples_ = 0;
        correlationSumLeft_ = correlationSumRight_ = 0.0;
        correlationSumLeftSquared_ = correlationSumRightSquared_ = correlationSumProduct_ = 0.0;
    }
    const auto leftIndex = correlationLeftIndex_.load(std::memory_order_relaxed);
    const auto rightIndex = correlationRightIndex_.load(std::memory_order_relaxed);
    const auto confirmedCorrelationGeneration = correlationGeneration_.load(std::memory_order_acquire);
    if (confirmedCorrelationGeneration != correlationGeneration) {
        correlationSamples_ = 0;
        correlationSumLeft_ = correlationSumRight_ = 0.0;
        correlationSumLeftSquared_ = correlationSumRightSquared_ = correlationSumProduct_ = 0.0;
    }
    if (confirmedCorrelationGeneration == correlationGeneration &&
        correlationGeneration != 0 && (correlationGeneration & 1u) == 0 &&
        leftIndex != static_cast<std::size_t>(-1) && rightIndex != static_cast<std::size_t>(-1) &&
        leftIndex < endpointCount_ && rightIndex < endpointCount_) {
        const float* leftSamples = sourceBlocks_[leftIndex]
            ? sourceBlocks_[leftIndex] : destinationBlocks_[leftIndex];
        const float* rightSamples = sourceBlocks_[rightIndex]
            ? sourceBlocks_[rightIndex] : destinationBlocks_[rightIndex];
        if (leftSamples && rightSamples) {
            for (std::uint32_t frame = 0; frame < frames; ++frame) {
                const double left = std::isfinite(leftSamples[frame]) ? leftSamples[frame] : 0.0;
                const double right = std::isfinite(rightSamples[frame]) ? rightSamples[frame] : 0.0;
                correlationSumLeft_ += left;
                correlationSumRight_ += right;
                correlationSumLeftSquared_ += left * left;
                correlationSumRightSquared_ += right * right;
                correlationSumProduct_ += left * right;
            }
            correlationSamples_ += frames;
            const auto windowSamples = (std::max)(std::uint64_t{1},
                static_cast<std::uint64_t>(sampleRate_) / 10);
            if (correlationSamples_ >= windowSamples) {
                const double count = static_cast<double>(correlationSamples_);
                const double covariance = correlationSumProduct_ -
                    correlationSumLeft_ * correlationSumRight_ / count;
                const double leftEnergy = correlationSumLeftSquared_ -
                    correlationSumLeft_ * correlationSumLeft_ / count;
                const double rightEnergy = correlationSumRightSquared_ -
                    correlationSumRight_ * correlationSumRight_ / count;
                constexpr double minimumRms = 0.00003162277660168379; // -90 dBFS
                const bool hasSignal = leftEnergy > 0.0 && rightEnergy > 0.0 &&
                    std::sqrt(leftEnergy / count) >= minimumRms &&
                    std::sqrt(rightEnergy / count) >= minimumRms;
                const double denominator = hasSignal ? std::sqrt(leftEnergy * rightEnergy) : 1.0;
                const double coefficient = hasSignal ? covariance / denominator : 0.0;
                correlationValue_.store(static_cast<float>(std::clamp(coefficient, -1.0, 1.0)),
                    std::memory_order_relaxed);
                correlationHasSignal_.store(hasSignal, std::memory_order_relaxed);
                correlationPublishedGeneration_.store(correlationGeneration, std::memory_order_release);
                correlationSamples_ = 0;
                correlationSumLeft_ = correlationSumRight_ = 0.0;
                correlationSumLeftSquared_ = correlationSumRightSquared_ = correlationSumProduct_ = 0.0;
            }
        } else {
            correlationSamples_ = 0;
            correlationSumLeft_ = correlationSumRight_ = 0.0;
            correlationSumLeftSquared_ = correlationSumRightSquared_ = correlationSumProduct_ = 0.0;
            correlationHasSignal_.store(false, std::memory_order_relaxed);
            correlationPublishedGeneration_.store(correlationGeneration, std::memory_order_release);
        }
    }

    for (const auto& binding : meterBindings_) {
        const auto index = binding.endpointIndex;
        const float* samples = sourceBlocks_[index]
            ? sourceBlocks_[index] : destinationBlocks_[index];
        auto* recordingRing = recordingRing_.load(std::memory_order_acquire);
        if (samples && recordingRing && index == recordingLeftIndex_.load(std::memory_order_relaxed)) {
            const auto rightIndex = recordingRightIndex_.load(std::memory_order_relaxed);
            if (rightIndex < endpointCount_) {
                const float* rightSamples = sourceBlocks_[rightIndex]
                    ? sourceBlocks_[rightIndex] : destinationBlocks_[rightIndex];
                if (rightSamples) { const float* channels[] = {samples, rightSamples}; recordingRing->WritePlanar(channels, frames); }
            }
        }
        auto& filter = meterFilterStates_[index];
        if (!samples) {
            peakLinear_[index].store(0.0f, std::memory_order_release);
            filter = {};
            shortTermLufs_[index].store(-120.0f, std::memory_order_relaxed);
            shortTermLufsReady_[index].store(false, std::memory_order_release);
            continue;
        }
        float peak = 0.0f;
        for (std::uint32_t frame = 0; frame < frames; ++frame) {
            const float rawSample = samples[frame];
            const double sample = std::isfinite(rawSample) ? rawSample : 0.0;
            peak = (std::max)(peak, static_cast<float>(std::abs(sample)));
            const double shelfSample = processBiquad(sample, lufsShelf_,
                filter.shelfZ1, filter.shelfZ2);
            const double weightedSample = processBiquad(shelfSample, lufsHighPass_,
                filter.highPassZ1, filter.highPassZ2);
            filter.bucketEnergy += weightedSample * weightedSample;
            if (++filter.bucketSamples >= lufsBucketFrames_) {
                const double bucketMeanEnergy = filter.bucketEnergy /
                    static_cast<double>(filter.bucketSamples);
                filter.windowEnergy -= filter.energyBuckets[filter.bucketWriteIndex];
                filter.energyBuckets[filter.bucketWriteIndex] = bucketMeanEnergy;
                filter.windowEnergy += bucketMeanEnergy;
                filter.bucketWriteIndex = (filter.bucketWriteIndex + 1) %
                    static_cast<std::uint32_t>(filter.energyBuckets.size());
                filter.bucketCount = (std::min)(filter.bucketCount + 1,
                    static_cast<std::uint32_t>(filter.energyBuckets.size()));
                filter.bucketEnergy = 0.0;
                filter.bucketSamples = 0;
                if (filter.bucketCount == filter.energyBuckets.size()) {
                    const double meanEnergy = filter.windowEnergy /
                        static_cast<double>(filter.bucketCount);
                    const float lufs = meanEnergy > 0.0
                        ? static_cast<float>(-0.691 + 10.0 * std::log10(meanEnergy))
                        : -120.0f;
                    shortTermLufs_[index].store((std::max)(-120.0f, lufs),
                        std::memory_order_relaxed);
                    shortTermLufsReady_[index].store(true, std::memory_order_release);
                }
            }
        }
        constexpr double denormalFloor = 1.0e-30;
        if (std::abs(filter.shelfZ1) < denormalFloor) filter.shelfZ1 = 0.0;
        if (std::abs(filter.shelfZ2) < denormalFloor) filter.shelfZ2 = 0.0;
        if (std::abs(filter.highPassZ1) < denormalFloor) filter.highPassZ1 = 0.0;
        if (std::abs(filter.highPassZ2) < denormalFloor) filter.highPassZ2 = 0.0;
        peak = (std::min)(peak, 1.0f);
        peakLinear_[index].store(peak, std::memory_order_release);
    }

    // Only hand writable ASIO planes to the host after the final meter read.
    for (auto& client : clients_) {
        if (client.turn.input < 0) continue;
        auto& mapping = *client.client.mapping;
        if (mapping.EngineAttached() && mapping.AudioEpoch() == mapping.PublishedAudioEpoch())
            mapping.PublishInputs(client.turn);
    }
}

void AudioRoutingRuntime::SetStageMeasurementsEnabled(bool enabled) noexcept {
    stageMeasurementsEnabled_.store(enabled, std::memory_order_release);
    for (auto& client : clients_)
        if (client.client.mapping) client.client.mapping->SetStageMeasurementsEnabled(enabled);
    if (!enabled) ConsumeStageCounters();
}

AudioRoutingRuntime::StageCounters AudioRoutingRuntime::ConsumeStageCounters() noexcept {
    return {clientReadTiming_.Consume(), routingTiming_.Consume()};
}

bool AudioRoutingRuntime::MatchesClientGenerations(
    const std::vector<VasioClientSnapshot>& clients) const noexcept {
    std::size_t eligibleCount = 0;
    for (const auto& client : clients) {
        if (client.info.driverId != 1 || !client.mapping) continue;
        ++eligibleCount;
        const auto existing = std::find_if(clients_.begin(), clients_.end(),
            [&client](const ClientBuffers& current) {
                return current.client.info.driverId == client.info.driverId &&
                    current.client.info.processId == client.info.processId;
            });
        if (existing == clients_.end() ||
            existing->client.mapping.get() != client.mapping.get() ||
            existing->client.mapping->AudioEpoch() != client.mapping->AudioEpoch())
            return false;
    }
    return eligibleCount == clients_.size();
}

void AudioRoutingRuntime::PhysicalCallback(const float* const* inputs, float* const* outputs,
    std::uint32_t frames, void* context) noexcept {
    // PhysicalAsioHost cleared every selected physical output before dispatch.
    if (context) static_cast<AudioRoutingRuntime*>(context)->Process(inputs, outputs, frames, true);
}
