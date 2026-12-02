#pragma once

#include <cstddef>
#include <cstdint>
#include <memory>
#include <string>

class Ssl12Transport {
public:
    virtual ~Ssl12Transport() = default;
    virtual bool Open(std::string& serial, std::string& error) = 0;
    virtual void Close() noexcept = 0;
    virtual bool Write(const std::uint8_t* bytes, std::size_t size, std::string& error) = 0;
    virtual bool Read(std::uint8_t* bytes, std::size_t capacity, std::size_t& size, std::string& error) = 0;
};

class D2xxSsl12Transport final : public Ssl12Transport {
public:
    D2xxSsl12Transport();
    ~D2xxSsl12Transport() override;
    D2xxSsl12Transport(const D2xxSsl12Transport&) = delete;
    D2xxSsl12Transport& operator=(const D2xxSsl12Transport&) = delete;

    bool Open(std::string& serial, std::string& error) override;
    void Close() noexcept override;
    bool Write(const std::uint8_t* bytes, std::size_t size, std::string& error) override;
    bool Read(std::uint8_t* bytes, std::size_t capacity, std::size_t& size, std::string& error) override;

private:
    struct Impl;
    std::unique_ptr<Impl> impl_;
};
