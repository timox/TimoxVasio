#pragma once

// Portable aggregation of vasio-bench reports collected on several machines:
// one row per measured format, exported as CSV or printed as a table.

#include "nlohmann/json.hpp"

#include <cstdio>
#include <string>
#include <vector>

namespace bench_summary {

using Json = nlohmann::json;

inline const std::vector<std::string>& columns() {
    static const std::vector<std::string> names = {"file", "label", "started_at", "machine", "cpu",
        "logical_processors", "os", "power_plan", "on_battery", "interface", "clock", "engine_version",
        "driver_version", "sample_rate", "buffer_frames", "buffer_ms", "seconds", "load_pct",
        "rtl_frames", "rtl_ms", "rtl_min_frames", "rtl_max_frames", "declared_rtl_frames",
        "compensation_error_frames", "compensation_error_ms", "latency_changes", "jitter_p99_ms",
        "jitter_max_ms", "late_callbacks", "stalled_callbacks", "missing_callbacks", "drift_ppm",
        "sample_errors", "callback_max_pct", "engine_client_callback_worst_us",
        "engine_routing_worst_us", "engine_discarded_blocks", "buffer_health", "verdict"};
    return names;
}

// Follows a path of object keys; returns null when any step is missing.
inline Json at(const Json& value, std::initializer_list<const char*> path) {
    const Json* current = &value;
    for (const char* key : path) {
        if (!current->is_object() || !current->contains(key)) return nullptr;
        current = &(*current)[key];
    }
    return *current;
}

inline std::string text(const Json& value, int decimals = 3) {
    if (value.is_null()) return {};
    if (value.is_string()) return value.get<std::string>();
    if (value.is_boolean()) return value.get<bool>() ? "true" : "false";
    if (value.is_number_integer()) return std::to_string(value.get<long long>());
    if (value.is_number()) {
        char buffer[64];
        std::snprintf(buffer, sizeof(buffer), "%.*f", decimals, value.get<double>());
        return buffer;
    }
    return value.dump();
}

inline Json sumIntegrity(const Json& run) {
    const auto integrity = at(run, {"integrity"});
    if (!integrity.is_object()) return nullptr;
    return integrity.value("missingSamples", 0ull) + integrity.value("duplicatedSamples", 0ull) +
        integrity.value("corruptedSamples", 0ull);
}

inline Json joinMachine(const Json& system) {
    const auto maker = system.value("manufacturer", std::string());
    const auto model = system.value("model", std::string());
    if (maker.empty() && model.empty()) return nullptr;
    return maker.empty() ? model : model.empty() ? maker : maker + " " + model;
}

inline Json joinOs(const Json& system) {
    const auto os = system.value("os", Json::object());
    if (!os.is_object() || os.empty()) return nullptr;
    std::string result = os.value("productName", std::string("Windows"));
    if (os.contains("displayVersion") && os["displayVersion"].is_string())
        result += " " + os["displayVersion"].get<std::string>();
    if (os.contains("build")) result += " (build " + text(os["build"]) + ")";
    return result;
}

// One row per run of a report; `file` names the report in the table.
inline std::vector<std::vector<std::string>> rows(const Json& report, const std::string& file) {
    std::vector<std::vector<std::string>> result;
    const auto system = report.value("system", Json::object());
    const auto setup = report.value("audioSetup", Json::object());
    const auto runs = report.value("runs", Json::array());
    for (const auto& run : runs) {
        // A skipped format has no measured format: show the requested one.
        const Json format = run.contains("format") ? run["format"] : run.value("requestedFormat", Json());
        const double rate = at(format, {"sampleRate"}).is_number() ? at(format, {"sampleRate"}).get<double>() : 0.0;
        const auto error = at(run, {"latency", "compensationErrorFrames"});
        const auto interfaceName = at(setup, {"physicalInterface", "name"});
        const auto clock = setup.value("clockSource", Json());
        std::vector<std::string> row = {
            file, text(report.value("label", Json())), text(report.value("startedAt", Json())),
            text(joinMachine(system)), text(system.value("cpu", Json())),
            text(system.value("logicalProcessors", Json())), text(joinOs(system)),
            text(at(system, {"power", "plan"})), text(at(system, {"power", "onBattery"})),
            text(interfaceName.is_null() && clock == "software" ? Json("(horloge logicielle)") : interfaceName),
            text(clock), text(setup.value("engineVersion", Json())),
            text(at(run, {"driver", "version"})),
            text(at(format, {"sampleRate"}), 0), text(at(format, {"bufferFrames"})),
            text(at(format, {"bufferMs"})), text(at(run, {"cadence", "durationSeconds"}), 1),
            text(at(run, {"hostCallback", "loadPercent"})),
            text(at(run, {"latency", "roundTripFrames", "p50"}), 0),
            text(at(run, {"latency", "roundTripMs", "p50"})),
            text(at(run, {"latency", "roundTripFrames", "min"}), 0),
            text(at(run, {"latency", "roundTripFrames", "max"}), 0),
            text(at(run, {"latency", "reported", "roundTripFrames"})),
            text(error, 0),
            error.is_number() && rate > 0 ? text(Json(error.get<double>() * 1000.0 / rate)) : std::string(),
            text(at(run, {"latency", "changes"})),
            text(at(run, {"cadence", "jitterMs", "p99"})), text(at(run, {"cadence", "jitterMs", "max"})),
            text(at(run, {"cadence", "lateCallbacks"})), text(at(run, {"cadence", "stalledCallbacks"})),
            text(at(run, {"cadence", "missingCallbacks"})), text(at(run, {"cadence", "clock", "driftPpm"}), 1),
            text(sumIntegrity(run)),
            at(run, {"hostCallback", "worstFractionOfPeriod"}).is_number() ?
                text(Json(at(run, {"hostCallback", "worstFractionOfPeriod"}).get<double>() * 100.0), 1) : std::string(),
            at(run, {"engine", "performanceClient", "hostCallback", "worstNs"}).is_number() ?
                text(Json(at(run, {"engine", "performanceClient", "hostCallback", "worstNs"}).get<double>() / 1000.0), 1) : std::string(),
            at(run, {"engine", "performancePhysical", "routing", "worstNs"}).is_number() ?
                text(Json(at(run, {"engine", "performancePhysical", "routing", "worstNs"}).get<double>() / 1000.0), 1) : std::string(),
            text(at(run, {"engine", "performanceClient", "ringWaitDiscardedBlocks"})),
            text(at(run, {"engine", "bufferHealth", "state"})),
            text(run.value("verdict", Json()))};
        result.push_back(std::move(row));
    }
    return result;
}

inline std::string csvField(const std::string& value, char separator) {
    if (value.find_first_of(std::string("\"\r\n") + separator) == std::string::npos) return value;
    std::string quoted = "\"";
    for (const char c : value) {
        if (c == '"') quoted += '"';
        quoted += c;
    }
    return quoted + "\"";
}

inline std::string toCsv(const std::vector<std::vector<std::string>>& table, char separator) {
    std::string out;
    const auto appendRow = [&](const std::vector<std::string>& row) {
        for (std::size_t i = 0; i < row.size(); ++i) {
            if (i) out += separator;
            out += csvField(row[i], separator);
        }
        out += "\r\n";
    };
    appendRow(columns());
    for (const auto& row : table) appendRow(row);
    return out;
}

inline std::size_t columnIndex(const std::string& name) {
    const auto& names = columns();
    for (std::size_t i = 0; i < names.size(); ++i) if (names[i] == name) return i;
    return names.size();
}

} // namespace bench_summary
