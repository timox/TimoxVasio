#include "controller.h"
#include "ids.h"
#include "state.h"
#include "public.sdk/source/common/pluginview.h"
#include <commctrl.h>
#include <algorithm>
#include <cstring>

using namespace Steinberg;
using namespace Steinberg::Vst;
namespace timox::scfx {
namespace {
std::wstring wide(const std::string& str) {
    auto size=MultiByteToWideChar(CP_UTF8,0,str.data(),static_cast<int>(str.size()),nullptr,0);
    std::wstring out(size,L'\0');
    if (size) MultiByteToWideChar(CP_UTF8,0,str.data(),static_cast<int>(str.size()),out.data(),size);
    return out;
}
std::string text(HWND dialog,int id) {
    auto control=GetDlgItem(dialog,id);
    std::wstring w(GetWindowTextLengthW(control)+1,L'\0');
    int n=GetWindowTextW(control,w.data(),static_cast<int>(w.size()));
    auto size=WideCharToMultiByte(CP_UTF8,0,w.data(),n,nullptr,0,nullptr,nullptr);
    std::string value(size,'\0');
    if (size) WideCharToMultiByte(CP_UTF8,0,w.data(),n,value.data(),size,nullptr,nullptr);
    return value;
}
class Editor final : public CPluginView {
    IPtr<Controller> ctl;
    HWND panel=nullptr;
    bool filling=false;
    void put(int id,const std::string& value) { SetDlgItemTextW(panel,id,wide(value).c_str()); }
    void display() {
        filling=true;
        put(201,ctl->preset.name); put(204,ctl->preset.code); put(205,ctl->preset.notes);
        CheckDlgButton(panel,207,ctl->preset.automatic?BST_CHECKED:BST_UNCHECKED);
        filling=false;
    }
    void capture() {
        ctl->preset.name=text(panel,201); ctl->preset.code=text(panel,204); ctl->preset.notes=text(panel,205);
        ctl->preset.automatic=IsDlgButtonChecked(panel,207)==BST_CHECKED;
        ctl->preset.wet=static_cast<float>(ctl->getParamNormalized(kWet));
    }
    void list() {
        SendDlgItemMessageW(panel,201,CB_RESETCONTENT,0,0);
        std::error_code ec;
        for (const auto& entry:std::filesystem::directory_iterator(library(),ec)) {
            Preset p;
            if (entry.path().extension()==L".scfx" && loadLocal(entry.path(),p))
                SendDlgItemMessageW(panel,201,CB_ADDSTRING,0,reinterpret_cast<LPARAM>(wide(p.name).c_str()));
        }
        display();
    }
    void action(int id) {
        if (id==210) { ctl->command("stop"); return; }
        capture();
        if (id==203) {
            auto path=presetPath(ctl->preset.name);
            if (path.empty()) {put(211,"Nom de preset invalide.");return;}
            std::filesystem::create_directories(path.parent_path());
            wchar_t tmp[MAX_PATH];
            if (!GetTempFileNameW(path.parent_path().c_str(),L"scf",0,tmp)) throw std::runtime_error("temp");
            auto data=ctl->preset.encode();
            std::ofstream out(tmp,std::ios::binary);
            out.write(data.data(),data.size()); out.close();
            if (!out || !MoveFileExW(tmp,path.c_str(),MOVEFILE_REPLACE_EXISTING|MOVEFILE_WRITE_THROUGH)) {
                DeleteFileW(tmp); throw std::runtime_error("write");
            }
            list();
        } else if (id==202) {
            if (!loadLocal(presetPath(ctl->preset.name),ctl->preset)) {put(211,"Preset introuvable.");return;}
            ctl->beginEdit(kWet); ctl->setParamNormalized(kWet,ctl->preset.wet);
            ctl->performEdit(kWet,ctl->preset.wet); ctl->endEdit(kWet);
            display();
        }
        ctl->command(id==208?"start":id==209?"evaluate":"settings");
    }
    static INT_PTR CALLBACK procedure(HWND hwnd,UINT m,WPARAM w,LPARAM l) {
        auto* self=reinterpret_cast<Editor*>(GetWindowLongPtrW(hwnd,DWLP_USER));
        if (m==WM_INITDIALOG) {
            self=reinterpret_cast<Editor*>(l);
            SetWindowLongPtrW(hwnd,DWLP_USER,l);
            self->panel=hwnd;
            SendDlgItemMessageW(hwnd,204,EM_SETLIMITTEXT,16000,0);
            SendDlgItemMessageW(hwnd,205,EM_SETLIMITTEXT,8000,0);
            SendDlgItemMessageW(hwnd,201,CB_LIMITTEXT,80,0);
            self->list(); SetTimer(hwnd,1,700,nullptr); return TRUE;
        }
        if (!self || self->filling) return FALSE;
        try {
            if (m==WM_COMMAND) {
                int id=LOWORD(w);
                if ((id==202||id==203||id==207||id==208||id==209||id==210) && HIWORD(w)==BN_CLICKED)
                    self->action(id);
                else if (((id==204||id==205) && HIWORD(w)==EN_CHANGE) || (id==201 && HIWORD(w)==CBN_EDITCHANGE)) {
                    self->capture(); self->ctl->command("settings");
                }
            } else if (m==WM_HSCROLL) {
                auto value=SendDlgItemMessageW(hwnd,206,TBM_GETPOS,0,0)/100.;
                self->ctl->beginEdit(kWet);self->ctl->setParamNormalized(kWet,value);
                self->ctl->performEdit(kWet,value);self->ctl->endEdit(kWet);
            } else if (m==WM_TIMER) {
                self->ctl->command("status");
                self->put(211,self->ctl->status);
                SendDlgItemMessageW(hwnd,206,TBM_SETPOS,TRUE,static_cast<int>(100*self->ctl->getParamNormalized(kWet)+0.5));
            }
        } catch (const std::exception&) {self->put(211,"Erreur de lecture ou d’écriture du preset.");}
        return FALSE;
    }
public:
    explicit Editor(Controller* c):ctl(c) { rect={0,0,650,450}; }
    tresult PLUGIN_API isPlatformTypeSupported(FIDString type) override {
        return type && !std::strcmp(type,kPlatformTypeHWND)?kResultTrue:kResultFalse;
    }
    tresult PLUGIN_API attached(void* parent,FIDString type) override {
        if (isPlatformTypeSupported(type)!=kResultTrue || !parent) return kResultFalse;
        HMODULE module=nullptr;
        static const int anchor=0;
        GetModuleHandleExW(GET_MODULE_HANDLE_EX_FLAG_FROM_ADDRESS|GET_MODULE_HANDLE_EX_FLAG_UNCHANGED_REFCOUNT,
                           reinterpret_cast<LPCWSTR>(&anchor),&module);
        INITCOMMONCONTROLSEX init{sizeof(init),ICC_BAR_CLASSES};InitCommonControlsEx(&init);
        if (!CreateDialogParamW(module,MAKEINTRESOURCEW(101),static_cast<HWND>(parent),procedure,reinterpret_cast<LPARAM>(this))) return kResultFalse;
        RECT r{};GetWindowRect(panel,&r);rect={0,0,r.right-r.left,r.bottom-r.top};
        if (plugFrame) plugFrame->resizeView(this,&rect);
        return CPluginView::attached(parent,type);
    }
    tresult PLUGIN_API removed() override {
        if (panel) {capture();ctl->command("settings");DestroyWindow(panel);panel=nullptr;}
        return CPluginView::removed();
    }
};
}
tresult PLUGIN_API Controller::initialize(FUnknown* host) {
    auto result=EditController::initialize(host);
    if (result==kResultOk) parameters.addParameter(STR16("Dry/Wet"),nullptr,0,1.,ParameterInfo::kCanAutomate,kWet);
    return result;
}
tresult PLUGIN_API Controller::setComponentState(IBStream* stream) {
    return readState(stream,preset)?setParamNormalized(kWet,preset.wet):kResultFalse;
}
IPlugView* PLUGIN_API Controller::createView(FIDString view) {
    return view && !std::strcmp(view,ViewType::kEditor)?new Editor(this):nullptr;
}
void Controller::command(const char* action) {
    if (!std::strcmp(action,"status") || !std::strcmp(action,"stop")) {sendMessageID(action);return;}
    auto msg=owned(allocateMessage());
    if (!msg) return;
    auto bytes=preset.encode();
    msg->setMessageID(action);msg->getAttributes()->setBinary("preset",bytes.data(),static_cast<uint32>(bytes.size()));
    sendMessage(msg);
    if (componentHandler) {
        FUnknownPtr<IComponentHandler2> extended(componentHandler);
        if (extended) extended->setDirty(true);
    }
}
}
