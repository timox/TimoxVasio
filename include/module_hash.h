#pragma once
#include <windows.h>
#include <bcrypt.h>
#include <array>
#include <filesystem>
#include <string>
#include <vector>

inline bool hashModule(const std::filesystem::path& path, std::string& result, std::string& error) {
    BCRYPT_ALG_HANDLE algorithm = nullptr;
    BCRYPT_HASH_HANDLE hash = nullptr;
    DWORD objectBytes = 0, returned = 0, digestBytes = 0;
    std::vector<UCHAR> object;
    std::array<UCHAR, 32> digest{};
    HANDLE file = INVALID_HANDLE_VALUE;
    auto fail = [&](const char* operation, NTSTATUS status = 0) {
        error = status ? std::string(operation) + " (BCrypt status " + std::to_string(status) + ")"
                       : std::string(operation) + " (Windows error " + std::to_string(GetLastError()) + ")";
    };
    if (BCryptOpenAlgorithmProvider(&algorithm, BCRYPT_SHA256_ALGORITHM, nullptr, 0) < 0) {
        fail("Unable to initialize the module hash"); return false;
    }
    if (BCryptGetProperty(algorithm, BCRYPT_OBJECT_LENGTH,
            reinterpret_cast<PUCHAR>(&objectBytes), sizeof(objectBytes), &returned, 0) < 0 ||
        BCryptGetProperty(algorithm, BCRYPT_HASH_LENGTH,
            reinterpret_cast<PUCHAR>(&digestBytes), sizeof(digestBytes), &returned, 0) < 0 ||
        digestBytes != digest.size()) {
        error = "Unable to query the module SHA-256 parameters";
        BCryptCloseAlgorithmProvider(algorithm, 0);
        return false;
    }
    object.resize(objectBytes);
    if (BCryptCreateHash(algorithm, &hash, object.data(), objectBytes, nullptr, 0, 0) < 0) {
        error = "Unable to create the module SHA-256 hash";
        BCryptCloseAlgorithmProvider(algorithm, 0);
        return false;
    }
    file = CreateFileW(path.c_str(), GENERIC_READ, FILE_SHARE_READ, nullptr, OPEN_EXISTING,
        FILE_ATTRIBUTE_NORMAL | FILE_FLAG_SEQUENTIAL_SCAN, nullptr);
    if (file == INVALID_HANDLE_VALUE) {
        fail("Unable to open the module for verification");
        BCryptDestroyHash(hash); BCryptCloseAlgorithmProvider(algorithm, 0);
        return false;
    }
    std::array<UCHAR, 64 * 1024> buffer{};
    bool success = true;
    for (;;) {
        DWORD read = 0;
        if (!ReadFile(file, buffer.data(), static_cast<DWORD>(buffer.size()), &read, nullptr)) {
            fail("Unable to read the module for verification"); success = false; break;
        }
        if (!read) break;
        if (BCryptHashData(hash, buffer.data(), read, 0) < 0) {
            error = "Unable to hash the module"; success = false; break;
        }
    }
    if (success && BCryptFinishHash(hash, digest.data(), static_cast<ULONG>(digest.size()), 0) < 0) {
        error = "Unable to finish the module SHA-256 hash"; success = false;
    }
    CloseHandle(file);
    BCryptDestroyHash(hash);
    BCryptCloseAlgorithmProvider(algorithm, 0);
    if (!success) return false;
    // Lowercase, as the build pins TIMOX_PWAR_CLIENT_SHA256 (see CMakeLists.txt).
    static constexpr char hex[] = "0123456789abcdef";
    result.clear(); result.reserve(digest.size() * 2);
    for (const auto byte : digest) {
        result.push_back(hex[byte >> 4]); result.push_back(hex[byte & 0x0F]);
    }
    return true;
}
