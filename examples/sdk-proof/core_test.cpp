#include "core.h"
#include "trace.h"
#include <cstdio>
#include <stdexcept>
#include <thread>
using namespace proof;
void require(bool ok) { if (!ok) throw std::runtime_error("proof core assertion"); }
int main() try {
    AudioTrace trace;
    for(unsigned i=0;i<1000;++i)trace.observe(signal(i),i+256);
    require(trace.valid==1000 && trace.errors==0 && trace.gaps==0 && trace.minDelay==256 && trace.maxDelay==256);
    trace.observe(signal(1002),1258);require(trace.gaps==2);
    trace.observe(signal(1002),1258);require(trace.errors==1);
    auto inverted=signal(1003);std::swap(inverted.left,inverted.right);trace.observe(inverted,1259);require(trace.errors==2);
    trace.observe({std::nanf(""),0},1260);require(trace.errors==3);
    AudioTrace wrap;wrap.observe(signal(kSignalPeriod-1),kSignalPeriod+99);wrap.observe(signal(kSignalPeriod),kSignalPeriod+100);
    require(wrap.errors==0 && wrap.gaps==0);
    AudioTrace dropout;dropout.observe(signal(0),100);dropout.observe({},101);
    require(dropout.interiorSilenceFrames==0); // Trailing silence is expected while draining.
    dropout.observe(signal(1),102);require(dropout.interiorSilenceFrames==1);
    MidiTrace midi;
    for(unsigned i=0;i<kMidiMessages;++i)midi.observe(midiMessage(i),1000000000LL+i*kMidiSpacingNs);
    require(midi.received==kMidiMessages && midi.errors==0 && midi.clockTicks==48);
    require(midi.maxClockIntervalNs==kMidiSpacingNs && midi.minClockIntervalNs==kMidiSpacingNs);
    midi.observe(0x20ffffff,0);require(midi.errors==1);
    Queue<unsigned, 8> q;
    unsigned value = 99;
    require(!q.pop(value));
    for (unsigned i=0;i<8;++i) require(q.push(i));
    require(!q.push(9));
    for (unsigned i=0;i<8;++i) { require(q.pop(value)); require(value==i); }
    require(!q.pop(value));
    std::thread producer([&] { for (unsigned i=0;i<100000;++i) while(!q.push(i)) {} });
    for (unsigned i=0;i<100000;++i) { while(!q.pop(value)) {} require(value==i); }
    producer.join();
    std::puts("proof core: audio sequence/loss/channel errors, MIDI bytes/timing, queue order/saturation passed");
    return 0;
} catch (const std::exception& e) { std::fprintf(stderr,"%s\n",e.what()); return 1; }
