#pragma once
// HTTP and WebSocket over WinHTTP. Used by control.h; not a public interface.
#include <windows.h>
#include <winhttp.h>
#include <timoxvasio/detail/reply.h>
#include <chrono>
#include <stdexcept>
#include <string>
namespace timoxvasio::detail {
struct Internet {
    HINTERNET h=nullptr;
    Internet()=default;
    explicit Internet(HINTERNET value):h(value){if(!h)throw std::runtime_error("WinHTTP open failed");}
    ~Internet(){if(h)WinHttpCloseHandle(h);}
    Internet(const Internet&)=delete;
    Internet& operator=(const Internet&)=delete;
};
class Transport {
    Internet session, connection, socket;
    static void configure(HINTERNET request) {
        DWORD policy = WINHTTP_OPTION_REDIRECT_POLICY_NEVER;
        if (!WinHttpSetOption(request,WINHTTP_OPTION_REDIRECT_POLICY,&policy,sizeof(policy)) ||
            !WinHttpSetTimeouts(request,3000,3000,5000,20000))
            throw std::runtime_error("Cannot configure loopback request");
    }
    void connect() {
        Internet request(WinHttpOpenRequest(connection.h,L"GET",L"/api/v1/ws?events=",nullptr,
            WINHTTP_NO_REFERER,WINHTTP_DEFAULT_ACCEPT_TYPES,0));
        configure(request.h);
        if(!WinHttpSetOption(request.h,WINHTTP_OPTION_UPGRADE_TO_WEB_SOCKET,nullptr,0) ||
            !WinHttpSendRequest(request.h,L"Sec-WebSocket-Protocol: vasio.api.v1\r\n",DWORD(-1),nullptr,0,0,0) ||
            !WinHttpReceiveResponse(request.h,nullptr))throw std::runtime_error("WebSocket upgrade failed");
        socket.h=WinHttpWebSocketCompleteUpgrade(request.h,0);
        if(!socket.h)throw std::runtime_error("WebSocket upgrade refused");
    }
public:
    explicit Transport(unsigned short port):session(WinHttpOpen(L"TimoxVasioClient/1.4",WINHTTP_ACCESS_TYPE_NO_PROXY,
        WINHTTP_NO_PROXY_NAME,WINHTTP_NO_PROXY_BYPASS,0)),
        connection(WinHttpConnect(session.h,L"127.0.0.1",static_cast<INTERNET_PORT>(port),0)) {}
    // GET without a body, PUT with one. The path is ASCII and already percent-encoded.
    Reply request(const std::string& path, const std::string* data) {
        const std::wstring wide(path.begin(),path.end());
        const auto length = data ? static_cast<DWORD>(data->size()) : 0;
        Internet request(WinHttpOpenRequest(connection.h,data ? L"PUT" : L"GET",wide.c_str(),nullptr,
            WINHTTP_NO_REFERER,WINHTTP_DEFAULT_ACCEPT_TYPES,WINHTTP_FLAG_ESCAPE_DISABLE_QUERY));
        configure(request.h);
        if(!WinHttpSendRequest(request.h,data ? L"Content-Type: application/json" : nullptr,
                data ? static_cast<DWORD>(-1) : 0, data ? const_cast<char*>(data->data()) : nullptr,length,length,0) ||
            !WinHttpReceiveResponse(request.h,nullptr))throw std::runtime_error(unavailable);
        DWORD status=0,size=sizeof(status);
        if(!WinHttpQueryHeaders(request.h,WINHTTP_QUERY_STATUS_CODE|WINHTTP_QUERY_FLAG_NUMBER,
            nullptr,&status,&size,nullptr))throw std::runtime_error("Missing engine HTTP status");
        std::string body;
        char buffer[8192];DWORD n=0;
        do { if(!WinHttpReadData(request.h,buffer,sizeof(buffer),&n))throw std::runtime_error("HTTP read failed");
            body.append(buffer,n);if(body.size()>maxMessage)throw std::runtime_error("HTTP state exceeds bound");
        }while(n);
        return {static_cast<int>(status),std::move(body)};
    }
    void send(const std::string& text) {
        if (!socket.h) connect();
        if (WinHttpWebSocketSend(socket.h,WINHTTP_WEB_SOCKET_UTF8_MESSAGE_BUFFER_TYPE,
                const_cast<char*>(text.data()),static_cast<DWORD>(text.size())) != NO_ERROR)
            throw std::runtime_error(sendFailed);
    }
    // One complete text message. The receive timeout set on the request ends a silent wait.
    bool receive(std::string& message, std::chrono::milliseconds) {
        message.clear();
        for (;;) {
            char buffer[8192]; DWORD n=0; WINHTTP_WEB_SOCKET_BUFFER_TYPE type;
            const auto err=WinHttpWebSocketReceive(socket.h,buffer,sizeof(buffer),&n,&type);
            if (err || type==WINHTTP_WEB_SOCKET_CLOSE_BUFFER_TYPE) throw std::runtime_error(responseLost);
            message.append(buffer,n);
            if (message.size()>maxMessage) throw std::runtime_error("WebSocket message exceeds bound");
            if (type==WINHTTP_WEB_SOCKET_UTF8_MESSAGE_BUFFER_TYPE) return true;
        }
    }
};
}
