// SPDX-License-Identifier: GPL-3.0
#pragma once
#include "managed_client_process.h"
#include <nlohmann/json.hpp>
#include <condition_variable>
#include <functional>
#include <mutex>
#include <thread>

class LinkAudioHost final {
public:
    using Json=nlohmann::json;
    LinkAudioHost(std::filesystem::path executable,std::string sha256);
    ~LinkAudioHost();
    LinkAudioHost(const LinkAudioHost&)=delete;
    LinkAudioHost& operator=(const LinkAudioHost&)=delete;
    Json Request(const Json& command);
    Json Snapshot() const;
    void Shutdown();
    void SetChangeListener(std::function<void()> changed);
    void SetLogger(std::function<void(bool,const std::string&)> logger);
private:
    void observe(const Json& status);
    void line(const std::string& text);
    void read(HANDLE pipe,bool diagnostic);
    void exited();
    void changed();
    void failure(const std::string& message);
    void release();
    std::filesystem::path executable_;
    std::string sha256_;
    mutable std::mutex state_;
    std::mutex operation_;
    std::condition_variable answered_;
    ManagedClientProcess process_;
    std::thread output_,error_,exit_;
    std::function<void()> changed_;
    std::function<void(bool,const std::string&)> logger_;
    Json observation_={{"audio",nullptr},{"session",nullptr},{"peers",0},{"channelProviders",Json::object()},{"error",nullptr}};
    std::uint64_t revision_=0;
    std::string pending_,refusal_;
    bool complete_=false,closed_=true,closing_=false,broken_=false;
};
