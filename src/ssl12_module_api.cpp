#include <httplib.h>
#include <nlohmann/json.hpp>
#include "ssl12_control.h"

#include <array>
#include <cmath>
#include <cstdint>
#include <optional>
#include <string>
#include <utility>

namespace {
using Json = nlohmann::json;
}

void configureSsl12Routes(httplib::Server& server, Ssl12Control& ssl12) {
    server.set_payload_max_length(1024 * 1024);
    const auto ssl12Json = [&ssl12] {
        const auto state = ssl12.Snapshot();
        Json preamps = Json::array();
        for (std::size_t i = 0; i < state.preamps.size(); ++i) {
        const auto& input = state.preamps[i];
        preamps.push_back({{"channel", i + 1},
            {"phantom", input.phantom ? Json(*input.phantom) : Json(nullptr)},
            {"highPass", input.highPass ? Json(*input.highPass) : Json(nullptr)},
            {"lineInstrument", input.lineInstrument ? Json(*input.lineInstrument) : Json(nullptr)},
            {"polarity", input.polarity ? Json(*input.polarity) : Json(nullptr)}});
        }
        const auto meterArray = [](const auto& values) {
        Json result = Json::array();
        for (const auto& value : values) result.push_back(value ? Json(*value) : Json(nullptr));
        return result;
        };
        Json meters{{"analogInputsDbfs", meterArray(state.analogInputPeakDbfs)},
        {"line34Dbfs", Json::array({state.outputPeakDbfs[0] ? Json(*state.outputPeakDbfs[0]) : Json(nullptr),
            state.outputPeakDbfs[1] ? Json(*state.outputPeakDbfs[1]) : Json(nullptr)})},
        {"headphoneADbfs", Json::array({state.outputPeakDbfs[2] ? Json(*state.outputPeakDbfs[2]) : Json(nullptr),
            state.outputPeakDbfs[3] ? Json(*state.outputPeakDbfs[3]) : Json(nullptr)})},
        {"headphoneBDbfs", Json::array({state.outputPeakDbfs[4] ? Json(*state.outputPeakDbfs[4]) : Json(nullptr),
            state.outputPeakDbfs[5] ? Json(*state.outputPeakDbfs[5]) : Json(nullptr)})},
        {"monitorDbfs", Json::array({state.outputPeakDbfs[6] ? Json(*state.outputPeakDbfs[6]) : Json(nullptr),
            state.outputPeakDbfs[7] ? Json(*state.outputPeakDbfs[7]) : Json(nullptr)})}};
        Json statusObservations = Json::array();
        for (const auto& observation : state.recentStatusObservations) {
        statusObservations.push_back({{"observedAtUnixMs", observation.observedAtUnixMs},
            {"sampleRateWord", observation.sampleRateWord},
            {"unknownWords", observation.unknownWords},
            {"unknownTrailingWord", observation.unknownTrailingWord}});
        }
        Json statusChangeCounts = Json{{"sampleRateWord", state.statusFieldChangeCounts[0]},
        {"unknownWord1", state.statusFieldChangeCounts[1]}, {"unknownWord2", state.statusFieldChangeCounts[2]},
        {"unknownWord3", state.statusFieldChangeCounts[3]}, {"unknownTrailingWord", state.statusFieldChangeCounts[4]}};
        const auto optionalBool = [](const std::optional<bool>& value) { return value ? Json(*value) : Json(nullptr); };
        constexpr const char* busNames[]{"monitor", "line34", "headphoneA", "headphoneB"};
        Json busMasterLevels = Json::array();
        for (std::size_t i = 0; i < state.busMasterLastSentDb.size(); ++i)
        busMasterLevels.push_back({{"bus", busNames[i]}, {"lastSentDb", state.busMasterLastSentDb[i] ? Json(*state.busMasterLastSentDb[i]) : Json(nullptr)}});
        Json analogInputSends = Json::array();
        for (const auto& channel : state.analogInputSendsLastSentDb) analogInputSends.push_back(meterArray(channel));
        Json mixerStrips = Json::array();
        for (std::size_t i = 0; i < state.mixerStrips.size(); ++i) {
        const auto& strip = state.mixerStrips[i];
        mixerStrips.push_back({{"strip", i + 1}, {"faderDb", strip.faderDb ? Json(*strip.faderDb) : Json(nullptr)},
            {"pan", strip.pan}, {"mute", strip.mute}, {"solo", strip.solo}});
        }
        Json mixerMatrixLastSent = Json::array();
        for (const auto& gain : state.mixerMatrixLastSent)
        mixerMatrixLastSent.push_back(gain ? Json(*gain) : Json(nullptr));
        Json mixerStripSends = Json::array();
        for (const auto& strip : state.mixerStripSendsLastSentDb) mixerStripSends.push_back(meterArray(strip));
        Json mixerStripSendTargets = Json::array();
        for (const auto& strip : state.mixerStripSends) mixerStripSendTargets.push_back(meterArray(strip));
        Json userButtonAssignments = Json::array();
        for (const auto& function : state.userButtonAssignmentsLastSent)
        userButtonAssignments.push_back(function ? Json(*function) : Json(nullptr));
        return Json{{"enabled", state.enabled}, {"available", state.available}, {"serial", state.serial.empty() ? Json(nullptr) : Json(state.serial)},
        {"actualSampleRateHz", state.actualSampleRateHz ? Json(*state.actualSampleRateHz) : Json(nullptr)},
        {"statusNotification", {{"observationCount", state.statusObservationCount},
            {"fieldChangeCounts", std::move(statusChangeCounts)},
            {"recentObservations", std::move(statusObservations)}}},
        {"ioMode", state.ioMode ? Json(*state.ioMode) : Json(nullptr)},
        {"pendingIoMode", state.pendingIoMode ? Json(*state.pendingIoMode) : Json(nullptr)},
        {"preamps", std::move(preamps)},
        {"meters", std::move(meters)},
        {"pendingPreamp", state.pendingPreampValue ? Json{{"control", state.pendingPreampControl},
            {"channel", state.pendingPreampChannel}, {"value", *state.pendingPreampValue}} : Json(nullptr)},
        {"monitoring", {{"phaseInvertLeft", optionalBool(state.monitoring.phaseInvertLeft)},
            {"mono", optionalBool(state.monitoring.mono)}, {"dim", optionalBool(state.monitoring.dim)},
            {"cut", optionalBool(state.monitoring.cut)}, {"alt", optionalBool(state.monitoring.alt)},
            {"altSpeakerEnabled", optionalBool(state.monitoring.altSpeakerEnabled)}}},
        {"pendingMonitor", state.pendingMonitorValue ? Json{{"control", state.pendingMonitorControl},
            {"value", *state.pendingMonitorValue}} : Json(nullptr)},
        {"headphoneBusModes", Json::array({
            Json{{"bus", "headphoneA"}, {"monoLastSent", optionalBool(state.headphoneBusModes[0].monoLastSent)},
            {"cutLastSent", optionalBool(state.headphoneBusModes[0].cutLastSent)},
            {"followMixLastSent", optionalBool(state.headphoneBusModes[0].followMixLastSent)}},
            Json{{"bus", "headphoneB"}, {"monoLastSent", optionalBool(state.headphoneBusModes[1].monoLastSent)},
            {"cutLastSent", optionalBool(state.headphoneBusModes[1].cutLastSent)},
            {"followMixLastSent", optionalBool(state.headphoneBusModes[1].followMixLastSent)}}})},
        {"pendingHeadphoneBusMode", state.pendingHeadphoneBusMode ? Json{
            {"bus", state.pendingHeadphoneBusMode->bus}, {"mode", state.pendingHeadphoneBusMode->mode},
            {"value", state.pendingHeadphoneBusMode->value}} : Json(nullptr)},
        {"mixerStrips", std::move(mixerStrips)},
        {"mixerMatrixLastSent", std::move(mixerMatrixLastSent)},
        {"pendingMixerStrip", state.pendingMixerStripChannel == 0 ? Json(nullptr) : Json(state.pendingMixerStripChannel)},
        {"mixerStripSendsLastSentDb", std::move(mixerStripSends)},
        {"mixerStripSends", std::move(mixerStripSendTargets)},
        {"pendingMixerStripSend", state.pendingMixerStripSendDb ? Json{{"strip", state.pendingMixerStripSendStrip},
            {"bus", state.pendingMixerStripSendBus}, {"valueDb", *state.pendingMixerStripSendDb}} : Json(nullptr)},
        {"analogInputLevelLastSentDb", meterArray(state.analogInputLevelLastSentDb)},
        {"pendingAnalogInputLevel", state.pendingAnalogInputLevelDb ? Json{{"channel", state.pendingAnalogInputLevelChannel},
            {"valueDb", *state.pendingAnalogInputLevelDb}} : Json(nullptr)},
        {"analogInputSendsLastSentDb", std::move(analogInputSends)},
        {"pendingAnalogInputSend", state.pendingAnalogInputSendDb ? Json{{"channel", state.pendingAnalogInputSendChannel},
            {"bus", state.pendingAnalogInputSendBus}, {"valueDb", *state.pendingAnalogInputSendDb}} : Json(nullptr)},
        {"busMasterLevels", std::move(busMasterLevels)},
        {"pendingBusMaster", state.pendingBusMasterDb ? Json{{"bus", state.pendingBusMaster}, {"valueDb", *state.pendingBusMasterDb}} : Json(nullptr)},
        {"loopbackSourceLastSent", state.loopbackSourceLastSent ? Json(*state.loopbackSourceLastSent) : Json(nullptr)},
        {"pendingLoopbackSource", state.pendingLoopbackSource ? Json(*state.pendingLoopbackSource) : Json(nullptr)},
        {"userButtonAssignmentsLastSent", std::move(userButtonAssignments)},
        {"pendingUserButtonAssignment", state.pendingUserButtonFunction ? Json{{"button", *state.pendingUserButton},
            {"function", *state.pendingUserButtonFunction}} : Json(nullptr)},
        {"error", state.error.empty() ? Json(nullptr) : Json(state.error)}};
    };
    server.Get("/api/v1/devices/ssl12", [&ssl12, ssl12Json](const httplib::Request& request, httplib::Response& response) {
        response.set_content(ssl12Json().dump(), "application/json; charset=utf-8");
    });
    server.Put("/api/v1/devices/ssl12", [&ssl12, ssl12Json](const httplib::Request& request, httplib::Response& response) {
        try {
        const auto body = Json::parse(request.body);
        if (!body.is_object()) {
            response.status = 400;
            response.set_content(Json{{"code", "INVALID_SSL12_CONTROL"}, {"message", "Expected an SSL 12 control object"}}.dump(), "application/json; charset=utf-8");
            return;
        }
        if (body.size() == 1 && body.contains("enabled") && body["enabled"].is_boolean()) {
            std::string error;
            if (!ssl12.SetEnabled(body["enabled"].get<bool>(), error)) {
            response.status = 503;
            response.set_content(Json{{"code", "SSL12_UNAVAILABLE"}, {"message", error}}.dump(), "application/json; charset=utf-8");
            return;
            }
            response.status = 202;
            response.set_content(ssl12Json().dump(), "application/json; charset=utf-8");
            return;
        }
        const auto deviceState = ssl12.Snapshot();
        if (!deviceState.available) {
            response.status = 503;
            response.set_content(Json{{"code", "SSL12_UNAVAILABLE"}, {"message", deviceState.error}}.dump(), "application/json; charset=utf-8");
            return;
        }
        std::string error;
        bool accepted = false;
        if (body.size() == 1 && body.contains("ioMode") && body["ioMode"].is_boolean()) {
            accepted = ssl12.SetIoMode(body["ioMode"].get<bool>(), error);
        } else if (body.size() == 1 && body.contains("loopbackSource") && body["loopbackSource"].is_number_integer()) {
            const auto source = body["loopbackSource"].get<std::int64_t>();
            if (source < 0 || source > 8) {
            response.status = 400;
            response.set_content(Json{{"code", "INVALID_SSL12_CONTROL"}, {"message", "Loopback source must be 0–8"}}.dump(), "application/json; charset=utf-8");
            return;
            }
            accepted = ssl12.SetLoopbackSource(static_cast<std::uint16_t>(source), error);
        } else if (body.size() == 3 && body.contains("bus") && body["bus"].is_string() &&
            body.contains("mode") && body["mode"].is_string() && body.contains("value") && body["value"].is_boolean()) {
            const auto bus = body["bus"].get<std::string>();
            const auto mode = body["mode"].get<std::string>();
            if ((bus != "headphoneA" && bus != "headphoneB") ||
            (mode != "mono" && mode != "cut" && mode != "follow")) {
            response.status = 400;
            response.set_content(Json{{"code", "INVALID_SSL12_CONTROL"},
                {"message", "Headphone bus mode requires headphoneA/headphoneB and mono/cut/follow"}}.dump(),
                "application/json; charset=utf-8");
            return;
            }
            accepted = ssl12.SetHeadphoneBusMode(bus, mode, body["value"].get<bool>(), error);
        } else if (body.size() == 2 && body.contains("button") && body["button"].is_number_integer() &&
            body.contains("function") && body["function"].is_number_integer()) {
            const auto button = body["button"].get<std::int64_t>();
            const auto function = body["function"].get<std::int64_t>();
            if (button < 1 || button > 3 || function < 0 || function > 5) {
            response.status = 400;
            response.set_content(Json{{"code", "INVALID_SSL12_CONTROL"}, {"message", "User button must be 1–3 and function must be one of the six verified assignments"}}.dump(), "application/json; charset=utf-8");
            return;
            }
            accepted = ssl12.SetUserButtonAssignment(static_cast<std::uint8_t>(button - 1),
            static_cast<std::uint16_t>(function), error);
        } else if (body.size() == 3 && body.contains("control") && body["control"].is_string() &&
            body.contains("channel") && body["channel"].is_number_integer() &&
            body.contains("value") && body["value"].is_boolean()) {
            const auto channel = body["channel"].get<std::int64_t>();
            const auto control = body["control"].get<std::string>();
            if (channel < 1 || channel > 4 ||
            (control != "phantom" && control != "highPass" && control != "lineInstrument" && control != "polarity") ||
            (control == "lineInstrument" && channel < 3)) {
            response.status = 400;
            response.set_content(Json{{"code", "INVALID_SSL12_CONTROL"}, {"message", "Unsupported preamp control or channel"}}.dump(), "application/json; charset=utf-8");
            return;
            }
            accepted = ssl12.SetPreampControl(static_cast<std::uint8_t>(channel), control, body["value"].get<bool>(), error);
        } else if (body.size() == 5 && body.contains("strip") && body["strip"].is_number_integer() &&
            body.contains("faderDb") && (body["faderDb"].is_number() || body["faderDb"].is_null()) &&
            body.contains("pan") && body["pan"].is_number() && body.contains("mute") && body["mute"].is_boolean() &&
            body.contains("solo") && body["solo"].is_boolean()) {
            const auto strip = body["strip"].get<std::int64_t>();
            const auto faderDb = body["faderDb"].is_null() ? std::optional<double>{} :
            std::optional<double>{body["faderDb"].get<double>()};
            const auto pan = body["pan"].get<double>();
            if (strip < 1 || strip > 8 || (faderDb && (!std::isfinite(*faderDb) || *faderDb < -85.0 || *faderDb > 12.0)) ||
            !std::isfinite(pan) || pan < -100.0 || pan > 100.0) {
            response.status = 400;
            response.set_content(Json{{"code", "INVALID_SSL12_CONTROL"}, {"message", "Mixer strip must be 1–8; fader must be null or -85..+12 dB and pan -100..+100"}}.dump(), "application/json; charset=utf-8");
            return;
            }
            accepted = ssl12.SetMixerStrip(static_cast<std::uint8_t>(strip),
            ssl12::MixerStripState{faderDb, pan, body["mute"].get<bool>(), body["solo"].get<bool>()}, error);
        } else if (body.size() == 2 && body.contains("control") && body["control"].is_string() &&
            body.contains("value") && body["value"].is_boolean()) {
            const auto control = body["control"].get<std::string>();
            if (control != "phaseInvertLeft" && control != "mono" && control != "dim" &&
            control != "cut" && control != "alt" && control != "altSpeakerEnabled") {
            response.status = 400;
            response.set_content(Json{{"code", "INVALID_SSL12_CONTROL"}, {"message", "Unsupported monitor control"}}.dump(), "application/json; charset=utf-8");
            return;
            }
            if (control == "alt" && body["value"].get<bool>() && deviceState.monitoring.altSpeakerEnabled != true) {
            response.status = 409;
            response.set_content(Json{{"code", "SSL12_PRECONDITION"}, {"message", "Enable the ALT speaker output before selecting it"}}.dump(), "application/json; charset=utf-8");
            return;
            }
            accepted = ssl12.SetMonitorControl(control, body["value"].get<bool>(), error);
        } else if (body.size() == 2 && body.contains("bus") && body["bus"].is_string() &&
            body.contains("valueDb") && body["valueDb"].is_number()) {
            const auto bus = body["bus"].get<std::string>();
            if (bus != "monitor" && bus != "line34" && bus != "headphoneA" && bus != "headphoneB") {
            response.status = 400;
            response.set_content(Json{{"code", "INVALID_SSL12_CONTROL"}, {"message", "Unsupported output bus"}}.dump(), "application/json; charset=utf-8");
            return;
            }
            const auto valueDb = body["valueDb"].get<double>();
            if (!std::isfinite(valueDb) || valueDb < -85.0 || valueDb > 12.0) {
            response.status = 400;
            response.set_content(Json{{"code", "INVALID_SSL12_CONTROL"}, {"message", "Bus level must be between -85 and +12 dB"}}.dump(), "application/json; charset=utf-8");
            return;
            }
            accepted = ssl12.SetBusMasterLevel(bus, valueDb, error);
        } else if (body.size() == 3 && body.contains("strip") && body["strip"].is_number_integer() &&
            body.contains("bus") && body["bus"].is_string() && body.contains("valueDb") && body["valueDb"].is_number()) {
            const auto strip = body["strip"].get<std::int64_t>();
            const auto bus = body["bus"].get<std::string>();
            const auto valueDb = body["valueDb"].get<double>();
            if (strip < 1 || strip > 8 || (bus != "line34" && bus != "headphoneA" && bus != "headphoneB") ||
            !std::isfinite(valueDb) || valueDb < -85.0 || valueDb > 12.0) {
            response.status = 400;
            response.set_content(Json{{"code", "INVALID_SSL12_CONTROL"}, {"message", "Mixer send requires strip 1–8, a known output bus and a level between -85 and +12 dB"}}.dump(), "application/json; charset=utf-8");
            return;
            }
            accepted = ssl12.SetMixerStripSend(static_cast<std::uint8_t>(strip), bus, valueDb, error);
        } else if (body.size() == 1 && body.contains("directRoute") && body["directRoute"].is_object() &&
            body["directRoute"].size() == 2 && body["directRoute"].contains("strip") &&
            body["directRoute"]["strip"].is_number_integer() && body["directRoute"].contains("enabled") &&
            body["directRoute"]["enabled"].is_boolean()) {
            const auto strip = body["directRoute"]["strip"].get<std::int64_t>();
            if (strip < 5 || strip > 8) {
            response.status = 400;
            response.set_content(Json{{"code", "INVALID_SSL12_CONTROL"}, {"message", "Direct routing requires Playback strip 5–8"}}.dump(), "application/json; charset=utf-8");
            return;
            }
            accepted = ssl12.SetDirectRoute(static_cast<std::uint8_t>(strip),
            body["directRoute"]["enabled"].get<bool>(), error);
        } else if (body.size() == 2 && body.contains("channel") && body["channel"].is_number_integer() &&
            body.contains("valueDb") && body["valueDb"].is_number()) {
            const auto channel = body["channel"].get<std::int64_t>();
            const auto valueDb = body["valueDb"].get<double>();
            if (channel < 1 || channel > 4 || !std::isfinite(valueDb) || valueDb < -85.0 || valueDb > 12.0) {
            response.status = 400;
            response.set_content(Json{{"code", "INVALID_SSL12_CONTROL"}, {"message", "Analog input mix level requires channel 1–4 and a level between -85 and +12 dB"}}.dump(), "application/json; charset=utf-8");
            return;
            }
            accepted = ssl12.SetAnalogInputLevel(static_cast<std::uint8_t>(channel), valueDb, error);
        } else if (body.size() == 3 && body.contains("channel") && body["channel"].is_number_integer() &&
            body.contains("bus") && body["bus"].is_string() && body.contains("valueDb") && body["valueDb"].is_number()) {
            const auto channel = body["channel"].get<std::int64_t>();
            const auto bus = body["bus"].get<std::string>();
            const auto valueDb = body["valueDb"].get<double>();
            if (channel < 1 || channel > 4 || (bus != "line34" && bus != "headphoneA" && bus != "headphoneB") ||
            !std::isfinite(valueDb) || valueDb < -85.0 || valueDb > 12.0) {
            response.status = 400;
            response.set_content(Json{{"code", "INVALID_SSL12_CONTROL"}, {"message", "Input send requires channel 1–4, a known output bus and a level between -85 and +12 dB"}}.dump(), "application/json; charset=utf-8");
            return;
            }
            accepted = ssl12.SetAnalogInputSend(static_cast<std::uint8_t>(channel), bus, valueDb, error);
        } else {
            response.status = 400;
            response.set_content(Json{{"code", "INVALID_SSL12_CONTROL"}, {"message", "Expected ioMode or a validated SSL 12 control and value"}}.dump(), "application/json; charset=utf-8");
            return;
        }
        if (!accepted) {
            const bool busy = error.find("already in progress") != std::string::npos;
            response.status = busy ? 409 : 503;
            response.set_content(Json{{"code", busy ? "SSL12_BUSY" : "SSL12_UNAVAILABLE"}, {"message", error}}.dump(), "application/json; charset=utf-8");
            return;
        }
        response.status = 202;
        response.set_content(ssl12Json().dump(), "application/json; charset=utf-8");
        } catch (const Json::exception&) {
        response.status = 400;
        response.set_content(Json{{"code", "INVALID_SSL12_CONTROL"}, {"message", "Request body is not valid JSON"}}.dump(), "application/json; charset=utf-8");
        }
    });
}
