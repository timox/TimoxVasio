// SPDX-License-Identifier: GPL-3.0
#pragma once
#include <windows.h>
#include <array>
#include <filesystem>
#include <string>
#include <vector>

inline std::wstring QuoteManagedArgument(const std::wstring& value) {
    std::wstring result = L"\"";
    std::size_t backslashes = 0;
    for (const wchar_t character : value) {
        if (character == L'\\') { ++backslashes; continue; }
        if (character == L'"') {
            result.append(backslashes * 2 + 1, L'\\');
            result.push_back(character);
            backslashes = 0;
            continue;
        }
        result.append(backslashes, L'\\');
        backslashes = 0;
        result.push_back(character);
    }
    result.append(backslashes * 2, L'\\');
    result.push_back(L'"');
    return result;
}

// Like PROCESS_INFORMATION: ownership of these four handles transfers to the caller.
struct ManagedClientProcess {
    HANDLE process=nullptr,input=nullptr,output=nullptr,error=nullptr;
    DWORD pid=0;
};
inline bool LaunchManagedClient(const std::filesystem::path& executable,const std::wstring& arguments,
    ManagedClientProcess& result,std::string& error) {
    SECURITY_ATTRIBUTES attributes{sizeof(attributes),nullptr,TRUE};
    HANDLE childInput=nullptr,parentInput=nullptr,parentOutput=nullptr,childOutput=nullptr,parentError=nullptr,childError=nullptr;
    auto cleanup=[&]{for(auto h:{childInput,parentInput,parentOutput,childOutput,parentError,childError})if(h)CloseHandle(h);};
    auto fail=[&](const char* operation){error=std::string(operation)+" (Windows error "+std::to_string(GetLastError())+")";cleanup();return false;};
    if(!CreatePipe(&childInput,&parentInput,&attributes,0) || !CreatePipe(&parentOutput,&childOutput,&attributes,0) ||
       !CreatePipe(&parentError,&childError,&attributes,0))return fail("Create client pipes");
    for(auto h:{parentInput,parentOutput,parentError})
        if(!SetHandleInformation(h,HANDLE_FLAG_INHERIT,0))return fail("Restrict parent handles");
    SIZE_T bytes=0;
    InitializeProcThreadAttributeList(nullptr,1,0,&bytes);
    std::vector<unsigned char> storage(bytes);
    auto* list=reinterpret_cast<LPPROC_THREAD_ATTRIBUTE_LIST>(storage.data());
    if(!InitializeProcThreadAttributeList(list,1,0,&bytes))return fail("Prepare client handle inheritance");
    std::array<HANDLE,3> inherited{childInput,childOutput,childError};
    if(!UpdateProcThreadAttribute(list,0,PROC_THREAD_ATTRIBUTE_HANDLE_LIST,inherited.data(),sizeof(inherited),nullptr,nullptr)){
        const auto code=GetLastError();DeleteProcThreadAttributeList(list);SetLastError(code);return fail("Restrict child handles");
    }
    STARTUPINFOEXW startup{};
    startup.StartupInfo.cb=sizeof(startup);
    startup.StartupInfo.dwFlags=STARTF_USESTDHANDLES;
    startup.StartupInfo.hStdInput=childInput;startup.StartupInfo.hStdOutput=childOutput;startup.StartupInfo.hStdError=childError;
    startup.lpAttributeList=list;
    auto command=QuoteManagedArgument(executable.wstring())+arguments;
    PROCESS_INFORMATION process{};
    const bool created=CreateProcessW(executable.c_str(),command.data(),nullptr,nullptr,TRUE,
        EXTENDED_STARTUPINFO_PRESENT|CREATE_NO_WINDOW,nullptr,executable.parent_path().c_str(),&startup.StartupInfo,&process)!=FALSE;
    const auto code=GetLastError();
    DeleteProcThreadAttributeList(list);
    if(!created){SetLastError(code);return fail("Launch managed client");}
    CloseHandle(process.hThread);
    CloseHandle(childInput);CloseHandle(childOutput);CloseHandle(childError);
    result={process.hProcess,parentInput,parentOutput,parentError,process.dwProcessId};
    return true;
}
