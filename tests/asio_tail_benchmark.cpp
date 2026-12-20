// CPU-only microbenchmark. Excludes ASIO drivers, scheduling and application DSP.
#include "routing_graph.h"
#include "asio_sample_conversion.h"
#include <algorithm>
#include <array>
#include <chrono>
#include <cstdio>
#include <vector>

int main() {
    using Clock = std::chrono::steady_clock;
    constexpr int frames = 256, repetitions = 100000;
    for (const int width : {2, 8}) {
        std::vector<RoutingEndpoint> endpoints;
        std::vector<AudioRoute> routes;
        std::array<std::array<float, frames>, 16> inputs{};
        std::array<std::array<float, frames>, 8> outputs{};
        std::array<std::array<std::uint8_t, frames*4>, 8> buffers{};
        std::array<const float*, 24> sources{};
        std::array<float*, 24> destinations{};
        for (int i=0; i<8; ++i) {
            endpoints.push_back({"out"+std::to_string(i), RoutingEndpointType::PhysicalOutput, 48000});
            destinations[i] = outputs[i].data();
        }
        for (int i=0; i<2*width; ++i) {
            auto id = "app"+std::to_string(i);
            endpoints.push_back({id, RoutingEndpointType::VirtualOutput, 48000});
            routes.push_back({id, id, endpoints[i%width].id, -6.0, false});
            for (int j=0; j<frames; ++j) inputs[i][j] = ((j + i) % 17 - 8) / 16.f;
            sources[i+8] = inputs[i].data();
        }
        std::string error;
        auto graph = RoutingGraph::Create(endpoints, routes, 48000, error);
        const auto encode = AsioSampleConversion::SelectEncoder(ASIOSTInt32LSB);
        if (!graph || !encode) return 1;
        std::vector<double> mix, copy, total;
        for (auto v : {&mix, &copy, &total}) v->reserve(repetitions);
        for (int i=-1000; i<repetitions; ++i) {
            for (auto& out : outputs) out.fill(0);
            auto a = Clock::now();
            graph->Process(sources.data(), destinations.data(), frames, true);
            auto b = Clock::now();
            for (int ch=0; ch<8; ++ch) encode(buffers[ch].data(), outputs[ch].data(), frames);
            auto c = Clock::now();
            if (i<0) continue;
            using Us = std::chrono::duration<double, std::micro>;
            mix.push_back(Us(b-a).count());
            copy.push_back(Us(c-b).count());
            total.push_back(Us(c-a).count());
        }
        if (outputs[0][0] >= 0 || buffers[0][3] == 0) return 2;
        std::printf("2 x %d channels, 8 physical outputs, microseconds (median, p99, max)\n", width);
        const auto print = [](const char* name, std::vector<double>& v) {
            std::sort(v.begin(),v.end());
            std::printf("%s %.3f %.3f %.3f\n",name,v[v.size()/2],v[v.size()*99/100],v.back());
        };
        print("mix", mix);
        print("encode", copy);
        print("total", total);
    }
}
