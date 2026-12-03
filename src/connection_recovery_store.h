#pragma once

#include "audio_configuration_store.h"

#include <nlohmann/json.hpp>
#include <windows.h>

#include <algorithm>
#include <filesystem>
#include <fstream>
#include <mutex>
#include <stdexcept>
#include <string>

class ConnectionRecoveryStore {
public:
    using Json = nlohmann::json;

    explicit ConnectionRecoveryStore(std::filesystem::path configurationPath = AudioConfigurationStore::DefaultPath())
        : path_(configurationPath.empty() ? configurationPath :
            configurationPath.parent_path() / L"connection-recovery.json") {}

    Json Read() const {
        std::lock_guard lock(mutex_);
        return publicState(load());
    }

    // Returns a conflict without modifying either the active plan or the journal.
    bool Update(const Json& request, Json& result) {
        if (!validRequest(request)) throw std::invalid_argument("Invalid connection recovery update");

        std::lock_guard lock(mutex_);
        auto state = load();
        auto& imports = state["legacyImports"];
        const bool legacy = request.contains("legacyImportId");
        if (legacy && imports.contains(request["legacyImportId"].get<std::string>())) {
            result = publicState(state);
            return true;
        }
        if (request.contains("hardwareTransfer")) {
            auto& current = state["hardwareTransfer"];
            const auto& next = request["hardwareTransfer"];
            if (current != next && current != request.value("expectedHardwareTransfer", Json(nullptr))) {
                result = publicState(state);
                return false;
            }
            current = next;
        }
        if (request.contains("appendMigrationLog")) {
            Json journal = request["appendMigrationLog"];
            for (const auto& entry : state["migrationLog"]) {
                if (journal.size() >= 100) break;
                if (std::find(journal.begin(), journal.end(), entry) == journal.end()) journal.push_back(entry);
            }
            state["migrationLog"] = std::move(journal);
        }
        if (legacy) imports[request["legacyImportId"].get<std::string>()] = true;
        save(state);
        result = publicState(state);
        return true;
    }

private:
    static constexpr std::size_t MaximumBytes = 2 * 1024 * 1024;
    const std::filesystem::path path_;
    mutable std::mutex mutex_;

    static bool validText(const Json& value, std::size_t maximum) {
        return value.is_string() && !value.get_ref<const std::string&>().empty() &&
            value.get_ref<const std::string&>().size() <= maximum;
    }

    static bool validRoutes(const Json& routes) {
        if (!routes.is_array()) return false;
        for (const auto& route : routes) {
            if (!route.is_object() || !route.contains("id") || !validText(route["id"], 1024) ||
                !route.contains("sourceEndpointId") || !validText(route["sourceEndpointId"], 1024) ||
                !route.contains("destinationEndpointId") || !validText(route["destinationEndpointId"], 1024)) return false;
        }
        return true;
    }

    static bool validPlan(const Json& plan) {
        if (plan.is_null()) return true;
        if (!plan.is_object() || !plan.contains("targetDriverId") || !validText(plan["targetDriverId"], 1024) ||
            !plan.contains("routes") || !validRoutes(plan["routes"]) ||
            (plan.contains("backupPath") && !plan["backupPath"].is_null() && !validText(plan["backupPath"], 32768))) return false;
        if (!plan.contains("previousConfiguration")) return true;
        const auto& previous = plan["previousConfiguration"];
        return previous.is_object() && previous.contains("routes") && validRoutes(previous["routes"]);
    }

    static bool validJournal(const Json& journal) {
        if (!journal.is_array() || journal.size() > 100) return false;
        for (const auto& entry : journal) {
            if (!entry.is_object() || !entry.contains("time") || !validText(entry["time"], 64) ||
                !entry.contains("message") || !validText(entry["message"], 16384)) return false;
        }
        return true;
    }

    static bool validRequest(const Json& update) {
        if (!update.is_object() || !(update.contains("hardwareTransfer") || update.contains("appendMigrationLog"))) return false;
        for (auto item = update.begin(); item != update.end(); ++item) {
            if (item.key() == "hardwareTransfer" || item.key() == "expectedHardwareTransfer") {
                if (!validPlan(*item)) return false;
            } else if (item.key() == "appendMigrationLog") {
                if (!validJournal(*item)) return false;
            } else if (item.key() == "legacyImportId") {
                if (!validText(*item, 128)) return false;
            } else {
                return false;
            }
        }
        return true;
    }

    static Json publicState(const Json& state) {
        return Json{{"hardwareTransfer", state["hardwareTransfer"]}, {"migrationLog", state["migrationLog"]}};
    }

    Json load() const {
        if (path_.empty()) throw std::runtime_error("Cannot locate the TimoxVasio connection recovery file");
        if (!std::filesystem::exists(path_))
            return Json{{"hardwareTransfer", nullptr}, {"migrationLog", Json::array()}, {"legacyImports", Json::object()}};
        if (std::filesystem::file_size(path_) > MaximumBytes)
            throw std::runtime_error("Connection recovery file exceeds the supported size");
        std::ifstream input(path_, std::ios::binary);
        if (!input) throw std::runtime_error("Unable to read the connection recovery file");
        auto state = Json::parse(input, nullptr, false);
        if (!state.is_object() || !state.contains("hardwareTransfer") || !validPlan(state["hardwareTransfer"]) ||
            !state.contains("migrationLog") || !validJournal(state["migrationLog"]) ||
            !state.contains("legacyImports") || !state["legacyImports"].is_object())
            throw std::runtime_error("The connection recovery file is malformed");
        return state;
    }

    void save(const Json& state) const {
        const auto contents = state.dump();
        if (contents.size() > MaximumBytes) throw std::runtime_error("Connection recovery data exceeds the supported size");
        if (!path_.parent_path().empty()) std::filesystem::create_directories(path_.parent_path());
        const auto temporary = path_.wstring() + L".tmp";
        const auto file = CreateFileW(temporary.c_str(), GENERIC_WRITE, 0, nullptr, CREATE_ALWAYS,
            FILE_ATTRIBUTE_NORMAL, nullptr);
        if (file == INVALID_HANDLE_VALUE) throw std::runtime_error("Unable to open the temporary connection recovery file");
        DWORD written = 0;
        const auto flushed = WriteFile(file, contents.data(), static_cast<DWORD>(contents.size()), &written, nullptr) &&
            written == contents.size() && FlushFileBuffers(file);
        CloseHandle(file);
        if (flushed && MoveFileExW(temporary.c_str(), path_.c_str(), MOVEFILE_REPLACE_EXISTING | MOVEFILE_WRITE_THROUGH)) return;
        DeleteFileW(temporary.c_str());
        throw std::runtime_error("Unable to replace the connection recovery file");
    }
};
