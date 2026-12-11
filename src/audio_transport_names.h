#pragma once

// API integration fixtures must never discover or detach the user's live ASIO clients.
#ifdef TIMOX_ISOLATED_API_TESTS
#define TIMOX_TRANSPORT_PREFIX L"Local\\VASIO-ApiTest-"
#else
#define TIMOX_TRANSPORT_PREFIX L"Local\\VASIO-"
#endif
