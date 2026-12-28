#include "wasapi_clock_host.h"
#include "wasapi_master.h"
#include "wasapi_sample_conversion.h"
#ifdef TIMOX_ENGINE_AUDIO_CLOCK
#include "audio_timebase.h"
#endif
#include <avrt.h>
#include <algorithm>
#include <chrono>
#include <future>
#include <stdexcept>
#include <objbase.h>
#include <utility>

namespace {
using namespace std::chrono;
struct Event {
    HANDLE value = CreateEventW(nullptr, TRUE, FALSE, nullptr);
    ~Event() { if (value) CloseHandle(value); }
};

// WASAPI can request a variable number of frames. Keep the unconsumed tail
// between notifications so the ASIO clients always see whole, fixed blocks.
class RenderBlocks {
    std::vector<float> planar_, interleaved_;
    std::vector<float*> outputs_;
    std::uint32_t frames_, offset_;
public:
    RenderBlocks(std::uint32_t frames, std::uint32_t channels)
        : planar_(frames * channels), interleaved_(frames * channels), outputs_(channels),
          frames_(frames), offset_(frames) {
        for (std::size_t i = 0; i < channels; ++i) outputs_[i] = planar_.data() + i * frames;
    }

    template<class Process>
    HRESULT write(IWasapiBackend& backend, const WasapiMixFormat& format, std::uint32_t count,
                  StageTimingAccumulator* timing, Process process) noexcept {
        std::uint8_t* bytes = nullptr;
        auto hr = backend.AcquireRender(count, bytes);
        if (FAILED(hr)) return hr;
        const auto channels = format.channels;
        for (std::uint32_t written = 0; written < count;) {
            if (offset_ == frames_) {
                std::fill(planar_.begin(), planar_.end(), 0.0f);
                process(outputs_.data(), frames_, written);
                LARGE_INTEGER begin{}, end{};
                if (timing) QueryPerformanceCounter(&begin);
                for (std::uint32_t i = 0; i < frames_; ++i)
                    for (std::uint32_t c = 0; c < channels; ++c)
                        interleaved_[i * channels + c] = outputs_[c][i];
                if (timing) {
                    QueryPerformanceCounter(&end);
                    timing->Add(end.QuadPart - begin.QuadPart);
                }
                offset_ = 0;
            }
            const auto part = (std::min)(frames_ - offset_, count - written);
            if (!WasapiFloatToNative(format, interleaved_.data() + offset_ * channels, part * channels,
                    bytes + written * format.blockAlign, part * format.blockAlign, part)) {
                backend.ReleaseRender(count, true);
                return E_FAIL;
            }
            written += part;
            offset_ += part;
        }
        return backend.ReleaseRender(count, false);
    }
};

class WasapiClockHost final : public AudioClockHost {
    bool exclusive_;
    HANDLE wake_;
    std::function<std::unique_ptr<IWasapiBackend>()> factory_;
    Event quit_, run_;
    std::thread worker_;
    std::promise<std::string> opened_, started_;
    AudioClockCapabilities caps_;
    AudioClockProcessCallback callback_ = nullptr;
    void* context_ = nullptr;
    std::atomic<std::uint32_t> error_{0};
    std::atomic<std::uint64_t> callbacks_{0}, overruns_{0}, worstNs_{0};
    std::atomic<bool> measure_{false};
    StageTimingAccumulator copy_;

    void worker(WasapiOpenConfig config) noexcept {
        const auto apartment = CoInitializeEx(nullptr, COINIT_MULTITHREADED);
        bool ready = false;
        try {
            auto backend = SUCCEEDED(apartment) ? factory_() : nullptr;
            if (!backend || FAILED(backend->Open(config)) || !backend->Info()) {
                std::string detail = backend ? backend->OpenErrorDetail() : "Cannot initialize audio worker";
                opened_.set_value("Cannot open WASAPI output: " + detail);
            } else {
                const auto info = *backend->Info();
                const auto rate = info.format.sampleRate;
                const auto period = exclusive_ ? info.bufferFrames :
                    static_cast<std::uint32_t>((info.defaultPeriod100ns * rate + 5000000) / 10000000);
                if (!period || period > 8192 || !info.format.channels || !rate || !info.bufferFrames)
                    throw std::runtime_error("Unsupported WASAPI output format or period");
                caps_.outputChannels = info.format.channels;
                caps_.currentSampleRate = rate;
                caps_.supportedSampleRates = {static_cast<double>(rate)};
                caps_.preferredBufferFrames = caps_.minBufferFrames = caps_.maxBufferFrames = period;
                RenderBlocks blocks(period, info.format.channels);
                opened_.set_value({});
                ready = true;
                HANDLE events[]{quit_.value,run_.value};
                if (WaitForMultipleObjects(2, events, FALSE, INFINITE) == WAIT_OBJECT_0 + 1) {
                    // Event-driven exclusive clients must be primed with one complete buffer.
                    std::uint8_t* ignored = nullptr;
                    auto hr = backend->AcquireRender(info.bufferFrames, ignored);
                    if (SUCCEEDED(hr)) hr = backend->ReleaseRender(info.bufferFrames, true);
                    if (SUCCEEDED(hr)) hr = backend->Start();
                    if (FAILED(hr)) started_.set_value("WASAPI output failed to start: " + std::to_string(hr));
                    else {
                        started_.set_value({});
                        stream(*backend, info, blocks);
                        backend->Stop();
                    }
                }
            }
        } catch (const std::exception& e) {
            (ready ? started_ : opened_).set_value(e.what());
        }
        if (SUCCEEDED(apartment)) CoUninitialize();
    }

    void stream(IWasapiBackend& backend, const WasapiStreamInfo& info, RenderBlocks& blocks) noexcept {
        DWORD task = 0;
        HANDLE mmcss = AvSetMmThreadCharacteristicsW(L"Pro Audio", &task);
#ifdef TIMOX_ENGINE_AUDIO_CLOCK
        AudioTimebase::Shared().Begin(info.format.sampleRate, AudioTimebaseSource::Wasapi);
        std::uint64_t lastPosition = 0;
#endif
        HRESULT status = S_OK;
        while (SUCCEEDED(status)) {
            const auto event = backend.Wait(quit_.value, 2000);
            if (event.kind == WasapiWaitKind::Stop) break;
            if (event.kind != WasapiWaitKind::Audio) {
                status = FAILED(event.status) ? event.status : HRESULT_FROM_WIN32(ERROR_TIMEOUT);
                break;
            }
#ifdef TIMOX_ENGINE_AUDIO_CLOCK
            std::uint64_t position = 0;
            std::int64_t hostNs = 0;
            status = backend.RenderPosition(position, hostNs);
            if (FAILED(status)) break;
            AudioTimebase::block = {};
            if (status == S_OK && hostNs > 0) {
                if (position < lastPosition)
                    AudioTimebase::Shared().Begin(info.format.sampleRate, AudioTimebaseSource::Wasapi);
                AudioTimebase::Shared().Publish(position, hostNs);
                lastPosition = position;
            }
#endif
            auto available = info.bufferFrames;
            if (!exclusive_) status = backend.RenderWritableFrames(available);
            if (FAILED(status) || !available) continue;
            status = blocks.write(backend, info.format, available,
                measure_.load() && callbacks_.load() % 16 == 0 ? &copy_ : nullptr,
                [&](float** outputs, std::uint32_t frames, [[maybe_unused]] std::uint32_t written) noexcept {
#ifdef TIMOX_ENGINE_AUDIO_CLOCK
                // Padding plus any previous partial quantum precede this block.
                AudioTimebase::block.offsetFrames = info.bufferFrames - available + written;
#endif
                const auto start = steady_clock::now();
                callback_(nullptr, outputs, frames, context_);
                const auto ns = static_cast<std::uint64_t>(duration_cast<nanoseconds>(steady_clock::now()-start).count());
                ++callbacks_;
                if (ns > 1000000000ULL * frames / info.format.sampleRate) ++overruns_;
                auto peak = worstNs_.load();
                while (peak < ns && !worstNs_.compare_exchange_weak(peak, ns)) {}
            });
        }
#ifdef TIMOX_ENGINE_AUDIO_CLOCK
        AudioTimebase::Shared().End();
#endif
        if (mmcss) AvRevertMmThreadCharacteristics(mmcss);
        if (FAILED(status)) {
            error_.store(static_cast<std::uint32_t>(status));
            if (wake_) SetEvent(wake_);
        }
    }
public:
    WasapiClockHost(bool exclusive, HANDLE wake, std::function<std::unique_ptr<IWasapiBackend>()> factory)
        : exclusive_(exclusive), wake_(wake), factory_(factory ? std::move(factory) : CreateWasapiBackend) {}
    ~WasapiClockHost() override { close(); }
    std::vector<AudioClockDeviceInfo> enumerate() const override { return {}; }
    bool open(const std::wstring& id, void*, AudioClockCapabilities& caps, std::string& error) override {
        close();
        WasapiOpenConfig config;
        config.kind = WasapiStreamKind::Render;
        config.endpointId = WasapiMasterEndpoint(std::string(id.begin(), id.end()));
        config.masterRender = true;
        config.exclusiveRender = exclusive_;
        if (config.endpointId.empty() || !quit_.value || !run_.value) {
            error = "Invalid WASAPI output or event";
            return false;
        }
        ResetEvent(quit_.value);
        ResetEvent(run_.value);
        error_.store(0);
        opened_ = {};
        started_ = {};
        auto result = opened_.get_future();
        worker_ = std::thread(&WasapiClockHost::worker, this, std::move(config));
        error = result.get();
        if (!error.empty()) { close(); return false; }
        caps = caps_;
        return true;
    }
    bool refreshCapabilities(AudioClockCapabilities& caps, std::string&) override {
        caps = caps_;
        return worker_.joinable();
    }
    bool setSampleRate(double rate, std::string& error) override {
        if (rate == caps_.currentSampleRate) return true;
        error = "WASAPI uses the output sample rate selected in Windows";
        return false;
    }
    bool start(std::uint32_t frames, const std::vector<std::uint32_t>&, const std::vector<std::uint32_t>&,
               AudioClockProcessCallback callback, void* context, std::string& error) override {
        if (!worker_.joinable() || !callback || frames != static_cast<std::uint32_t>(caps_.preferredBufferFrames)) {
            error = "Invalid WASAPI callback or block size";
            return false;
        }
        callback_ = callback;
        context_ = context;
        auto result = started_.get_future();
        SetEvent(run_.value);
        error = result.get();
        return error.empty();
    }
    void stop() noexcept override {
        if (worker_.joinable()) { SetEvent(quit_.value); worker_.join(); }
    }
    void close() noexcept override { stop(); caps_ = {}; }
    bool consumeSampleRateChange() noexcept override { return false; }
    std::uint32_t consumeErrorCode() noexcept override { return error_.exchange(0); }
    AudioClockTimingCounters consumeTimingCounters() noexcept override {
        return {callbacks_.exchange(0), 0, overruns_.exchange(0), worstNs_.exchange(0)};
    }
    void setStageMeasurementsEnabled(bool enabled) noexcept override { measure_ = enabled; }
    StageTimingCounters consumeOutputCopyStageCounters() noexcept override { return copy_.Consume(); }
};
}

std::unique_ptr<AudioClockHost> CreateWasapiClockHost(bool exclusive, HANDLE wake,
    std::function<std::unique_ptr<IWasapiBackend>()> factory) {
    return std::make_unique<WasapiClockHost>(exclusive, wake, std::move(factory));
}
