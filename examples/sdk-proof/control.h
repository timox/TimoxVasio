#pragma once
#include <windows.h>
#include <winhttp.h>
#include <nlohmann/json.hpp>
#include <string>
#include <stdexcept>
namespace proof {
using Json=nlohmann::json;
struct Internet {
    HINTERNET h=nullptr;
    Internet()=default;
    explicit Internet(HINTERNET value):h(value){if(!h)throw std::runtime_error("WinHTTP open failed");}
    ~Internet(){if(h)WinHttpCloseHandle(h);}
    Internet(const Internet&)=delete;
};
class Control {
    Internet session, connection, socket;
public:
    explicit Control(unsigned port):session(WinHttpOpen(L"TimoxSdkProof/0.1",WINHTTP_ACCESS_TYPE_NO_PROXY,
        WINHTTP_NO_PROXY_NAME,WINHTTP_NO_PROXY_BYPASS,0)),
        connection(WinHttpConnect(session.h,L"127.0.0.1",static_cast<INTERNET_PORT>(port),0)) {
        WinHttpSetTimeouts(session.h,1000,1000,1000,1000);
    }
    Json state() {
        Internet request(WinHttpOpenRequest(connection.h,L"GET",L"/api/v1/state",nullptr,
            WINHTTP_NO_REFERER,WINHTTP_DEFAULT_ACCEPT_TYPES,0));
        if(!WinHttpSendRequest(request.h,WINHTTP_NO_ADDITIONAL_HEADERS,0,nullptr,0,0,0) ||
            !WinHttpReceiveResponse(request.h,nullptr))throw std::runtime_error("engine HTTP unavailable");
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
    void publish(const Json& payload) {
        Internet request(WinHttpOpenRequest(connection.h,L"GET",L"/api/v1/ws",nullptr,
            WINHTTP_NO_REFERER,WINHTTP_DEFAULT_ACCEPT_TYPES,0));
        if(!WinHttpSetOption(request.h,WINHTTP_OPTION_UPGRADE_TO_WEB_SOCKET,nullptr,0) ||
            !WinHttpSendRequest(request.h,L"Sec-WebSocket-Protocol: vasio.api.v1\r\n",DWORD(-1),nullptr,0,0,0) ||
            !WinHttpReceiveResponse(request.h,nullptr))throw std::runtime_error("WebSocket upgrade failed");
        socket.h=WinHttpWebSocketCompleteUpgrade(request.h,0);
        if(!socket.h)throw std::runtime_error("WebSocket upgrade refused");
        const auto text=Json{{"id","proof-publish"},{"command","client.routing.publish"},{"payload",payload}}.dump();
        if(WinHttpWebSocketSend(socket.h,WINHTTP_WEB_SOCKET_UTF8_MESSAGE_BUFFER_TYPE,
            const_cast<char*>(text.data()),static_cast<DWORD>(text.size()))!=NO_ERROR)
            throw std::runtime_error("publication send failed");
        std::string message;
        for(unsigned i=0;i<64;++i) {
            char buffer[8192];DWORD n=0;WINHTTP_WEB_SOCKET_BUFFER_TYPE type;
            const auto err=WinHttpWebSocketReceive(socket.h,buffer,sizeof(buffer),&n,&type);
            if(err || type==WINHTTP_WEB_SOCKET_CLOSE_BUFFER_TYPE)throw std::runtime_error("publication response failed");
            message.append(buffer,n);
            if(message.size()>16*1024*1024)throw std::runtime_error("WebSocket message exceeds bound");
            if(type!=WINHTTP_WEB_SOCKET_UTF8_MESSAGE_BUFFER_TYPE)continue;
            const auto reply=Json::parse(message);message.clear();
            if(reply.value("id","")!="proof-publish")continue;
            if(reply.contains("error") || reply.value("event","")=="error")throw std::runtime_error(reply.dump());
            // The authoritative confirmation is the HTTP snapshot, checked by the caller.
            return;
        }
        throw std::runtime_error("publication acknowledgment missing");
    }
};
}
