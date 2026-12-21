#pragma once
#include <algorithm>
#include <cmath>
#include <cstdint>
#include <optional>
#include <stdexcept>
#include <string>
#include <vector>
#include <utility>

struct QualityRequest {
    std::string action, session, source, destination, input;
    bool inject = false;
};

// The controller prepares the entire reference. Only Capture runs on the audio thread.
struct SignalQuality {
    static constexpr double tau = 6.283185307179586;
    static constexpr double level = 0.03162277660168379;
    static constexpr unsigned marker = 511;
    std::string session;
    unsigned rate;
    std::size_t source, destination, cursor = 0;
    bool physical, reference, missing = false;
    std::vector<float> sent, received;
    std::optional<std::uint64_t> missed, overruns;

    SignalQuality(std::string id, unsigned hz, unsigned block, std::size_t from, std::size_t to,
                  bool inject, bool cable)
        : session(std::move(id)), rate(hz), source(from), destination(to), physical(cable), reference(inject) {
        if (rate < 16000 || rate > 384000 || !block || block > rate)
            throw std::invalid_argument("Unsupported test format");
        sent.resize(rate * 10 + block);
        received.resize(rate * 10);
        if (!inject) return;
        // Repeatable broadband marker, followed by a faded sine and two seconds of silence.
        std::uint32_t seed = 127;
        for (unsigned i = 0; i < marker; ++i) {
            seed ^= seed << 13;
            seed ^= seed >> 17;
            seed ^= seed << 5;
            sent[rate / 4 + i] = static_cast<float>((seed & 1) ? level : -level);
        }
        for (unsigned i = 0; i < rate * 7; ++i) {
            const double fade = (std::min)(1.0, (std::min)(i, rate * 7 - i) * 100.0 / rate);
            sent[rate + i] = static_cast<float>(level * fade * std::sin(tau * 1000 * i / rate));
        }
    }

    bool Capture(const float* input, const float* output, unsigned frames) noexcept {
        const auto count = (std::min)(received.size() - cursor, static_cast<std::size_t>(frames));
        if (!input || !output) missing = true;
        if (input && input != sent.data() + cursor) std::copy_n(input, count, sent.data() + cursor);
        if (output) std::copy_n(output, count, received.data() + cursor);
        cursor += count;
        return cursor == received.size();
    }

    struct Report {
        std::vector<double> sourceDb, destinationDb;
        unsigned clipped = 0;
        std::optional<double> delayMs, gainDb, thdPercent, noiseDb;
        std::string issue;
    };

    static double Db(double v) { return 20 * std::log10((std::max)(v, 1.e-9)); }

    // Only read after the callback publishes completion. No FFT or per-sample analysis in Process.
    Report Analyse() const {
        Report out;
        if (cursor != received.size()) throw std::logic_error("Incomplete capture");
        for (unsigned bin = 0; bin < 250; ++bin) {
            double a = 0, b = 0;
            for (auto i = bin * cursor / 250; i < (bin + 1) * cursor / 250; ++i) {
                if (!std::isfinite(sent[i]) || !std::isfinite(received[i]))
                    throw std::runtime_error("Non-finite audio samples");
                a = (std::max)(a, std::abs(double(sent[i])));
                b = (std::max)(b, std::abs(double(received[i])));
                if (std::abs(received[i]) >= 1.f) ++out.clipped;
            }
            out.sourceDb.push_back(Db(a));
            out.destinationDb.push_back(Db(b));
        }
        if (missing) out.issue = "Audio blocks unavailable during capture";
        else if (out.clipped) out.issue = "Destination reached full scale";
        else if (missed.value_or(0) || overruns.value_or(0)) out.issue = "Client transport incidents during test";
        else if (*std::max_element(out.sourceDb.begin(), out.sourceDb.end()) <= -120)
            out.issue = "No signal at source";
        else if (*std::max_element(out.destinationDb.begin(), out.destinationDb.end()) <= -120)
            out.issue = "No signal at destination";
        if (!reference || !out.issue.empty()) return out;

        double best = 0;
        unsigned lag = 0;
        for (unsigned d = 0; d <= (physical ? rate / 4 : 0); ++d) {
            double dot = 0, power = 0;
            for (unsigned k = rate / 4; k < rate / 4 + marker; ++k) {
                const double y = received[k + d];
                dot += y * sent[k];
                power += y * y;
            }
            if (power < 1.e-12) continue;
            const double score = std::abs(dot) / std::sqrt(marker * level * level * power);
            if (score > best) { best = score; lag = d; }
        }
        if (best < .6) { out.issue = "No reliable timing marker within 250 ms"; return out; }
        // Coherent one-second window, excluding both transitions.
        double fundamental = 0, distortion = 0;
        for (unsigned h = 1; h <= 5; ++h) {
            double re = 0, im = 0;
            for (unsigned i = 0; i < rate; ++i) {
                const double angle = tau * 1000 * h * i / rate;
                const double v = received[rate * 3 + lag + i];
                re += v * std::cos(angle);
                im += v * std::sin(angle);
            }
            const double magnitude = 2 * std::hypot(re, im) / rate;
            if (h == 1) fundamental = magnitude;
            else distortion += magnitude * magnitude;
        }
        if (fundamental < 1.e-6) { out.issue = "Reference tone missing"; return out; }
        double noise = 0;
        for (unsigned i = rate * 9; i < rate * 10; ++i) noise += double(received[i]) * received[i];
        out.delayMs = lag * 1000.0 / rate;
        out.gainDb = Db(fundamental / level);
        out.thdPercent = std::sqrt(distortion) * 100 / fundamental;
        out.noiseDb = Db(std::sqrt(noise / rate));
        return out;
    }
};
