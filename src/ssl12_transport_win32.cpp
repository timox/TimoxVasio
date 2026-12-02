#include "ssl12_transport.h"

#include <Windows.h>

#include <array>
#include <algorithm>
#include <cstring>
#include <limits>
#include <vector>

namespace {
using FtStatus = DWORD;
using FtHandle = void*;
using FtCreateDeviceInfoListFn = FtStatus(WINAPI*)(LPDWORD);
using FtGetDeviceInfoListFn = FtStatus(WINAPI*)(void*, LPDWORD);
using FtOpenExFn = FtStatus(WINAPI*)(PVOID, DWORD, FtHandle*);
using FtCloseFn = FtStatus(WINAPI*)(FtHandle);
using FtReadFn = FtStatus(WINAPI*)(FtHandle, LPVOID, DWORD, LPDWORD);
using FtWriteFn = FtStatus(WINAPI*)(FtHandle, LPVOID, DWORD, LPDWORD);
using FtSetTimeoutsFn = FtStatus(WINAPI*)(FtHandle, ULONG, ULONG);

struct DeviceInfo {
    DWORD flags;
    DWORD type;
    DWORD id;
    DWORD location;
    char serial[16];
    char description[64];
    FtHandle handle;
};

std::string statusText(const char* operation, FtStatus status) {
    return std::string(operation) + " failed (D2XX status " + std::to_string(status) + ")";
}
}

struct D2xxSsl12Transport::Impl {
    HMODULE library = nullptr;
    FtHandle handle = nullptr;
    FtCreateDeviceInfoListFn createDeviceInfoList = nullptr;
    FtGetDeviceInfoListFn getDeviceInfoList = nullptr;
    FtOpenExFn openEx = nullptr;
    FtCloseFn closeFn = nullptr;
    FtReadFn readFn = nullptr;
    FtWriteFn writeFn = nullptr;
    FtSetTimeoutsFn setTimeouts = nullptr;

    ~Impl() {
        if (handle && closeFn) closeFn(handle);
        if (library) FreeLibrary(library);
    }
};

D2xxSsl12Transport::D2xxSsl12Transport() : impl_(std::make_unique<Impl>()) {}
D2xxSsl12Transport::~D2xxSsl12Transport() = default;

bool D2xxSsl12Transport::Open(std::string& serial, std::string& error) {
    Close();
    wchar_t systemDirectory[MAX_PATH]{};
    const auto length = GetSystemDirectoryW(systemDirectory, MAX_PATH);
    if (length == 0 || length >= MAX_PATH) { error = "Cannot locate the Windows system directory"; return false; }
    std::wstring libraryPath(systemDirectory, length);
    libraryPath += L"\\ftd2xx.dll";
    impl_->library = LoadLibraryW(libraryPath.c_str());
    if (!impl_->library) { error = "FTDI D2XX driver is not installed"; return false; }

    impl_->createDeviceInfoList = reinterpret_cast<FtCreateDeviceInfoListFn>(GetProcAddress(impl_->library, "FT_CreateDeviceInfoList"));
    impl_->getDeviceInfoList = reinterpret_cast<FtGetDeviceInfoListFn>(GetProcAddress(impl_->library, "FT_GetDeviceInfoList"));
    impl_->openEx = reinterpret_cast<FtOpenExFn>(GetProcAddress(impl_->library, "FT_OpenEx"));
    impl_->closeFn = reinterpret_cast<FtCloseFn>(GetProcAddress(impl_->library, "FT_Close"));
    impl_->readFn = reinterpret_cast<FtReadFn>(GetProcAddress(impl_->library, "FT_Read"));
    impl_->writeFn = reinterpret_cast<FtWriteFn>(GetProcAddress(impl_->library, "FT_Write"));
    impl_->setTimeouts = reinterpret_cast<FtSetTimeoutsFn>(GetProcAddress(impl_->library, "FT_SetTimeouts"));
    if (!impl_->createDeviceInfoList || !impl_->getDeviceInfoList || !impl_->openEx || !impl_->closeFn ||
        !impl_->readFn || !impl_->writeFn || !impl_->setTimeouts) {
        error = "FTDI D2XX driver is missing required functions"; Close(); return false;
    }

    DWORD count = 0;
    auto status = impl_->createDeviceInfoList(&count);
    if (status != 0) { error = statusText("FT_CreateDeviceInfoList", status); Close(); return false; }
    if (count == 0) { error = "SSL Control I/F not found"; Close(); return false; }
    std::vector<DeviceInfo> devices(count);
    status = impl_->getDeviceInfoList(devices.data(), &count);
    if (status != 0) { error = statusText("FT_GetDeviceInfoList", status); Close(); return false; }
    if (count > devices.size()) { error = "FTDI device inventory changed during enumeration"; Close(); return false; }
    for (auto& device : devices) device.serial[sizeof(device.serial) - 1] = '\0';
    const auto found = std::find_if(devices.begin(), devices.begin() + count,
        [](const DeviceInfo& info) { return info.id == 0x31e90024u && info.serial[0] != '\0'; });
    if (found == devices.begin() + count) { error = "SSL Control I/F not found"; Close(); return false; }
    status = impl_->openEx(found->serial, 1, &impl_->handle);
    if (status != 0) { error = statusText("FT_OpenEx", status); Close(); return false; }
    status = impl_->setTimeouts(impl_->handle, 100, 100);
    if (status != 0) { error = statusText("FT_SetTimeouts", status); Close(); return false; }
    serial = found->serial;
    error.clear();
    return true;
}

void D2xxSsl12Transport::Close() noexcept {
    if (impl_->handle && impl_->closeFn) impl_->closeFn(impl_->handle);
    impl_->handle = nullptr;
    if (impl_->library) FreeLibrary(impl_->library);
    impl_->library = nullptr;
}

bool D2xxSsl12Transport::Write(const std::uint8_t* bytes, std::size_t size, std::string& error) {
    if (!impl_->handle || (!bytes && size) || size > std::numeric_limits<DWORD>::max()) {
        error = "SSL D2XX transport is not open or the write is invalid"; return false;
    }
    DWORD written = 0;
    const auto status = impl_->writeFn(impl_->handle, const_cast<std::uint8_t*>(bytes), static_cast<DWORD>(size), &written);
    if (status != 0) { error = statusText("FT_Write", status); return false; }
    if (written != size) { error = "FT_Write accepted only part of the SSL control frame"; return false; }
    error.clear();
    return true;
}

bool D2xxSsl12Transport::Read(std::uint8_t* bytes, std::size_t capacity, std::size_t& size, std::string& error) {
    size = 0;
    if (!impl_->handle || !bytes || capacity == 0 || capacity > std::numeric_limits<DWORD>::max()) {
        error = "SSL D2XX transport is not open or the read is invalid"; return false;
    }
    DWORD received = 0;
    const auto status = impl_->readFn(impl_->handle, bytes, static_cast<DWORD>(capacity), &received);
    if (status != 0) { error = statusText("FT_Read", status); return false; }
    size = received;
    error.clear();
    return true;
}
