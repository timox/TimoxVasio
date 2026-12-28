#include "asio_device_check.h"
#include <cstring>
#include <iostream>

struct Driver {
    const char* message = "";
    bool terminate = true;
    unsigned calls = 0;
    ASIOBool init(void*) { return ASIOFalse; }
    ASIOError code = ASE_OK;
    ASIOError getChannels(long*, long*) { return code; }
    ASIOError getSampleRate(ASIOSampleRate*) { return code; }
    void getErrorMessage(char* output) {
        ++calls;
        if (terminate) std::strcpy(output, message);
        else std::memset(output, 'x', 124);
    }
};
int main() {
    Driver driver;
    const auto empty = DescribeAsioFailure(driver, "start", -999);
    if (empty != "ASIO start failed (code -999)" || driver.calls != 1) return 1;
    driver.message = "Cannot initialize or bind UDP listener on port 8321";
    const auto detailed = DescribeAsioFailure(driver, "start", -999);
    if (detailed != empty + ": " + driver.message) return 2;
    driver.terminate = false;
    const auto bounded = DescribeAsioFailure(driver, "createBuffers", -998);
    if (bounded != "ASIO createBuffers failed (code -998): " + std::string(124, 'x')) return 3;
    Driver ssl;
    ssl.message = "No device is connected to the PC.";
    std::string error;
    if (AsioDeviceCheck::Initialize(ssl, nullptr, error) || ssl.calls != 1 ||
        error.find(ssl.message) == std::string::npos || error.find("unavailable") == std::string::npos) return 4;
    long inputs = 0, outputs = 0;
    if (AsioDeviceCheck::Channels(ssl, inputs, outputs, error)) return 5;
    outputs = 2;
    if (!AsioDeviceCheck::Channels(ssl, inputs, outputs, error)) return 6;
    ssl.code = ASE_NotPresent;
    if (AsioDeviceCheck::Channels(ssl, inputs, outputs, error) || error.find(ssl.message) == std::string::npos) return 7;
    ASIOSampleRate rate = 48000;
    ssl.code = ASE_NoClock;
    ssl.message = "Clock unavailable";
    if (AsioDeviceCheck::SampleRate(ssl, rate, error) || error.find(ssl.message) == std::string::npos) return 8;
    std::cout << "ASIO failure context, driver detail and bounded unterminated message passed\n";
}
