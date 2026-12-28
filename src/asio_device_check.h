#pragma once
#include "asiosys.h"
#include "asio.h"
#include "asio_error.h"
#include <cmath>

namespace AsioDeviceCheck {
// The Windows SDK (common/asio.cpp, ASIOInit) maps a false IASIO::init
// to ASE_NotPresent. Only the driver's message can explain the refusal.
template<class Driver>
bool Initialize(Driver& driver, void* window, std::string& error) {
    if (driver.init(window) == ASIOTrue) return true;
    error = DescribeAsioFailure(driver, "init()", ASE_NotPresent) +
        " - ASIO device unavailable. Select another driver or use Software clock for application routing.";
    return false;
}

template<class Driver>
bool Channels(Driver& driver, long& inputs, long& outputs, std::string& error) {
    const auto code = driver.getChannels(&inputs, &outputs);
    if (code != ASE_OK) {
        error = DescribeAsioFailure(driver, "getChannels", code);
        if (code == ASE_NotPresent) error += " (ASIO device unavailable)";
        return false;
    }
    if (inputs < 0 || outputs < 0 || (!inputs && !outputs)) {
        error = "ASIO getChannels reported no usable I/O (" + std::to_string(inputs) +
            " inputs, " + std::to_string(outputs) + " outputs)";
        return false;
    }
    return true;
}

template<class Driver>
bool SampleRate(Driver& driver, ASIOSampleRate& rate, std::string& error) {
    const auto code = driver.getSampleRate(&rate);
    if (code != ASE_OK) {
        error = DescribeAsioFailure(driver, "getSampleRate", code);
        return false;
    }
    if (!std::isfinite(rate) || rate <= 0) {
        error = "ASIO getSampleRate reported no valid sample clock";
        return false;
    }
    return true;
}
}
