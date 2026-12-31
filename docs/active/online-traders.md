# Online trader management

The backend exposes authorized Shop operations on existing GameConnector and server status connections. Shop owns the economic state, file validation, persistence and durable duplicate protection. Manager clients supply a stable mutation ID. Each request requires verified Steam administration of its target server.

- [x] Validate protocol negotiation, disable, disconnect and server-scoped access locally.
- [x] Isolate static game data by server, version, language and request dimensions.
- [x] Test malformed requests, uncertain outcomes and authorization loss.
- [x] Store system offer visibility in the private account profile. Test legacy defaults, isolation, strict boolean validation and failure responses.
- [ ] Verify the Manager and Shop workflow on Development with representative data.

An uncertain mutation requires state reconciliation before any further action. Cached data must never bypass authorization or availability. Disable online management before reverting the backend. The backend requires no database migration.

## Account preference

The user accepted the system file visibility preference on 2026-12-31 with frontend 1.21.0-rc.1 and backend 0.19.0-rc.1.

The Manager frontend reads `showSystemOfferFiles` on login and session validation. The authenticated endpoint `PATCH /api/auth/self/offer-files` writes only that field for the current account. MongoDB applies user patches atomically so concurrent session validation retains the preference. The field is optional in storage and defaults to false. Roll back the frontend first. Existing records need no migration.

## Local measurements

The item fixture contains 4,446 entries in 18 pages of up to 256 items. A local HTTP test with a mocked connector transferred 460,989 serialized definition bytes on the first pass and zero on the second. Both passes made 18 version checks. The measured elapsed times were 404 ms and 387 ms including HTTP and test assertions. These figures describe a single local test run. Development validation still needs actual game data, reconnects and conflict handling.

The connector test transfers a 3 MiB document in each direction and checks that late replies leave the socket usable. Requests have a 15-second deadline. Concurrent mutations on the same server are rejected as busy. The plugin maintains the durable request ledger.
