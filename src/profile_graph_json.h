// SPDX-License-Identifier: GPL-3.0-only
#pragma once

#include "profile_graph.h"

#include <nlohmann/json.hpp>

#include <string>

// The JSON form of a profile graph, shared by the store and the API (src/profile_graph_store.cpp).
namespace ProfileGraphs {
nlohmann::json ToJson(const ProfileGraph& graph);
// Exact shape (every field present, no other); does not run Validate.
bool FromJson(const nlohmann::json& value, ProfileGraph& graph, std::string& error);
}
