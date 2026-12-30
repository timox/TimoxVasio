// SPDX-License-Identifier: GPL-3.0
#pragma once
#include "audio.h"
#include "console.h"
#include <charconv>
#include <iomanip>
#include <vector>

namespace timox_link {
inline Json windowsCommand(const std::string& line) {
    auto args=commandWords(line);
    if(args.empty()) throw std::runtime_error("empty command");
    const auto& op=args[0];
    if(args.size()==1 && op=="quit")return {{"op","stop"}};
    if(args.size()==1 && (op=="status" || op=="list" || op=="stop" || op=="unpublish" || op=="unsubscribe"))
        return {{"op",op}};
    if(op=="publish" && args.size()==3 && args[2]=="--share-session")
        return {{"op",op},{"name",args[1]},{"shareSession",true}};
    if(op=="subscribe" && args.size()==3) {
        unsigned ms=0;
        const auto& text=args[2];
        const auto parsed=std::from_chars(text.data(),text.data()+text.size(),ms);
        if(parsed.ec!=std::errc{} || parsed.ptr!=text.data()+text.size() || !ms || ms>500)
            throw std::runtime_error("offset must be 1..500 ms");
        return {{"op",op},{"id",args[1]},{"offsetMs",ms}};
    }
    throw std::runtime_error("expected list, status, publish NAME --share-session, subscribe ID OFFSET_MS, unpublish, unsubscribe or stop");
}
}
