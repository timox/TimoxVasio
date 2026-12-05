#include "processor.h"
#include "controller.h"
#include "public.sdk/source/main/pluginfactory_constexpr.h"
using namespace timox::scfx;
BEGIN_FACTORY_DEF("TimoxVasio","https://github.com/timox/TimoxVasio","",2)
DEF_CLASS(ProcessorUid,Steinberg::PClassInfo::kManyInstances,kVstAudioEffectClass,
          "TimoxVasio SC FX",0,"Fx|Tools","1.0.0",kVstVersionString,Processor::create,nullptr)
DEF_CLASS(ControllerUid,Steinberg::PClassInfo::kManyInstances,kVstComponentControllerClass,
          "TimoxVasio SC FX Controller",0,"","1.0.0",kVstVersionString,Controller::create,nullptr)
END_FACTORY
