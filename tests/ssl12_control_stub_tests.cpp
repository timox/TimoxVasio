#include "ssl12_control.h"
#include <cstdio>

int main() {
    Ssl12Control control;
    const auto initial = control.Snapshot();
    if (initial.enabled || initial.available || initial.error.empty()) return 1;
    std::string error;
    if (control.SetEnabled(true, error) || error.empty() || control.Snapshot().enabled) return 2;
    if (!control.SetEnabled(false, error) || !error.empty() || control.Snapshot().enabled) return 3;
    if (control.SetHeadphoneBusMode("headphoneA", "mono", true, error) || error.empty()) return 4;
    std::puts("SSL 12 omitted-module stub tests passed");
    return 0;
}
