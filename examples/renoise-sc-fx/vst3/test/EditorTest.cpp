#include "../vst3/ids.h"
#include "pluginterfaces/base/ipluginbase.h"
#include "pluginterfaces/vst/ivsteditcontroller.h"
#include "pluginterfaces/gui/iplugview.h"
#include "public.sdk/source/vst/hosting/hostclasses.h"
#include <windows.h>
#include <cstdio>

using namespace Steinberg;
using namespace Steinberg::Vst;
int wmain(int argc,wchar_t** argv) {
    if (argc!=2) return 1;
    auto module=LoadLibraryW(argv[1]);
    if (!module) return 2;
    auto init=reinterpret_cast<bool(*)()>(GetProcAddress(module,"InitDll"));
    auto exit=reinterpret_cast<bool(*)()>(GetProcAddress(module,"ExitDll"));
    auto get=reinterpret_cast<IPluginFactory*(PLUGIN_API*)()>(GetProcAddress(module,"GetPluginFactory"));
    if (!init || !exit || !get || !init()) return 3;
    auto factory=owned(get());
    IEditController* raw=nullptr;
    if (factory->createInstance(timox::scfx::ControllerUid,IEditController::iid,reinterpret_cast<void**>(&raw))!=kResultOk) return 4;
    auto controller=owned(raw);
    auto host=owned(new HostApplication);
    if (controller->initialize(host)!=kResultOk) return 5;
    auto view=owned(controller->createView(ViewType::kEditor));
    HWND parent=CreateWindowExW(0,L"STATIC",L"",WS_POPUP,0,0,800,600,nullptr,nullptr,GetModuleHandleW(nullptr),nullptr);
    if (!view || !parent || view->attached(parent,kPlatformTypeHWND)!=kResultOk) return 6;
    auto dlg=FindWindowExW(parent,nullptr,L"#32770",nullptr);
    if (!dlg || !GetDlgItem(dlg,208) || GetWindowTextLengthW(GetDlgItem(dlg,204))<8) return 7;
    view->removed(); view=nullptr; DestroyWindow(parent);
    controller->terminate(); controller=nullptr; host=nullptr; factory=nullptr;
    exit(); FreeLibrary(module);
    std::puts("VST3 editor loaded with preset text and Start SC control.");
    return 0;
}
