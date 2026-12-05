#pragma once
#include "../dsp/Preset.h"
#include "public.sdk/source/vst/vsteditcontroller.h"
namespace timox::scfx {
class Controller final : public Steinberg::Vst::EditController {
public:
    Preset preset;
    std::string status;
    static Steinberg::FUnknown* create(void*) {return static_cast<Steinberg::Vst::IEditController*>(new Controller);}
    Steinberg::tresult PLUGIN_API initialize(Steinberg::FUnknown*) override;
    Steinberg::tresult PLUGIN_API setComponentState(Steinberg::IBStream*) override;
    Steinberg::IPlugView* PLUGIN_API createView(Steinberg::FIDString) override;
    Steinberg::tresult receiveText(const Steinberg::char8* text) override {status=text; return Steinberg::kResultOk;}
    void command(const char*);
};
}
