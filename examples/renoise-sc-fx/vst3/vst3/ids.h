#pragma once
#include "pluginterfaces/base/funknown.h"
#include "pluginterfaces/vst/vsttypes.h"
namespace timox::scfx {
static DECLARE_UID(ProcessorUid,0x26172619,0xF5E84164,0xA13D8BF2,0xE312411B);
static DECLARE_UID(ControllerUid,0x8AB6B724,0x7B5142ED,0xBCE51219,0x9CC301FE);
constexpr Steinberg::Vst::ParamID kWet=0;
}
