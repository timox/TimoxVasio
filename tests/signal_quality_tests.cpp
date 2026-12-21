#include "signal_quality.h"
#include "routing_graph.h"
#include <cassert>
#include <iostream>

int main() {
    for (unsigned rate : {44100u, 48000u, 96000u}) {
        SignalQuality test("q", rate, 256, 0, 1, true, true);
        std::vector<float> output(test.sent.size());
        for (unsigned i = 0; i + 371 < output.size(); ++i) {
            output[i + 371] = test.sent[i] * .5f;
            if (i >= rate && i < rate * 8)
                output[i + 371] += static_cast<float>(SignalQuality::level * .005 * std::sin(SignalQuality::tau * 2000 * i / rate));
            if (i >= rate * 9) output[i + 371] = 1.e-5f;
        }
        while (!test.Capture(test.sent.data() + test.cursor, output.data() + test.cursor, 256)) {}
        auto result = test.Analyse();
        assert(result.issue.empty() && result.delayMs && std::abs(*result.delayMs - 371000.0 / rate) < .001);
        assert(std::abs(*result.thdPercent - 1) < .001 && std::abs(*result.gainDb + 6.0206) < .001);
        assert(std::abs(*result.noiseDb + 100) < .1);
        std::fill(test.received.begin(), test.received.end(), .01f);
        assert(!test.Analyse().delayMs);
        test.received[0] = 1;
        assert(test.Analyse().clipped == 1);
    }
    std::string error;
    auto graph = RoutingGraph::Create({{"s", RoutingEndpointType::VirtualOutput, 48000},
        {"a", RoutingEndpointType::PhysicalOutput, 48000}, {"b", RoutingEndpointType::VirtualInput, 48000}},
        {{"one", "s", "a", 0, false}, {"two", "s", "b", 0, false}}, 48000, error);
    assert(graph);
    auto probe = graph->ForMeasurement(0, 1, true, false);
    float a = 0, b = 0, src = .2f, tone = .01f;
    const float* inputs[] = {&src, nullptr, nullptr, &tone};
    float* outputs[] = {nullptr, &a, &b};
    probe->Process(inputs, outputs, 1);
    assert(a == tone && b == src);
    graph->Process(inputs, outputs, 1);
    assert(a == src && b == src);
    std::cout << "Signal quality checks passed\n";
}
