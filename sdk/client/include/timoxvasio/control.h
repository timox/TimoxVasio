#pragma once
#include <windows.h>
#include <winhttp.h>
#include <nlohmann/json.hpp>
#include <string>
#include <stdexcept>
namespace timoxvasio {
using Json=nlohmann::json;
struct Internet {
    HINTERNET h=nullptr;
    Internet()=default;
    explicit Internet(HINTERNET value):h(value){if(!h)throw std::runtime_error("WinHTTP open failed");}
    ~Internet(){if(h)WinHttpCloseHandle(h);}
    Internet(const Internet&)=delete;
    Internet& operator=(const Internet&)=delete;
};
class Control {
    Internet session, connection, socket;
    unsigned long long serial = 0;
    static void configure(HINTERNET request) {
        DWORD policy = WINHTTP_OPTION_REDIRECT_POLICY_NEVER;
        if (!WinHttpSetOption(request,WINHTTP_OPTION_REDIRECT_POLICY,&policy,sizeof(policy)) ||
            !WinHttpSetTimeouts(request,3000,3000,5000,20000))
            throw std::runtime_error("Cannot configure loopback request");
    }
public:
    explicit Control(unsigned short port = 52525):session(WinHttpOpen(L"TimoxVasioClient/1.1",WINHTTP_ACCESS_TYPE_NO_PROXY,
        WINHTTP_NO_PROXY_NAME,WINHTTP_NO_PROXY_BYPASS,0)),
        connection(WinHttpConnect(session.h,L"127.0.0.1",static_cast<INTERNET_PORT>(port),0)) {}
    Json state() {
        Internet request(WinHttpOpenRequest(connection.h,L"GET",L"/api/v1/state",nullptr,
            WINHTTP_NO_REFERER,WINHTTP_DEFAULT_ACCEPT_TYPES,0));
        configure(request.h);
        if(!WinHttpSendRequest(request.h,WINHTTP_NO_ADDITIONAL_HEADERS,0,nullptr,0,0,0) ||
            !WinHttpReceiveResponse(request.h,nullptr))throw std::runtime_error("Engine unavailable. Start TimoxVasio and check the local API port.");
        DWORD status=0,size=sizeof(status);
        if(!WinHttpQueryHeaders(request.h,WINHTTP_QUERY_STATUS_CODE|WINHTTP_QUERY_FLAG_NUMBER,
            nullptr,&status,&size,nullptr) || status!=200)throw std::runtime_error("engine HTTP status is not 200");
        std::string body;
        char buffer[8192];DWORD n=0;
        do { if(!WinHttpReadData(request.h,buffer,sizeof(buffer),&n))throw std::runtime_error("HTTP read failed");
            body.append(buffer,n);if(body.size()>16*1024*1024)throw std::runtime_error("HTTP state exceeds bound");
        }while(n);
        auto result=Json::parse(body);
        if(result.value("apiVersion","")!="2.0")throw std::runtime_error("API 2.0 required");
        return result;
    }
    // Keep a publication socket open for the lifetime of the publishing client.
    void publish(const Json& payload) { command("client.routing.publish", payload); }

    Json testOutput(const std::string& driverId) {
        const auto result = command("wasapi.output.test", {{"driverId",driverId}});
        if (result.value("driverId","") != driverId) throw std::runtime_error("Unexpected playback device");
        return result;
    }
    Json apply(const Json& configuration) { return command("configuration.apply", configuration); }

    // Synchronous control operations only. Use one Control per thread.
    Json command(const std::string& name, const Json& payload = nullptr) {
        if (!socket.h) connect();
        const auto id = "sdk-" + std::to_string(++serial);
        Json envelope{{"id",id},{"command",name}};
        if (!payload.is_null()) envelope["payload"] = payload;
        auto text = envelope.dump();
        if (text.size() > 16*1024*1024) throw std::runtime_error("Command too large");
        if (WinHttpWebSocketSend(socket.h,WINHTTP_WEB_SOCKET_UTF8_MESSAGE_BUFFER_TYPE,
                text.data(),static_cast<DWORD>(text.size())) != NO_ERROR)
            throw std::runtime_error("Command send failed. Check engine state before retrying.");
        std::string message;
        const auto deadline = GetTickCount64() + 20000;
        while (GetTickCount64() < deadline) {
            char buffer[8192]; DWORD n=0; WINHTTP_WEB_SOCKET_BUFFER_TYPE type;
            const auto err=WinHttpWebSocketReceive(socket.h,buffer,sizeof(buffer),&n,&type);
            if (err || type==WINHTTP_WEB_SOCKET_CLOSE_BUFFER_TYPE)
                throw std::runtime_error("Command response lost. Check engine state before retrying.");
            message.append(buffer,n);
            if (message.size()>16*1024*1024) throw std::runtime_error("WebSocket message exceeds bound");
            if (type!=WINHTTP_WEB_SOCKET_UTF8_MESSAGE_BUFFER_TYPE) continue;
            const auto reply=Json::parse(message);
            message.clear();
            if (reply.value("id","")!=id) continue; // asynchronous event
            if (!reply.value("success",false)) {
                const auto& error = reply.at("error");
                throw std::runtime_error(error.value("code","ERROR") + ": " + error.value("message","Command failed"));
            }
            return reply.at("result");
        }
        throw std::runtime_error("Command timed out. Check engine state before retrying.");
    }
private:
    void connect() {
        Internet request(WinHttpOpenRequest(connection.h,L"GET",L"/api/v1/ws",nullptr,
            WINHTTP_NO_REFERER,WINHTTP_DEFAULT_ACCEPT_TYPES,0));
        configure(request.h);
        if(!WinHttpSetOption(request.h,WINHTTP_OPTION_UPGRADE_TO_WEB_SOCKET,nullptr,0) ||
            !WinHttpSendRequest(request.h,L"Sec-WebSocket-Protocol: vasio.api.v1\r\n",DWORD(-1),nullptr,0,0,0) ||
            !WinHttpReceiveResponse(request.h,nullptr))throw std::runtime_error("WebSocket upgrade failed");
        socket.h=WinHttpWebSocketCompleteUpgrade(request.h,0);
        if(!socket.h)throw std::runtime_error("WebSocket upgrade refused");
    }
};
} // namespace timoxvasio
