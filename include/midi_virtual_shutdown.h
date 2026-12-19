#pragma once
#include "midi_startup.h"

// Run on the owning WinRT worker after route subscriptions have been removed.
// Session.Close remains the final owner if an endpoint is already gone.
template<class Session, class Connection, class Plugin>
void releaseMidiEndpoint(Session& session, Connection& connection, Plugin& plugin,
                         bool attached, const MidiProgress& progress) {
    if (attached) {
        if (progress) progress(MidiStage::RemovePlugin);
        try {
            connection.RemoveMessageProcessingPlugin(plugin.PluginId());
        } catch (...) {
            if (progress) progress(MidiStage::RemovePluginFailed);
        }
    }
    try {
        if (progress) progress(MidiStage::ConnectionId);
        const auto id = connection.ConnectionId();
        if (progress) progress(MidiStage::DisconnectEndpoint);
        session.DisconnectEndpointConnection(id);
    } catch (...) {
        if (progress) progress(MidiStage::DisconnectError);
    }
}
