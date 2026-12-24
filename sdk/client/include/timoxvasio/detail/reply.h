#pragma once
#include <cstddef>
#include <string>
namespace timoxvasio::detail {
constexpr std::size_t maxMessage = 16*1024*1024;
struct Reply { int status = 0; std::string body; };
constexpr const char* unavailable = "Engine unavailable. Start TimoxVasio and check the local API port.";
constexpr const char* responseLost = "Command response lost. Check engine state before retrying.";
constexpr const char* sendFailed = "Command send failed. Check engine state before retrying.";
}
