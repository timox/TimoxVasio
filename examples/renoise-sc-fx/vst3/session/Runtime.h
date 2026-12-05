#pragma once

#include <memory>
#include <string>

namespace timox::scfx {
class Runtime final {
public:
    Runtime();
    ~Runtime();
    Runtime(const Runtime&) = delete;
    Runtime& operator=(const Runtime&) = delete;

    void start(double sampleRate, const std::string& code);
    void stop();
    void evaluate(const std::string& code);
    std::string status() const;
    void setMix(float normalized) noexcept;
    void process(float* const* input, float* const* output, int frames) noexcept;

private:
    struct Impl;
    std::unique_ptr<Impl> impl_;
};
}
