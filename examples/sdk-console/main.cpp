#include <timoxvasio/control.h>
#include "console.h"

int main(int argc, char** argv) try {
#ifdef _WIN32
    SetConsoleOutputCP(CP_UTF8);
#endif
    unsigned short port = 52525;
    int i = 1;
    if (i + 1 < argc && std::string(argv[i]) == "--port") {
        port = static_cast<unsigned short>(console::number(argv[i+1],65535));
        i += 2;
    }
    timoxvasio::Control client(port);
    console::Shell<timoxvasio::Control> shell(client,std::cin,std::cout);
    if (i == argc) shell.run();
    else if (i + 1 == argc && std::string(argv[i]) == "setup") {
        shell.setup();
        shell.run();
    }
    else if (i + 2 == argc && std::string(argv[i]) == "show") shell.show(argv[i+1]);
    else if (i + 2 == argc && std::string(argv[i]) == "midi") {
        std::ostringstream input;
        input << std::cin.rdbuf();
        shell.midiCommand(argv[i+1],console::Json::parse(input.str()));
    }
    else {
        std::cerr << "TimoxConsole [--port N] [setup | show state|clients|devices|routes|midi|midi-clock|midi-routes|midi-config | midi clock|learn|apply < JSON]\n";
        return 2;
    }
    return 0;
} catch (const std::exception& error) {
    std::cerr << error.what() << '\n';
    return 1;
}
