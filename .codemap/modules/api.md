# REST API and persistence
<!-- codemap-id: rw-manager-backend/api -->

## Responsibility

Own REST endpoints, authentication, server configuration and MongoDB-backed storage. Preserve router → handler → service → persistence boundaries.

## Source and tests

- [Map access](../../src/service/map-layer-access.ts) checks current server administrators for general overlays and keeps player position and history permissions separate. [Server listing](../../src/handler/list-servers-handler.ts) limits stored membership fallback to navigation.
- [Trader management](../../src/handler/trader-management-handler.ts) requires verified server administration before [operation validation](../../src/validator/trader-request-validator.ts) and [Shop dispatch](../../src/service/trader-management-service.ts). [Tests](../../tests/trader-management.test.ts) cover ingredient price reads, denial, version checks, cache isolation and uncertain mutations.

- The [gallery handler](../../src/handler/get-server-gallery-handler.ts) and [gallery service](../../src/service/server-gallery-service.ts) expose approved metadata and JPEGs from paired public servers. The proxy uses the [protected native request service](../../src/service/native-plugin-request-service.ts) and verifies publication upstream for every request. [Gallery tests](../../tests/server-gallery.test.ts) cover guest payloads and revocation.
- `POST /api/data/gallery/random` aggregates one live sample per eligible server with bounded concurrency. [Guest projection](../../src/service/public-steam-id-service.ts) applies to this read-only POST as well.
- Sampling consults the [plugin inventory](../../src/service/plugin-data-cache-service.ts) and uses a caller deadline covering queued and active requests. [Native request tests](../../tests/native-plugin-request-service.test.ts) cover queue expiry.

- [API router](../../src/router/api-router.ts), [storage router](../../src/router/storage-router.ts), [handlers](../../src/handler/) and [DTOs](../../src/dto/) define the public surface.
- The [authenticated offer visibility handler](../../src/handler/update-offer-file-visibility-handler.ts) stores `showSystemOfferFiles` via `PATCH /api/auth/self/offer-files`. The [user mapper](../../src/mapper/user-mapper.ts) includes it only in private profiles and defaults missing values to false. [Tests](../../tests/update-offer-file-visibility-handler.test.ts) cover authentication, validation and failed writes.
- [MongoDB adapter](../../src/db/mongodb.ts) and [manager store](../../src/db/manager-store.ts) own backend storage; [configuration](../../src/utils/app-config.ts) selects runtime settings.
- [Global player statistics store](../../src/db/global-player-statistics-store.ts) persists anonymous timestamp/count samples in a separate collection. The [statistics response](../../src/dto/global-statistics-response.ts) retains participating-server buckets and adds global hourly aggregates.
- [Tests](../../tests/) cover request handlers and storage. See [live](live.md) and [maps](maps.md) for specialized flows.
