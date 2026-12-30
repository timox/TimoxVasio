LINK ?= /tmp/link
PIN := $(shell awk '/GIT_TAG/{print $$2}' ../cmake/MidiLink.cmake)
CPPFLAGS += -I../vendor -I$(LINK)/include -I$(LINK)/modules/asio-standalone/include -DLINK_PLATFORM_UNIX=1 -DLINK_PLATFORM_LINUX=1
CXXFLAGS += -std=c++17 -O2 -pthread
LDLIBS += -latomic
.PHONY: check-sdk
check-sdk:
	test "$$(git -C $(LINK) rev-parse HEAD)" = "$(PIN)"
	test "$$(git -C $(LINK) submodule status modules/asio-standalone | cut -c1)" = " "
timox-link: relay.cpp audio.h console.h pipewire_time.h ../include/link_timeline_observation.h ../src/drift_resampler.cpp ../src/drift_resampler.h | check-sdk
	$(CXX) $(CPPFLAGS) $(CXXFLAGS) $< ../src/drift_resampler.cpp -o $@ $$(pkg-config --cflags --libs libpipewire-0.3) $(LDLIBS)
.DEFAULT_GOAL := timox-link
probe: probe.cpp | check-sdk

metadata-probe: metadata_probe.cpp | check-sdk
	$(CXX) $(CPPFLAGS) $(CXXFLAGS) $< -o $@ $(LDLIBS)

.PHONY: check-timing
check-timing: timing_tests.cpp ../src/audio_timebase.cpp ../src/drift_resampler.cpp | check-sdk
	$(CXX) $(CPPFLAGS) $(CXXFLAGS) -I../include $^ -o "$(TEST_BIN)" $$(pkg-config --cflags --libs libpipewire-0.3) $(LDLIBS)
	"$(TEST_BIN)"
	$(CXX) $(CPPFLAGS) $(CXXFLAGS) console_tests.cpp -o "$(TEST_BIN)-console"
	"$(TEST_BIN)-console"
TEST_BIN ?= ./timing-tests
