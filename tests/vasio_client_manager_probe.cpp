#include "vasio_client_manager.h"
#include "iasiodrv.h"

#include <windows.h>

#include <algorithm>
#include <cstdio>
#include <string>
#include <utility>
#include <vector>

int wmain(int argc, wchar_t** argv) {
    // --linger: the host releases the driver, then its process keeps running for 3 s.
    const bool linger = argc == 6 && std::wstring(argv[5]) == L"--linger";
    // --reopen: the host releases the driver and creates it again in the same process, as a host
    // answering kAsioResetRequest may do; the second instance must announce the process's own counts.
    const bool reopen = argc == 6 && std::wstring(argv[5]) == L"--reopen";
    if (reopen && std::wstring(argv[1]) == L"--client") {
        HMODULE module = LoadLibraryW(argv[2]);
        if (!module) return 10;
        CLSID classId{0xa4d39126, 0x78cb, 0x4d89,
            {0x9e, 0x0a, 0x54, 0x49, 0x4d, 0x4f, 0x58, 0x56}};
        using GetClassObject = HRESULT (WINAPI*)(REFCLSID, REFIID, void**);
        auto getClassObject = reinterpret_cast<GetClassObject>(GetProcAddress(module, "DllGetClassObject"));
        const auto initialized = SUCCEEDED(CoInitializeEx(nullptr, COINIT_APARTMENTTHREADED));
        const auto openCounts = [&](long& inputs, long& outputs) {
            IClassFactory* factory = nullptr;
            IASIO* driver = nullptr;
            const bool ok = getClassObject &&
                SUCCEEDED(getClassObject(classId, IID_IClassFactory, reinterpret_cast<void**>(&factory))) &&
                SUCCEEDED(factory->CreateInstance(nullptr, classId, reinterpret_cast<void**>(&driver))) &&
                driver->init(nullptr) == ASIOTrue && driver->getChannels(&inputs, &outputs) == ASE_OK;
            return std::make_pair(ok, std::make_pair(driver, factory));
        };
        long inputs = 0, outputs = 0;
        auto first = openCounts(inputs, outputs);
        const bool defaults = first.first && inputs == 6 && outputs == 4;
        Sleep(1500);   // the engine imposes 3/2 on this process meanwhile
        if (first.second.first) first.second.first->Release();
        if (first.second.second) first.second.second->Release();
        Sleep(800);    // the engine sees the driver released
        auto second = openCounts(inputs, outputs);
        const bool kept = second.first && inputs == 3 && outputs == 2;
        if (second.second.first) second.second.first->Release();
        if (second.second.second) second.second.second->Release();
        if (initialized) CoUninitialize();
        FreeLibrary(module);
        if (!defaults) return 15;
        if (!kept) { std::fprintf(stderr, "reopened driver announced %ld/%ld\n", inputs, outputs); return 16; }
        return 0;
    }
    if ((argc == 5 || linger) && std::wstring(argv[1]) == L"--client" && std::wstring(argv[3]) == L"--driver") {
        const auto driverId = static_cast<std::uint32_t>(_wtoi(argv[4]));
        if (driverId != 1) return 2;
        HMODULE module = LoadLibraryW(argv[2]);
        if (!module) return 10;
        CLSID classId{0xa4d39126, 0x78cb, 0x4d89,
            {0x9e, 0x0a, 0x54, 0x49, 0x4d, 0x4f, 0x58, 0x56}};
        using GetClassObject = HRESULT (WINAPI*)(REFCLSID, REFIID, void**);
        auto getClassObject = reinterpret_cast<GetClassObject>(GetProcAddress(module, "DllGetClassObject"));
        IClassFactory* factory = nullptr;
        IASIO* driver = nullptr;
        const auto initialized = SUCCEEDED(CoInitializeEx(nullptr, COINIT_APARTMENTTHREADED));
        const bool created = getClassObject &&
            SUCCEEDED(getClassObject(classId, IID_IClassFactory, reinterpret_cast<void**>(&factory))) &&
            SUCCEEDED(factory->CreateInstance(nullptr, classId, reinterpret_cast<void**>(&driver)));
        const bool attached = created && driver->init(nullptr) == ASIOTrue;
        long minimum = 0, maximum = 0, preferred = 0, granularity = 0;
        ASIOSampleRate sampleRate = 0;
        const bool configured = attached &&
            driver->getBufferSize(&minimum, &maximum, &preferred, &granularity) == ASE_OK &&
            preferred == 512 && driver->getSampleRate(&sampleRate) == ASE_OK && sampleRate == 96000.0;
        long inputs = 0, outputs = 0;
        const bool announced = configured &&
            driver->getChannels(&inputs, &outputs) == ASE_OK && inputs == 6 && outputs == 4;
        // With no physical backend configured, verify the DLL's fallback through IASIO.
        long inputLatency = 0, outputLatency = 0;
        const bool latencies = configured &&
            driver->getLatencies(&inputLatency, &outputLatency) == ASE_OK &&
            inputLatency == preferred && outputLatency == preferred;
        std::printf("IASIO getLatencies: input %ld, output %ld, buffer %ld\n",
            inputLatency, outputLatency, preferred);
        if (announced) Sleep(linger ? 1000 : 4000);
        if (driver) driver->Release();
        if (factory) factory->Release();
        if (linger) Sleep(3000);
        if (initialized) CoUninitialize();
        FreeLibrary(module);
        if (!attached) return 12;
        if (!configured) return 13;
        if (!announced) return 14;
        if (!latencies) return 17;
        std::puts("PASS: ASIO initialization received the configured sample rate, preferred buffer size and channel counts.");
        return 0;
    }

    if (argc != 3 || std::wstring(argv[1]) != L"--dll" || std::wstring(argv[2]).empty()) {
        std::fwprintf(stderr, L"Usage: VasioClientManagerProbe --dll <VASIO DLL path>\n");
        return 2;
    }
    VasioClientManager manager;
    manager.SetDriverConfiguration(512, 96000);
    manager.SetDefaultChannels(6, 4);
    if (!manager.Start()) {
        std::fprintf(stderr, "VasioClientManager failed to start\n");
        return 1;
    }
    wchar_t executable[MAX_PATH]{};
    if (!GetModuleFileNameW(nullptr, executable, MAX_PATH)) { manager.Stop(); return 3; }
    wchar_t commandLine[3 * MAX_PATH]{};
    swprintf_s(commandLine, L"\"%s\" --client \"%s\" --driver 1", executable, argv[2]);
    STARTUPINFOW startup{};
    startup.cb = sizeof(startup);
    PROCESS_INFORMATION process{};
    if (!CreateProcessW(nullptr, commandLine, nullptr, nullptr, FALSE, 0, nullptr, nullptr,
                        &startup, &process)) {
        manager.Stop();
        std::fwprintf(stderr, L"CreateProcessW failed: %lu\n", GetLastError());
        return 4;
    }
    bool snapshotPinned = false;
    const ULONGLONG snapshotDeadline = GetTickCount64() + 4000;
    while (GetTickCount64() < snapshotDeadline && !snapshotPinned) {
        for (const auto& snapshot : manager.GetClientSnapshots()) {
            if (snapshot.info.driverId == 1 && snapshot.info.processId == process.dwProcessId &&
                snapshot.mapping && snapshot.mapping->EngineAttached()) {
                snapshotPinned = true;
                break;
            }
        }
        if (!snapshotPinned) Sleep(10);
    }
    const bool attachedInitially = snapshotPinned;
    // Per-client counts reach only the process with that PID and creation time.
    FILETIME created{}, exited{}, kernel{}, user{};
    GetProcessTimes(process.hProcess, &created, &exited, &kernel, &user);
    const auto processStart = (static_cast<std::uint64_t>(created.dwHighDateTime) << 32) | created.dwLowDateTime;
    bool clientChannels = attachedInitially &&
        !manager.SetClientChannels(process.dwProcessId, processStart + 1, 3, 2) &&
        !manager.SetClientChannels(process.dwProcessId + 4, processStart, 3, 2) &&
        manager.SetClientChannels(process.dwProcessId, processStart, 3, 2);
    for (const auto& snapshot : manager.GetClientSnapshots()) {
        if (snapshot.info.processId == process.dwProcessId)
            clientChannels = clientChannels && snapshot.mapping &&
                snapshot.mapping->AnnouncedChannels() == std::make_pair(3L, 2L);
    }
    if (snapshotPinned) {
        Sleep(800);
        snapshotPinned = false;
        for (const auto& snapshot : manager.GetClientSnapshots()) {
            if (snapshot.info.driverId != 1 || snapshot.info.processId != process.dwProcessId) continue;
            snapshotPinned = snapshot.mapping && snapshot.mapping->EngineAttached();
            break;
        }
    }
    // A second client of the same executable: identity is (pid, processStart), no instance number.
    PROCESS_INFORMATION second{};
    wchar_t secondLine[3 * MAX_PATH]{};
    wcscpy_s(secondLine, commandLine);
    bool identities = CreateProcessW(nullptr, secondLine, nullptr, nullptr, FALSE, 0, nullptr, nullptr,
                                     &startup, &second) != FALSE;
    if (identities) {
        identities = false;
        const ULONGLONG deadline = GetTickCount64() + 3000;
        while (GetTickCount64() < deadline && !identities) {
            std::vector<ClientIdentity> found;
            for (const auto& snapshot : manager.GetClientSnapshots()) {
                if (snapshot.mapping && (snapshot.info.processId == process.dwProcessId ||
                                         snapshot.info.processId == second.dwProcessId))
                    found.push_back(IdentityOf(snapshot));
            }
            identities = found.size() == 2 && !(found[0] == found[1]) &&
                found[0].processStart != 0 && found[1].processStart != 0;
            if (!identities) Sleep(10);
        }
    }
    ClientIdentity secondIdentity{second.dwProcessId, 0};
    if (second.hProcess) {
        FILETIME secondCreated{}, secondExited{}, secondKernel{}, secondUser{};
        GetProcessTimes(second.hProcess, &secondCreated, &secondExited, &secondKernel, &secondUser);
        secondIdentity.processStart =
            (static_cast<std::uint64_t>(secondCreated.dwHighDateTime) << 32) | secondCreated.dwLowDateTime;
        WaitForSingleObject(second.hProcess, 6000);
        TerminateProcess(second.hProcess, 0);
        CloseHandle(second.hThread);
        CloseHandle(second.hProcess);
    }
    const DWORD wait = WaitForSingleObject(process.hProcess, 6000);
    if (wait != WAIT_OBJECT_0) TerminateProcess(process.hProcess, 5);
    DWORD exitCode = 5;
    GetExitCodeProcess(process.hProcess, &exitCode);
    CloseHandle(process.hThread);
    CloseHandle(process.hProcess);

    // A process exit is reported as an ended client; a host that only released the driver is not,
    // until its process exits.
    std::vector<EndedVasioClient> ended;
    const auto endedContains = [&ended](const ClientIdentity& identity) {
        return std::any_of(ended.begin(), ended.end(),
            [&](const EndedVasioClient& client) { return client.identity == identity; });
    };
    const auto collectUntil = [&](auto condition) {
        const ULONGLONG deadline = GetTickCount64() + 3000;
        for (;;) {
            for (auto& client : manager.TakeEndedClients()) ended.push_back(std::move(client));
            if (condition() || GetTickCount64() > deadline) return condition();
            Sleep(10);
        }
    };
    const ClientIdentity firstIdentity{process.dwProcessId, processStart};
    bool exits = collectUntil([&] { return endedContains(firstIdentity) && endedContains(secondIdentity); });
    PROCESS_INFORMATION lingering{};
    wchar_t lingerLine[3 * MAX_PATH]{};
    swprintf_s(lingerLine, L"%s --linger", commandLine);
    bool released = CreateProcessW(nullptr, lingerLine, nullptr, nullptr, FALSE, 0, nullptr, nullptr,
                                   &startup, &lingering) != FALSE;
    if (released) {
        FILETIME lingerCreated{}, lingerExited{}, lingerKernel{}, lingerUser{};
        GetProcessTimes(lingering.hProcess, &lingerCreated, &lingerExited, &lingerKernel, &lingerUser);
        const ClientIdentity lingerIdentity{lingering.dwProcessId,
            (static_cast<std::uint64_t>(lingerCreated.dwHighDateTime) << 32) | lingerCreated.dwLowDateTime};
        const auto tracked = [&] {
            const auto snapshots = manager.GetClientSnapshots();
            return std::any_of(snapshots.begin(), snapshots.end(),
                [&](const VasioClientSnapshot& snapshot) { return IdentityOf(snapshot) == lingerIdentity; });
        };
        const bool attached = collectUntil(tracked);
        const bool removed = collectUntil([&] { return !tracked(); });
        const bool stillRunning = WaitForSingleObject(lingering.hProcess, 0) == WAIT_TIMEOUT;
        released = attached && removed && stillRunning && !endedContains(lingerIdentity);
        WaitForSingleObject(lingering.hProcess, 6000);
        exits = collectUntil([&] { return endedContains(lingerIdentity); }) && exits;
        if (!released)
            std::fprintf(stderr, "released host: attached=%d removed=%d stillRunning=%d reportedEnded=%d\n",
                attached, removed, stillRunning, endedContains(lingerIdentity));
        TerminateProcess(lingering.hProcess, 0);
        CloseHandle(lingering.hThread);
        CloseHandle(lingering.hProcess);
    }
    // The override of a process survives the host recreating the driver (new mapping, same pid).
    PROCESS_INFORMATION reopening{};
    wchar_t reopenLine[3 * MAX_PATH]{};
    swprintf_s(reopenLine, L"%s --reopen", commandLine);
    bool reopened = CreateProcessW(nullptr, reopenLine, nullptr, nullptr, FALSE, 0, nullptr, nullptr,
                                   &startup, &reopening) != FALSE;
    if (reopened) {
        FILETIME reopenCreated{}, reopenExited{}, reopenKernel{}, reopenUser{};
        GetProcessTimes(reopening.hProcess, &reopenCreated, &reopenExited, &reopenKernel, &reopenUser);
        const ClientIdentity reopenIdentity{reopening.dwProcessId,
            (static_cast<std::uint64_t>(reopenCreated.dwHighDateTime) << 32) | reopenCreated.dwLowDateTime};
        const ULONGLONG deadline = GetTickCount64() + 3000;
        bool imposed = false;
        while (!imposed && GetTickCount64() < deadline) {
            imposed = manager.SetClientChannels(reopenIdentity.pid, reopenIdentity.processStart, 3, 2);
            if (!imposed) Sleep(10);
        }
        WaitForSingleObject(reopening.hProcess, 8000);
        DWORD reopenExit = 5;
        GetExitCodeProcess(reopening.hProcess, &reopenExit);
        reopened = imposed && reopenExit == 0;
        if (!reopened) std::fprintf(stderr, "reopened host: imposed=%d exit=%lu\n", imposed, reopenExit);
        TerminateProcess(reopening.hProcess, 0);
        CloseHandle(reopening.hThread);
        CloseHandle(reopening.hProcess);
        // Forgotten once the process has ended.
        collectUntil([&] { return endedContains(reopenIdentity); });
        reopened = reopened && !manager.ClientChannels(reopenIdentity);
    }
    manager.Stop();
    if (wait != WAIT_OBJECT_0 || exitCode != 0 || !snapshotPinned || !clientChannels || !identities ||
            !exits || !released || !reopened) {
        std::fprintf(stderr, "VASIO client attachment/snapshot failed (exit=%lu, initiallyPinned=%s, pinnedAfterRescans=%s, clientChannels=%s, identities=%s, exits=%s, released=%s, reopened=%s).\n",
            exitCode, attachedInitially ? "true" : "false", snapshotPinned ? "true" : "false",
            clientChannels ? "true" : "false", identities ? "true" : "false",
            exits ? "true" : "false", released ? "true" : "false", reopened ? "true" : "false");
        return 5;
    }
    std::puts("PASS: VASIO client discovery and attachment across processes.");
    return 0;
}
