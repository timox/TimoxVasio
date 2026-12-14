#pragma once
#include "audio_clock_host.h"
#include "wasapi_backend.h"
#include <functional>

std::unique_ptr<AudioClockHost> CreateWasapiClockHost(bool exclusive, HANDLE controllerWake,
    std::function<std::unique_ptr<IWasapiBackend>()> factory = {});
