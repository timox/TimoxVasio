// SPDX-License-Identifier: GPL-3.0
#pragma once
#include <windows.h>
#include <optional>
#include <string>
#include <stdexcept>
#include <cstdio>

inline std::string consoleUtf8(const std::wstring& value){
    if(value.empty()) return {};
    if(value.size()>32768) throw std::invalid_argument("Unicode argument too long");
    const auto bytes=WideCharToMultiByte(CP_UTF8,WC_ERR_INVALID_CHARS,value.data(),int(value.size()),nullptr,0,nullptr,nullptr);
    if(bytes<1) throw std::invalid_argument("invalid Unicode");
    std::string result(bytes,0);
    if(WideCharToMultiByte(CP_UTF8,WC_ERR_INVALID_CHARS,value.data(),int(value.size()),result.data(),bytes,nullptr,nullptr)!=bytes)
        throw std::invalid_argument("UTF-8 conversion failed");
    return result;
}

struct ConsoleLine {
    std::wstring pending;
    bool discard=false;
    std::optional<std::string> character(wchar_t value){
        if(value==3 || value==26) return "stop"; // Ctrl+C / Ctrl+Z
        if(discard){if(value==L'\r') discard=false;return {};}
        if(value==L'\b') {
            if(!pending.empty()){
                const auto removed=pending.back();pending.pop_back();
                if(removed>=0xdc00 && removed<=0xdfff && !pending.empty() &&
                   pending.back()>=0xd800 && pending.back()<=0xdbff) pending.pop_back();
            }
            return {};
        }
        if(value==L'\r'){
            if(pending.empty()) return std::string{};
            auto wide=std::move(pending);pending.clear();
            auto line=consoleUtf8(wide);
            if(line.size()>4096) throw std::invalid_argument("command exceeds 4096 bytes");
            return line;
        }
        if(value>=L' '){
            if(pending.size()==4096){
                pending.clear();discard=true;
                throw std::invalid_argument("command exceeds 4096 characters; discarded until Enter");
            }
            pending+=value;
        }
        return {};
    }
};
struct ConsoleInput {
    HANDLE input=GetStdHandle(STD_INPUT_HANDLE),output=GetStdHandle(STD_OUTPUT_HANDLE);
    DWORD original=0;
    ConsoleLine line;
    ConsoleInput(){
        DWORD mode=0;
        if(!GetConsoleMode(input,&original) || !GetConsoleMode(output,&mode))
            throw std::runtime_error("an interactive Windows terminal is required");
        if(!SetConsoleMode(input,original & ~(ENABLE_LINE_INPUT|ENABLE_ECHO_INPUT|ENABLE_PROCESSED_INPUT)))
            throw std::runtime_error("cannot configure console input");
    }
    ~ConsoleInput(){
        if(!SetConsoleMode(input,original)) std::fprintf(stderr,"Console mode cleanup failed: %lu\n",GetLastError());
    }
    void echo(const wchar_t* text,DWORD length){
        DWORD written=0;
        if(!WriteConsoleW(output,text,length,&written,nullptr) || written!=length)
            throw std::runtime_error("console output unavailable");
    }
    std::optional<std::string> read(){
        INPUT_RECORD event{};DWORD count=0;
        if(!ReadConsoleInputW(input,&event,1,&count) || count!=1) throw std::runtime_error("console input unavailable");
        if(event.EventType!=KEY_EVENT || !event.Event.KeyEvent.bKeyDown) return {};
        const auto value=event.Event.KeyEvent.uChar.UnicodeChar;
        for(unsigned i=0;i<event.Event.KeyEvent.wRepeatCount;++i){
            const bool backspace=value==L'\b' && !line.pending.empty();
            auto command=line.character(value);
            if(command){echo(L"\r\n",2);return command;}
            if(backspace) echo(L"\b \b",3);
            else if(value>=L' ' && !line.discard) echo(&value,1);
        }
        return {};
    }
};
