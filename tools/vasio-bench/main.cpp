// vasio-bench: one-shot performance benchmark of the TimoxVasio virtual ASIO driver.
//
// The tool opens the driver as an ordinary ASIO host, asks the engine (through
// its local control API) for a temporary unity-gain route from its own output
// channel to its own input channel, writes a numbered sample stream and reads it
// back. From that single run it measures:
//   - the real round-trip latency through the virtual route, to the frame;
//   - the latency declared by the driver (getLatencies) and the compensation error;
//   - callback cadence, jitter, late or stalled callbacks and clock drift;
//   - sample integrity (missing, duplicated or corrupted samples, latency slips);
//   - time spent in the host callback, with an optional synthetic CPU load;
//   - the engine's own counters (stage timings, buffer health, client CPU).
// The previous routes and application profiles are restored afterwards.

#include <winsock2.h>

#include "engine_client.h"

#include <windows.h>
#include <objbase.h>

#include "asiolist.h"
#include "iasiodrv.h"
#include "bench_stats.h"
#include "driver_registry.h"
#include "engine_plan.h"

#include <algorithm>
#include <atomic>
#include <cmath>
#include <cstdint>
#include <cstdio>
#include <cstdlib>
#include <ctime>
#include <fstream>
#include <memory>
#include <string>
#include <vector>

namespace {
using Json = nlohmann::json;

constexpr const char* kToolVersion = "1.0.0";
constexpr std::size_t kMaxRecords = 8u * 1024u * 1024u;

enum ExitCode : int {
    ExitPass = 0,
    ExitFail = 1,
    ExitUsage = 2,
    ExitClock = 3,
    ExitHost = 4,
    ExitOutput = 5,
    ExitInconclusive = 6,
    ExitEngine = 7,
};

struct Options {
    std::string driver = "TimoxVasio";
    std::string output;
    std::uint32_t seconds = 20;
    std::uint32_t warmupSeconds = 2;
    std::uint32_t channel = 1;
    std::uint32_t loadPercent = 0;
    int apiPort = 52525;
    bool noRoute = false;
    bool offline = false;
    bool quiet = false;
    bool list = false;
};

std::uint64_t tick() noexcept {
    LARGE_INTEGER value{};
    QueryPerformanceCounter(&value);
    return static_cast<std::uint64_t>(value.QuadPart);
}

std::string boundedString(const char* data, std::size_t capacity) {
    return std::string(data, std::find(data, data + capacity, '\0'));
}

void usage() {
    std::puts(
        "vasio-bench - mesure de latence et de performances du pilote TimoxVasio\n"
        "\n"
        "Usage : vasio-bench [options]\n"
        "        vasio-bench --list\n"
        "\n"
        "Options :\n"
        "  --driver NOM      Pilote ASIO à mesurer (défaut : TimoxVasio)\n"
        "  --seconds N       Durée de mesure, 1 à 3600 s (défaut : 20)\n"
        "  --warmup N        Préchauffage exclu des statistiques, 0 à 60 s (défaut : 2)\n"
        "  --channel N       Canal ASIO utilisé pour la boucle, 1 à 256 (défaut : 1)\n"
        "  --load P          Charge CPU simulée dans le callback, 0 à 95 % de la période (défaut : 0)\n"
        "  --output FICHIER  Rapport JSON (défaut : vasio-bench-AAAAMMJJ-HHMMSS.json)\n"
        "  --api-port PORT   Port de l'API du moteur (défaut : 52525)\n"
        "  --no-route        Ne modifie pas la configuration du moteur : la route de boucle\n"
        "                    sortie N -> entrée N de vasio-bench.exe doit déjà exister\n"
        "  --offline         N'interroge pas du tout le moteur (implique --no-route)\n"
        "  --quiet           Pas d'affichage de progression\n"
        "  --list            Liste les pilotes ASIO enregistrés\n"
        "\n"
        "Codes de sortie : 0 réussite (ou avertissements), 1 échec, 2 usage, 3 horloge,\n"
        "4 hôte ASIO/COM, 5 écriture du rapport, 6 non concluant, 7 moteur injoignable ou refus.");
}

bool parseUnsigned(const char* text, std::uint32_t minimum, std::uint32_t maximum,
    std::uint32_t& value) {
    char* end = nullptr;
    const auto parsed = std::strtoul(text, &end, 10);
    if (!end || *end || end == text || parsed < minimum || parsed > maximum) return false;
    value = static_cast<std::uint32_t>(parsed);
    return true;
}

bool parse(int argc, char** argv, Options& options, std::string& error) {
    for (int index = 1; index < argc; ++index) {
        const std::string option = argv[index];
        if (option == "--help" || option == "-h" || option == "/?") { error = "help"; return false; }
        if (option == "--no-route") { options.noRoute = true; continue; }
        if (option == "--offline") { options.offline = options.noRoute = true; continue; }
        if (option == "--quiet") { options.quiet = true; continue; }
        if (option == "--list") { options.list = true; continue; }
        if (index + 1 >= argc) { error = "valeur manquante pour " + option; return false; }
        const char* value = argv[++index];
        std::uint32_t number = 0;
        if (option == "--driver") options.driver = value;
        else if (option == "--output") options.output = value;
        else if (option == "--seconds") {
            if (!parseUnsigned(value, 1, 3600, options.seconds)) { error = "--seconds attend 1 à 3600"; return false; }
        } else if (option == "--warmup") {
            if (!parseUnsigned(value, 0, 60, options.warmupSeconds)) { error = "--warmup attend 0 à 60"; return false; }
        } else if (option == "--channel") {
            if (!parseUnsigned(value, 1, 256, options.channel)) { error = "--channel attend 1 à 256"; return false; }
        } else if (option == "--load") {
            if (!parseUnsigned(value, 0, 95, options.loadPercent)) { error = "--load attend 0 à 95"; return false; }
        } else if (option == "--api-port") {
            if (!parseUnsigned(value, 1, 65535, number)) { error = "--api-port attend 1 à 65535"; return false; }
            options.apiPort = static_cast<int>(number);
        } else { error = "option inconnue : " + option; return false; }
    }
    if (options.driver.empty()) { error = "--driver ne peut pas être vide"; return false; }
    return true;
}

std::string localTimestamp(const char* format) {
    const auto now = std::time(nullptr);
    std::tm local{};
    localtime_s(&local, &now);
    char buffer[64]{};
    std::strftime(buffer, sizeof(buffer), format, &local);
    return buffer;
}

std::string executableName() {
    wchar_t path[MAX_PATH]{};
    const auto length = GetModuleFileNameW(nullptr, path, MAX_PATH);
    if (!length || length >= MAX_PATH) return "vasio-bench.exe";
    std::wstring full(path, length);
    const auto slash = full.find_last_of(L"\\/");
    return utf8FromWide(slash == std::wstring::npos ? full : full.substr(slash + 1));
}

// ---------------------------------------------------------------------------
// Audio callback context. Only the ASIO callback thread writes the tracker,
// the counter and the records; the main thread reads atomics for progress and
// reads the records once the driver has stopped.

struct BenchContext {
    std::vector<BenchCallback> records;
    std::atomic<std::size_t> recordCount{0};
    std::atomic<std::uint64_t> recordOverflow{0};
    std::atomic<std::uint64_t> callbacks{0};
    std::atomic<std::int32_t> lastLatency{-1};
    std::atomic<std::uint64_t> integrityErrors{0};
    std::atomic<std::uint64_t> resetRequests{0};
    std::atomic<std::uint64_t> otherNotifications{0};
    std::atomic<bool> synchronized{false};
    std::atomic<bool> timeInfoUsed{false};
    LoopbackLatencyTracker tracker;
    std::uint32_t writeCounter = 0;
    long frames = 0;
    float* input[2]{};
    float* output[2]{};
    std::uint64_t loadTicks = 0;
};

std::atomic<BenchContext*> activeContext{nullptr};
std::atomic<bool> stopRequested{false};
HANDLE finishedEvent = nullptr;

void processBlock(long index, ASIOTime* time) noexcept {
    auto* context = activeContext.load(std::memory_order_acquire);
    if (!context || index < 0 || index > 1) return;
    BenchCallback record{};
    record.entryQpc = tick();
    if (time && (time->timeInfo.flags & kSamplePositionValid)) {
        record.samplePosition =
            (static_cast<std::uint64_t>(static_cast<std::uint32_t>(time->timeInfo.samplePosition.hi)) << 32) |
            static_cast<std::uint32_t>(time->timeInfo.samplePosition.lo);
        record.positionValid = true;
    }
    const auto block = context->tracker.process(context->input[index], context->frames,
        context->writeCounter);
    context->writeCounter = writeLoopbackBlock(context->output[index], context->frames,
        context->writeCounter);
    record.latencyFrames = block.latencyValid ? block.latencyFrames : -1;
    record.corrupted = block.corrupted;
    record.missing = block.missing;
    record.duplicated = block.duplicated;
    if (block.latencyValid) context->lastLatency.store(block.latencyFrames, std::memory_order_relaxed);
    if (block.corrupted || block.missing || block.duplicated)
        context->integrityErrors.fetch_add(block.corrupted + block.missing + block.duplicated,
            std::memory_order_relaxed);
    if (context->tracker.synchronized()) context->synchronized.store(true, std::memory_order_relaxed);
    if (context->loadTicks) {
        while (tick() - record.entryQpc < context->loadTicks) YieldProcessor();
    }
    record.exitQpc = tick();
    const auto slot = context->recordCount.load(std::memory_order_relaxed);
    if (slot < context->records.size()) {
        context->records[slot] = record;
        context->recordCount.store(slot + 1, std::memory_order_release);
    } else {
        context->recordOverflow.fetch_add(1, std::memory_order_relaxed);
    }
    context->callbacks.fetch_add(1, std::memory_order_relaxed);
}

void onBufferSwitch(long index, ASIOBool) noexcept { processBlock(index, nullptr); }

ASIOTime* onBufferSwitchTimeInfo(ASIOTime* time, long index, ASIOBool) noexcept {
    if (auto* context = activeContext.load(std::memory_order_acquire))
        context->timeInfoUsed.store(true, std::memory_order_relaxed);
    processBlock(index, time);
    return time;
}

void onSampleRateChanged(ASIOSampleRate) noexcept {
    if (auto* context = activeContext.load(std::memory_order_acquire))
        context->resetRequests.fetch_add(1, std::memory_order_relaxed);
}

long onAsioMessage(long selector, long value, void*, double*) noexcept {
    auto* context = activeContext.load(std::memory_order_acquire);
    switch (selector) {
    case kAsioSelectorSupported:
        return value == kAsioResetRequest || value == kAsioBufferSizeChange ||
            value == kAsioResyncRequest || value == kAsioLatenciesChanged ||
            value == kAsioSupportsTimeInfo || value == kAsioEngineVersion ? 1 : 0;
    case kAsioEngineVersion:
        return 2;
    case kAsioSupportsTimeInfo:
        return 1;
    case kAsioResetRequest:
    case kAsioBufferSizeChange:
        if (context) context->resetRequests.fetch_add(1, std::memory_order_relaxed);
        return 1;
    case kAsioResyncRequest:
    case kAsioLatenciesChanged:
        if (context) context->otherNotifications.fetch_add(1, std::memory_order_relaxed);
        return 1;
    default:
        return 0;
    }
}

BOOL WINAPI onConsoleControl(DWORD type) {
    if (type == CTRL_C_EVENT || type == CTRL_BREAK_EVENT || type == CTRL_CLOSE_EVENT) {
        stopRequested.store(true);
        // Windows ends the process when a close handler returns: give the main
        // thread time to stop the driver and restore the engine configuration.
        if (type == CTRL_CLOSE_EVENT && finishedEvent) WaitForSingleObject(finishedEvent, 4500);
        return TRUE;
    }
    return FALSE;
}

void pumpMessages() {
    MSG message{};
    while (PeekMessageW(&message, nullptr, 0, 0, PM_REMOVE)) {
        TranslateMessage(&message);
        DispatchMessageW(&message);
    }
}

// ---------------------------------------------------------------------------

struct AsioRun {
    bool opened = false;
    bool started = false;
    std::string error;
    Json driver = Json::object();
    double sampleRate = 0;
    long bufferFrames = 0;
    long reportedInputLatency = -1;
    long reportedOutputLatency = -1;
    std::uint64_t startQpc = 0;
    std::uint64_t measureStartQpc = 0;
    std::uint64_t endQpc = 0;
    bool interrupted = false;
    std::uint64_t resetRequests = 0;
    std::uint64_t otherNotifications = 0;
    std::uint64_t recordOverflow = 0;
    std::uint64_t totalCallbacks = 0;
    bool synchronized = false;
    bool timeInfoUsed = false;
    bool stopped = true, disposed = true, closed = true;
    std::vector<BenchCallback> measured;
    Json engineDuring;
};

int findDriver(AsioDriverList& drivers, const std::string& name, int& matches) {
    int selected = -1;
    matches = 0;
    for (int index = 0; index < drivers.asioGetNumDev(); ++index) {
        char driverName[MAXDRVNAMELEN]{};
        if (drivers.asioGetDriverName(index, driverName, sizeof(driverName)) == 0 &&
            name == boundedString(driverName, sizeof(driverName))) {
            selected = index;
            ++matches;
        }
    }
    return selected;
}

void printProgress(const Options& options, const AsioRun& run, const BenchContext& context,
    std::uint64_t now, std::uint64_t frequency) {
    if (options.quiet) return;
    const double elapsed = static_cast<double>(now - run.startQpc) / static_cast<double>(frequency);
    const auto latency = context.lastLatency.load(std::memory_order_relaxed);
    const char* phase = now < run.measureStartQpc ? "préchauffage" : "mesure";
    char latencyText[64] = "n/a";
    if (latency >= 0 && run.sampleRate > 0)
        std::snprintf(latencyText, sizeof(latencyText), "%d trames (%.2f ms)", latency,
            latency * 1000.0 / run.sampleRate);
    std::printf("\r  [%-12s] %6.1f / %u s  callbacks %-9llu latence %-22s erreurs %llu   ",
        phase, elapsed, options.warmupSeconds + options.seconds,
        static_cast<unsigned long long>(context.callbacks.load(std::memory_order_relaxed)),
        latencyText,
        static_cast<unsigned long long>(context.integrityErrors.load(std::memory_order_relaxed)));
    std::fflush(stdout);
}

AsioRun runAsio(AsioDriverList& drivers, HWND hostWindow, const Options& options,
    std::uint64_t frequency, const EngineClient* engine, std::uint32_t processId) {
    AsioRun run{};
    int matches = 0;
    const int selected = findDriver(drivers, options.driver, matches);
    if (matches != 1) {
        run.error = matches ? "nom de pilote ambigu : " + options.driver
            : "pilote non enregistré : " + options.driver + " (voir --list)";
        return run;
    }
    CLSID clsid{};
    if (drivers.asioGetDriverCLSID(selected, &clsid) == 0) {
        const auto path = registeredAsioDllPath(clsid);
        if (!path.empty()) run.driver["registeredPath"] = utf8FromWide(path);
    }
    IASIO* driver = nullptr;
    if (drivers.asioOpenDriver(selected, reinterpret_cast<void**>(&driver)) != 0 || !driver) {
        run.error = "ouverture du pilote impossible";
        return run;
    }
    run.opened = true;
    if (driver->init(hostWindow) != ASIOTrue) {
        char message[128]{};
        driver->getErrorMessage(message);
        run.error = "init du pilote refusé : " + boundedString(message, sizeof(message));
        drivers.asioCloseDriver(selected);
        return run;
    }
    char name[128]{};
    driver->getDriverName(name);
    run.driver["reportedName"] = boundedString(name, sizeof(name));
    run.driver["version"] = driver->getDriverVersion();

    long inputs = 0, outputs = 0, minimum = 0, maximum = 0, preferred = 0, granularity = 0;
    ASIOSampleRate rate = 0;
    const auto channelIndex = static_cast<long>(options.channel - 1);
    bool shape = driver->getChannels(&inputs, &outputs) == ASE_OK &&
        driver->getBufferSize(&minimum, &maximum, &preferred, &granularity) == ASE_OK &&
        driver->getSampleRate(&rate) == ASE_OK && preferred > 0 && rate > 0;
    run.driver["inputChannels"] = inputs;
    run.driver["outputChannels"] = outputs;
    run.driver["buffer"] = {{"minimum", minimum}, {"maximum", maximum},
        {"preferred", preferred}, {"granularity", granularity}};
    run.driver["sampleRate"] = rate;
    if (shape && (inputs <= channelIndex || outputs <= channelIndex)) {
        run.error = "le pilote expose " + std::to_string(inputs) + " entrées et " +
            std::to_string(outputs) + " sorties : canal " + std::to_string(options.channel) +
            " indisponible";
        shape = false;
    }
    ASIOBufferInfo buffers[2]{};
    buffers[0].isInput = ASIOTrue;
    buffers[0].channelNum = channelIndex;
    buffers[1].isInput = ASIOFalse;
    buffers[1].channelNum = channelIndex;
    for (int i = 0; shape && i < 2; ++i) {
        ASIOChannelInfo info{};
        info.isInput = buffers[i].isInput;
        info.channel = channelIndex;
        shape = driver->getChannelInfo(&info) == ASE_OK;
        if (shape && info.type != ASIOSTFloat32LSB) {
            run.error = "le canal doit être au format Float32LSB (type ASIO " +
                std::to_string(static_cast<long>(info.type)) + ")";
            shape = false;
        }
    }
    if (!shape) {
        if (run.error.empty()) run.error = "interrogation du format du pilote impossible";
        drivers.asioCloseDriver(selected);
        return run;
    }
    run.sampleRate = rate;
    run.bufferFrames = preferred;

    auto context = std::make_unique<BenchContext>();
    const double callbacksPerSecond = rate / static_cast<double>(preferred);
    const auto expected = static_cast<std::size_t>(callbacksPerSecond *
        (options.seconds + options.warmupSeconds + 5) * 1.25) + 1024;
    context->records.resize((std::min)(expected, kMaxRecords));
    context->frames = preferred;
    context->loadTicks = static_cast<std::uint64_t>(static_cast<double>(frequency) *
        preferred / rate * options.loadPercent / 100.0);

    ASIOCallbacks callbacks{};
    callbacks.bufferSwitch = onBufferSwitch;
    callbacks.bufferSwitchTimeInfo = onBufferSwitchTimeInfo;
    callbacks.sampleRateDidChange = onSampleRateChanged;
    callbacks.asioMessage = onAsioMessage;
    activeContext.store(context.get(), std::memory_order_release);
    if (driver->createBuffers(buffers, 2, preferred, &callbacks) != ASE_OK) {
        activeContext.store(nullptr, std::memory_order_release);
        run.error = "createBuffers refusé";
        drivers.asioCloseDriver(selected);
        return run;
    }
    context->input[0] = static_cast<float*>(buffers[0].buffers[0]);
    context->input[1] = static_cast<float*>(buffers[0].buffers[1]);
    context->output[0] = static_cast<float*>(buffers[1].buffers[0]);
    context->output[1] = static_cast<float*>(buffers[1].buffers[1]);
    for (int i = 0; i < 2; ++i)
        if (context->output[i]) std::fill(context->output[i], context->output[i] + preferred, 0.0f);

    // getLatencies is meaningful once buffers exist (ASIO SDK, section 3.2).
    long inputLatency = 0, outputLatency = 0;
    if (driver->getLatencies(&inputLatency, &outputLatency) == ASE_OK) {
        run.reportedInputLatency = inputLatency;
        run.reportedOutputLatency = outputLatency;
    }

    run.started = driver->start() == ASE_OK;
    if (!run.started) run.error = "start() refusé par le pilote";
    run.startQpc = tick();
    run.measureStartQpc = run.startQpc + static_cast<std::uint64_t>(options.warmupSeconds) * frequency;
    const auto deadline = run.measureStartQpc + static_cast<std::uint64_t>(options.seconds) * frequency;
    // The engine publishes 5 s performance windows; read them shortly before the end.
    const auto engineReadQpc = deadline > 2 * frequency ? deadline - frequency : deadline;
    bool engineRead = engine == nullptr;
    std::uint64_t nextProgress = run.startQpc;
    while (run.started) {
        MsgWaitForMultipleObjectsEx(0, nullptr, 20, QS_ALLINPUT, MWMO_INPUTAVAILABLE);
        pumpMessages();
        const auto now = tick();
        if (now >= nextProgress) {
            printProgress(options, run, *context, now, frequency);
            nextProgress = now + frequency / 4;
        }
        if (!engineRead && now >= engineReadQpc && now >= run.measureStartQpc) {
            Json state;
            std::string error;
            if (engine->get("/api/v1/state", state, error)) {
                run.engineDuring = {{"bufferHealth", state.value("bufferHealth", Json())},
                    {"performanceClient", findPerformanceClient(state, processId)},
                    {"performancePhysical", state.value("performanceMeasurements", Json::object())
                        .value("window", Json::object()).value("physical", Json())},
                    {"client", findVirtualClient(state, processId)}};
            } else {
                run.engineDuring = {{"error", error}};
            }
            engineRead = true;
        }
        if (now >= deadline) break;
        if (stopRequested.load()) { run.interrupted = true; break; }
        if (context->resetRequests.load(std::memory_order_relaxed)) break;
    }
    run.endQpc = tick();
    if (!options.quiet) std::puts("");
    if (run.started) run.stopped = driver->stop() == ASE_OK;
    activeContext.store(nullptr, std::memory_order_release);
    run.disposed = driver->disposeBuffers() == ASE_OK;
    run.closed = drivers.asioCloseDriver(selected) == 0;

    run.resetRequests = context->resetRequests.load();
    run.otherNotifications = context->otherNotifications.load();
    run.recordOverflow = context->recordOverflow.load();
    run.totalCallbacks = context->callbacks.load();
    run.synchronized = context->synchronized.load();
    run.timeInfoUsed = context->timeInfoUsed.load();
    const auto count = context->recordCount.load(std::memory_order_acquire);
    for (std::size_t index = 0; index < count; ++index)
        if (context->records[index].entryQpc >= run.measureStartQpc)
            run.measured.push_back(context->records[index]);
    return run;
}

// ---------------------------------------------------------------------------

Json distributionJson(const Distribution& value, double scale = 1.0) {
    return {{"count", value.count}, {"min", value.min * scale}, {"mean", value.mean * scale},
        {"stddev", value.stddev * scale}, {"p50", value.p50 * scale}, {"p95", value.p95 * scale},
        {"p99", value.p99 * scale}, {"p999", value.p999 * scale}, {"max", value.max * scale}};
}

double nsField(const Json& object, const char* stage, const char* field) {
    if (!object.is_object() || !object.contains(stage) || !object[stage].is_object()) return -1;
    return object[stage].value(field, -1.0);
}

void printStage(const char* label, const Json& object, const char* stage) {
    const double mean = nsField(object, stage, "meanNs");
    const double worst = nsField(object, stage, "worstNs");
    if (mean < 0) { std::printf("    %-28s n/a\n", label); return; }
    std::printf("    %-28s moyenne %8.1f us   pire %8.1f us\n", label, mean / 1000.0, worst / 1000.0);
}

void printSummary(const Json& report, const AsioRun& run, const BenchAnalysis& analysis) {
    const double rate = run.sampleRate;
    const auto ms = [rate](double frames) { return rate > 0 ? frames * 1000.0 / rate : 0.0; };
    std::puts("");
    std::puts("=================== Résultats vasio-bench ===================");
    std::printf("  Pilote            : %s (%s)\n", report["driver"].value("reportedName", std::string("?")).c_str(),
        report["driver"].value("registeredPath", std::string("chemin inconnu")).c_str());
    std::printf("  Format            : %.0f Hz, buffer %ld trames (%.3f ms)\n", rate, run.bufferFrames,
        ms(static_cast<double>(run.bufferFrames)));
    std::printf("  Mesure            : %.1f s, %zu callbacks\n", analysis.durationSeconds, analysis.callbacks);
    std::puts("");
    std::puts("  Latence");
    if (run.reportedInputLatency >= 0)
        std::printf("    Déclarée (getLatencies)    entrée %ld + sortie %ld = %ld trames (%.3f ms)\n",
            run.reportedInputLatency, run.reportedOutputLatency,
            run.reportedInputLatency + run.reportedOutputLatency,
            ms(static_cast<double>(run.reportedInputLatency + run.reportedOutputLatency)));
    if (analysis.latencyMeasured) {
        const auto& latency = analysis.latencyFrames;
        std::printf("    Aller-retour mesuré        min %.0f / médiane %.0f / max %.0f trames\n",
            latency.min, latency.p50, latency.max);
        std::printf("                               %.3f ms (médiane), soit %.2f buffers\n",
            ms(latency.p50), latency.p50 / static_cast<double>(run.bufferFrames));
        if (run.reportedInputLatency >= 0) {
            const double error = latency.p50 -
                static_cast<double>(run.reportedInputLatency + run.reportedOutputLatency);
            std::printf("    Erreur de compensation     %+.0f trames (%+.3f ms) mesuré - déclaré\n",
                error, ms(error));
        }
        std::printf("    Stabilité                  %llu changement(s) de latence, %zu valeur(s) distincte(s)\n",
            static_cast<unsigned long long>(analysis.latencyChanges), analysis.latencyHistogram.size());
    } else {
        std::puts("    Aller-retour mesuré        non mesuré (signal de boucle non reçu)");
    }
    std::puts("");
    std::puts("  Cadence des callbacks");
    std::printf("    Période                    attendue %.3f ms, moyenne %.3f ms (min %.3f / max %.3f)\n",
        analysis.expectedPeriodMs, analysis.intervalMs.mean, analysis.intervalMs.min, analysis.intervalMs.max);
    std::printf("    Jitter |écart|             p50 %.3f / p99 %.3f / p99.9 %.3f / max %.3f ms (écart-type %.3f)\n",
        analysis.jitterMs.p50, analysis.jitterMs.p99, analysis.jitterMs.p999, analysis.jitterMs.max,
        analysis.intervalMs.stddev);
    std::printf("    Callbacks en retard        %llu (> 1,5 période), %llu bloqués (> 2 périodes)\n",
        static_cast<unsigned long long>(analysis.lateCallbacks),
        static_cast<unsigned long long>(analysis.stalledCallbacks));
    if (analysis.positionsAvailable) {
        std::printf("    Positions d'échantillon    %llu callback(s) manquant(s), %llu erreur(s) de pas\n",
            static_cast<unsigned long long>(analysis.cadence.missingCallbacks),
            static_cast<unsigned long long>(analysis.cadence.positionStepErrors));
        if (analysis.clock.available)
            std::printf("    Dérive d'horloge           %+.1f ppm (bande +/- %.1f ppm) vs QPC\n",
                analysis.clock.driftPpm, analysis.clock.uncertaintyHalfWidthPpm);
        else
            std::printf("    Dérive d'horloge           %+.1f ppm (estimation, run trop court pour une bande)\n",
                analysis.cadence.driftPpm);
    } else {
        std::puts("    Positions d'échantillon    non fournies par le pilote");
    }
    std::puts("");
    std::puts("  Intégrité du signal");
    std::printf("    Échantillons manquants %llu, dupliqués %llu, corrompus %llu\n",
        static_cast<unsigned long long>(analysis.missingSamples),
        static_cast<unsigned long long>(analysis.duplicatedSamples),
        static_cast<unsigned long long>(analysis.corruptedSamples));
    std::puts("");
    std::puts("  Callback hôte (charge simulée incluse)");
    std::printf("    Durée                      moyenne %.1f us, p99 %.1f us, max %.1f us (%.0f %% de la période)\n",
        analysis.callbackDurationUs.mean, analysis.callbackDurationUs.p99, analysis.callbackDurationUs.max,
        analysis.worstCallbackFractionOfPeriod * 100.0);

    const auto& engine = report.value("engine", Json::object());
    if (engine.is_object() && engine.contains("during") && !engine["during"].contains("error")) {
        const auto& during = engine["during"];
        std::puts("");
        std::puts("  Moteur Timox (dernière fenêtre de 5 s)");
        printStage("Callback client (pilote)", during.value("performanceClient", Json()), "hostCallback");
        printStage("Écriture anneau", during.value("performanceClient", Json()), "ringWrite");
        printStage("Attente anneau", during.value("performanceClient", Json()), "ringWait");
        const auto client = during.value("performanceClient", Json());
        if (client.is_object())
            std::printf("    %-28s %llu\n", "Blocs rejetés en attente",
                static_cast<unsigned long long>(client.value("ringWaitDiscardedBlocks", 0ull)));
        printStage("Lecture clients (horloge)", during.value("performancePhysical", Json()), "clientRead");
        printStage("Routage", during.value("performancePhysical", Json()), "routing");
        printStage("Copie de sortie", during.value("performancePhysical", Json()), "outputCopy");
        const auto health = during.value("bufferHealth", Json());
        if (health.is_object())
            std::printf("    %-28s %s, %llu départ(s) retardé(s), %llu dépassement(s), marge min %.1f us\n",
                "Santé du buffer", health.value("state", std::string("?")).c_str(),
                static_cast<unsigned long long>(health.value("delayedStartCount", 0ull)),
                static_cast<unsigned long long>(health.value("processingOverrunCount", 0ull)),
                health.value("worstMarginNs", 0.0) / 1000.0);
        const auto virtualClient = during.value("client", Json());
        if (virtualClient.is_object() && virtualClient.contains("processCpuPercent") &&
            virtualClient["processCpuPercent"].is_number())
            std::printf("    %-28s %.2f %%\n", "CPU de vasio-bench", virtualClient["processCpuPercent"].get<double>());
    }
    std::puts("");
    std::puts("  Constats");
    if (report["findings"].empty()) std::puts("    aucun");
    for (const auto& finding : report["findings"])
        std::printf("    [%s] %s\n", finding.value("severity", std::string()).c_str(),
            finding.value("message", std::string()).c_str());
    std::puts("");
    std::printf("  Verdict           : %s\n", report.value("verdict", std::string()).c_str());
    std::puts("=============================================================");
}

void addFinding(Json& report, const char* severity, const char* code, const std::string& message) {
    report["findings"].push_back({{"severity", severity}, {"code", code}, {"message", message}});
}

bool writeFile(const std::string& path, const Json& value, std::string& error) {
    std::ofstream file(path, std::ios::binary | std::ios::trunc);
    if (!file) { error = "impossible d'ouvrir " + path; return false; }
    const auto text = value.dump(2) + "\n";
    file.write(text.data(), static_cast<std::streamsize>(text.size()));
    if (!file) { error = "impossible d'écrire " + path; return false; }
    return true;
}
} // namespace

int main(int argc, char** argv) {
    SetConsoleOutputCP(CP_UTF8);
    Options options;
    std::string error;
    if (!parse(argc, argv, options, error)) {
        if (error != "help") std::fprintf(stderr, "erreur : %s\n\n", error.c_str());
        usage();
        return error == "help" ? ExitPass : ExitUsage;
    }
    LARGE_INTEGER frequencyValue{};
    if (!QueryPerformanceFrequency(&frequencyValue) || frequencyValue.QuadPart <= 0) {
        std::fprintf(stderr, "erreur : QueryPerformanceFrequency indisponible\n");
        return ExitClock;
    }
    const auto frequency = static_cast<std::uint64_t>(frequencyValue.QuadPart);
    finishedEvent = CreateEventW(nullptr, TRUE, FALSE, nullptr);
    SetConsoleCtrlHandler(onConsoleControl, TRUE);
    // The SDK's AsioDriverList calls CoInitialize (STA) internally.
    if (FAILED(CoInitializeEx(nullptr, COINIT_APARTMENTTHREADED))) {
        std::fprintf(stderr, "erreur : initialisation COM impossible\n");
        return ExitHost;
    }
    if (options.list) {
        AsioDriverList drivers;
        std::puts("Pilotes ASIO enregistrés :");
        for (int index = 0; index < drivers.asioGetNumDev(); ++index) {
            char name[MAXDRVNAMELEN]{};
            if (drivers.asioGetDriverName(index, name, sizeof(name)) == 0)
                std::printf("  %s\n", boundedString(name, sizeof(name)).c_str());
        }
        CoUninitialize();
        return ExitPass;
    }

    const auto processName = executableName();
    const auto processId = static_cast<std::uint32_t>(GetCurrentProcessId());
    if (options.output.empty())
        options.output = "vasio-bench-" + localTimestamp("%Y%m%d-%H%M%S") + ".json";
    const auto restorePath = options.output + ".restore.json";

    Json report = {{"tool", "vasio-bench"}, {"toolVersion", kToolVersion},
        {"startedAt", localTimestamp("%Y-%m-%dT%H:%M:%S")}, {"processName", processName},
        {"qpcFrequency", frequency},
        {"options", {{"driver", options.driver}, {"seconds", options.seconds},
            {"warmupSeconds", options.warmupSeconds}, {"channel", options.channel},
            {"loadPercent", options.loadPercent}, {"noRoute", options.noRoute},
            {"offline", options.offline}, {"apiPort", options.apiPort}}},
        {"findings", Json::array()}, {"verdict", "inconclusive"}};

    std::printf("vasio-bench %s - pilote %s, canal %u, %u s (+%u s de préchauffage)%s\n",
        kToolVersion, options.driver.c_str(), options.channel, options.seconds,
        options.warmupSeconds, options.loadPercent ? (", charge " + std::to_string(options.loadPercent) + " %").c_str() : "");

    // ---- Engine preparation -------------------------------------------------
    EngineClient engine(options.apiPort);
    LoopbackRoutePlan plan;
    bool profilesTouched = false, configurationTouched = false, measurementsTouched = false;
    if (!options.offline) {
        Json state;
        if (!engine.get("/api/v1/state", state, error)) {
            std::fprintf(stderr, "erreur : %s\n  Démarrez Timox VASIO Control, ou utilisez --offline.\n", error.c_str());
            CoUninitialize();
            return ExitEngine;
        }
        const auto engineInfo = state.value("engine", Json::object());
        report["engine"] = {{"before", {{"state", engineInfo.value("state", Json())},
            {"version", engineInfo.value("version", Json())}, {"revision", engineInfo.value("revision", Json())},
            {"clockSource", engineInfo.value("clockSource", Json())},
            {"physicalDriverId", engineInfo.value("physicalDriverId", Json())},
            {"sampleRate", engineInfo.value("sampleRate", Json())},
            {"bufferFrames", engineInfo.value("bufferFrames", Json())}}}};
        if (!options.noRoute) {
            Json profiles;
            if (!engine.get("/api/v1/application-profiles", profiles, error)) {
                std::fprintf(stderr, "erreur : %s\n", error.c_str());
                CoUninitialize();
                return ExitEngine;
            }
            plan = planLoopbackRoute(state, profiles, processName, options.channel,
                "vasio-bench-loopback-" + std::to_string(processId) + "-" + std::to_string(tick()));
            if (!plan.ok) {
                std::fprintf(stderr, "erreur : %s\n", plan.error.c_str());
                CoUninitialize();
                return ExitEngine;
            }
            if (!writeFile(restorePath, {{"configuration", plan.originalConfiguration},
                    {"profiles", plan.originalProfiles}}, error)) {
                std::fprintf(stderr, "erreur : %s\n", error.c_str());
                CoUninitialize();
                return ExitOutput;
            }
            Json ignored;
            bool prepared = true;
            if (plan.profilesChanged) {
                profilesTouched = true;
                prepared = engine.put("/api/v1/application-profiles",
                    {{"profiles", plan.temporaryProfiles}}, ignored, error);
            }
            if (prepared) {
                configurationTouched = true;
                prepared = engine.applyConfiguration(plan.temporaryConfiguration, error);
            }
            if (prepared && !state.value("performanceMeasurements", Json::object()).value("enabled", false)) {
                measurementsTouched = true;
                if (!engine.command("performance.measurements.set", {{"enabled", true}}, ignored, error)) {
                    addFinding(report, "info", "engine-measurements-unavailable",
                        "mesures de performance du moteur non activées : " + error);
                    measurementsTouched = false;
                    error.clear();
                }
            }
            if (!prepared) {
                std::fprintf(stderr, "erreur : %s\n", error.c_str());
                report["engine"]["setupError"] = error;
            } else {
                report["engine"]["temporaryRoute"] = plan.route;
                std::printf("  Route temporaire : %s -> %s\n",
                    plan.route["sourceEndpointId"].get<std::string>().c_str(),
                    plan.route["destinationEndpointId"].get<std::string>().c_str());
            }
        }
    }

    // ---- Measurement ----------------------------------------------------------
    AsioRun run;
    const bool engineReady = !report.contains("engine") || !report["engine"].contains("setupError");
    if (engineReady) {
        const HWND hostWindow = CreateWindowExW(0, L"STATIC", L"vasio-bench", WS_OVERLAPPED,
            0, 0, 1, 1, nullptr, nullptr, GetModuleHandleW(nullptr), nullptr);
        if (!hostWindow) {
            run.error = "création de la fenêtre hôte ASIO impossible";
        } else {
            AsioDriverList drivers;
            run = runAsio(drivers, hostWindow, options, frequency,
                options.offline ? nullptr : &engine, processId);
            DestroyWindow(hostWindow);
        }
    }

    // ---- Restore ------------------------------------------------------------------
    std::vector<std::string> restoreErrors;
    if (measurementsTouched) {
        Json ignored;
        std::string restoreError;
        if (!engine.command("performance.measurements.set", {{"enabled", false}}, ignored, restoreError))
            restoreErrors.push_back("mesures : " + restoreError);
    }
    if (configurationTouched) {
        std::string restoreError;
        bool restored = false;
        for (int attempt = 0; attempt < 10 && !restored; ++attempt) {
            restored = engine.applyConfiguration(plan.originalConfiguration, restoreError);
            if (!restored) Sleep(300);
        }
        if (!restored) restoreErrors.push_back("configuration : " + restoreError);
    }
    if (profilesTouched) {
        Json ignored;
        std::string restoreError;
        if (!engine.put("/api/v1/application-profiles", {{"profiles", plan.originalProfiles}}, ignored, restoreError))
            restoreErrors.push_back("profils : " + restoreError);
    }
    if (!options.noRoute && !options.offline) {
        if (restoreErrors.empty()) {
            DeleteFileA(restorePath.c_str());
            report["engine"]["restored"] = true;
        } else {
            report["engine"]["restored"] = false;
            report["engine"]["restoreErrors"] = restoreErrors;
            report["engine"]["restoreSnapshot"] = restorePath;
        }
    }
    CoUninitialize();
    if (finishedEvent) SetEvent(finishedEvent);

    // ---- Analysis -------------------------------------------------------------------
    int exitCode = ExitInconclusive;
    report["driver"] = run.driver;
    if (!engineReady) {
        report["error"] = report["engine"]["setupError"];
        exitCode = ExitEngine;
    } else if (!run.started) {
        report["error"] = run.error.empty() ? "démarrage impossible" : run.error;
        std::fprintf(stderr, "erreur : %s\n", report["error"].get<std::string>().c_str());
        exitCode = ExitHost;
    } else {
        const auto analysis = analyzeBench(run.measured, run.sampleRate,
            static_cast<std::uint32_t>(run.bufferFrames), frequency, 5.0);
        const double msPerFrame = 1000.0 / run.sampleRate;
        report["format"] = {{"sampleRate", run.sampleRate}, {"bufferFrames", run.bufferFrames},
            {"bufferMs", run.bufferFrames * msPerFrame}};
        const bool reported = run.reportedInputLatency >= 0;
        const long reportedRoundTrip = run.reportedInputLatency + run.reportedOutputLatency;
        Json latency = {{"reported", reported ? Json{{"inputFrames", run.reportedInputLatency},
                {"outputFrames", run.reportedOutputLatency}, {"roundTripFrames", reportedRoundTrip},
                {"roundTripMs", reportedRoundTrip * msPerFrame}} : Json()},
            {"measured", analysis.latencyMeasured}};
        if (analysis.latencyMeasured) {
            Json histogram = Json::object();
            for (const auto& [frames, count] : analysis.latencyHistogram) histogram[std::to_string(frames)] = count;
            latency["roundTripFrames"] = distributionJson(analysis.latencyFrames);
            latency["roundTripMs"] = distributionJson(analysis.latencyFrames, msPerFrame);
            latency["roundTripBuffers"] = analysis.latencyFrames.p50 / run.bufferFrames;
            if (reported) latency["compensationErrorFrames"] = analysis.latencyFrames.p50 - reportedRoundTrip;
            latency["changes"] = analysis.latencyChanges;
            latency["histogram"] = std::move(histogram);
        }
        report["latency"] = std::move(latency);
        report["cadence"] = {{"durationSeconds", analysis.durationSeconds},
            {"callbacks", analysis.callbacks}, {"totalCallbacksIncludingWarmup", run.totalCallbacks},
            {"expectedCallbackRateHz", analysis.expectedCallbackRateHz},
            {"observedCallbackRateHz", analysis.observedCallbackRateHz},
            {"expectedPeriodMs", analysis.expectedPeriodMs},
            {"intervalMs", distributionJson(analysis.intervalMs)},
            {"jitterMs", distributionJson(analysis.jitterMs)},
            {"lateCallbacks", analysis.lateCallbacks}, {"stalledCallbacks", analysis.stalledCallbacks},
            {"timeInfoUsed", run.timeInfoUsed}, {"positionsAvailable", analysis.positionsAvailable}};
        if (analysis.positionsAvailable) {
            report["cadence"]["missingCallbacks"] = analysis.cadence.missingCallbacks;
            report["cadence"]["duplicateCallbacks"] = analysis.cadence.duplicateCallbacks;
            report["cadence"]["positionStepErrors"] = analysis.cadence.positionStepErrors;
            report["cadence"]["clock"] = {{"available", analysis.clock.available},
                {"observedRateHz", analysis.clock.observedRateHz}, {"driftPpm", analysis.clock.driftPpm},
                {"uncertaintyHalfWidthPpm", analysis.clock.uncertaintyHalfWidthPpm},
                {"endpointDriftPpm", analysis.cadence.driftPpm}};
        }
        report["integrity"] = {{"signalSynchronized", run.synchronized},
            {"missingSamples", analysis.missingSamples}, {"duplicatedSamples", analysis.duplicatedSamples},
            {"corruptedSamples", analysis.corruptedSamples}};
        report["hostCallback"] = {{"loadPercent", options.loadPercent},
            {"durationUs", distributionJson(analysis.callbackDurationUs)},
            {"worstFractionOfPeriod", analysis.worstCallbackFractionOfPeriod}};
        if (!run.engineDuring.is_null()) report["engine"]["during"] = run.engineDuring;
        report["run"] = {{"interrupted", run.interrupted}, {"resetRequests", run.resetRequests},
            {"otherNotifications", run.otherNotifications}, {"recordOverflow", run.recordOverflow},
            {"stopped", run.stopped}, {"disposed", run.disposed}, {"closed", run.closed}};

        // ---- Findings and verdict ----
        bool fail = false, inconclusive = false, warn = false;
        const auto bufferFrames = static_cast<double>(run.bufferFrames);
        if (!run.synchronized) {
            addFinding(report, "échec", "loopback-signal-not-detected", options.noRoute
                ? "signal de boucle non reçu : créez la route sortie " + std::to_string(options.channel) +
                  " -> entrée " + std::to_string(options.channel) + " de " + processName + " ou retirez --no-route"
                : "signal de boucle non reçu malgré la route temporaire");
            fail = !options.noRoute;
            inconclusive = options.noRoute;
        }
        const auto integrity = analysis.missingSamples + analysis.duplicatedSamples + analysis.corruptedSamples;
        if (integrity) {
            addFinding(report, "échec", "sample-integrity", std::to_string(integrity) +
                " échantillon(s) perdu(s), dupliqué(s) ou corrompu(s) : décrochage audible probable");
            fail = true;
        }
        if (analysis.latencyChanges) {
            addFinding(report, "échec", "latency-unstable", "la latence a changé " +
                std::to_string(analysis.latencyChanges) + " fois pendant la mesure");
            fail = true;
        }
        if (analysis.positionsAvailable && analysis.cadence.missingCallbacks) {
            addFinding(report, "échec", "missing-callbacks", std::to_string(analysis.cadence.missingCallbacks) +
                " callback(s) sauté(s) d'après les positions d'échantillon");
            fail = true;
        }
        if (analysis.latencyMeasured && run.reportedInputLatency >= 0) {
            const double error = analysis.latencyFrames.p50 -
                (run.reportedInputLatency + run.reportedOutputLatency);
            if (error != 0) {
                char text[256];
                std::snprintf(text, sizeof(text), "latence déclarée %ld+%ld trames mais aller-retour mesuré %.0f : "
                    "une STAN compensera avec %+.0f trames d'erreur (%.3f ms)", run.reportedInputLatency,
                    run.reportedOutputLatency, analysis.latencyFrames.p50, error, error * msPerFrame);
                addFinding(report, "avertissement", "reported-latency-mismatch", text);
                warn = true;
            }
        }
        if (analysis.latencyMeasured && analysis.latencyFrames.min > bufferFrames) {
            char text[160];
            std::snprintf(text, sizeof(text), "%.0f trame(s) de latence au-delà du minimum théorique d'un buffer",
                analysis.latencyFrames.min - bufferFrames);
            addFinding(report, "info", "latency-above-one-buffer", text);
        }
        if (analysis.stalledCallbacks) {
            addFinding(report, "avertissement", "stalled-callbacks", std::to_string(analysis.stalledCallbacks) +
                " intervalle(s) de callback supérieur(s) à deux périodes");
            warn = true;
        }
        if (analysis.jitterMs.p99 > 0.25 * analysis.expectedPeriodMs) {
            addFinding(report, "avertissement", "high-jitter", "jitter p99 supérieur à 25 % de la période");
            warn = true;
        }
        if (run.engineDuring.is_object()) {
            const auto client = run.engineDuring.value("performanceClient", Json());
            if (client.is_object() && client.value("ringWaitDiscardedBlocks", 0ull) > 0) {
                addFinding(report, "avertissement", "engine-discarded-blocks", "le moteur a rejeté " +
                    std::to_string(client.value("ringWaitDiscardedBlocks", 0ull)) + " bloc(s) en attente d'anneau");
                warn = true;
            }
            const auto health = run.engineDuring.value("bufferHealth", Json());
            if (health.is_object() && health.value("state", std::string()) == "warning") {
                addFinding(report, "avertissement", "engine-buffer-health", "santé du buffer moteur en avertissement");
                warn = true;
            }
        }
        if (run.interrupted) {
            addFinding(report, "info", "interrupted", "mesure interrompue par l'utilisateur");
            inconclusive = true;
        }
        if (run.resetRequests) {
            addFinding(report, "info", "format-changed", "le pilote a demandé une réinitialisation "
                "(changement de format) : mesure arrêtée");
            inconclusive = true;
        }
        if (run.recordOverflow) {
            addFinding(report, "info", "record-overflow", "trop de callbacks pour la mémoire réservée");
            inconclusive = true;
        }
        if (analysis.callbacks < 3) {
            addFinding(report, "info", "too-few-callbacks", "moins de 3 callbacks mesurés");
            inconclusive = true;
        }
        if (!run.stopped || !run.disposed || !run.closed) {
            addFinding(report, "échec", "teardown", "stop, disposeBuffers ou fermeture du pilote a échoué");
            fail = true;
        }
        report["verdict"] = fail ? "fail" : inconclusive ? "inconclusive" : warn ? "warn" : "pass";
        exitCode = fail ? ExitFail : inconclusive ? ExitInconclusive : ExitPass;
        printSummary(report, run, analysis);
    }
    if (report.contains("engine") && report["engine"].value("restored", true) == false) {
        std::fprintf(stderr, "ATTENTION : restauration automatique incomplète ; instantané dans %s\n",
            restorePath.c_str());
    }
    report["finishedAt"] = localTimestamp("%Y-%m-%dT%H:%M:%S");
    if (!writeFile(options.output, report, error)) {
        std::fprintf(stderr, "erreur : %s\n", error.c_str());
        return ExitOutput;
    }
    std::printf("Rapport JSON : %s\n", options.output.c_str());
    return exitCode;
}
