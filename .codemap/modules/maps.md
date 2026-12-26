# Map metadata and layers
<!-- codemap-id: rw-manager-backend/maps -->

## Responsibility

Resolve renderer map metadata and serve map layers and live updates to frontend clients.

## Source and tests

- [Map service](../../src/service/map-service.ts) validates renderer metadata, [server map service](../../src/service/server-map-service.ts) resolves server paths, and [map live service](../../src/service/map-live-service.ts) publishes changes.
- [Server map tests](../../tests/server-map-service.test.ts) cover map routing and metadata.
- The [server-specific public data route](../../src/router/data-server-router.ts) accepts `allowSat=1` to include a validated satellite URL for guest embeds. The [map handler](../../src/handler/get-server-map-handler.ts) retains the guest projection on the other metadata routes.
- The [native map service](../../src/service/native-map-service.ts) reads Atlas metadata and tiles from an approved override or the verified catalog endpoint for each public, unblocked server. Four upstream slots serve a bounded FIFO queue within a shared five-second request deadline. The [tile handler](../../src/handler/get-native-map-tile-handler.ts) serves bounded PNG responses through the Manager HTTPS origin and preserves ETag revalidation. The [server map service](../../src/service/server-map-service.ts) verifies published layers before returning uncached transparent gaps. [Native map tests](../../tests/native-map-renderer.test.ts) exercise both API mounts and request boundaries.

- [Registration](../../src/service/native-map-registration.ts) binds the source to the authenticated session and expires grants without renewal. [Connector tests](../../tests/game-connector-websocket-service.test.ts) cover approval, reconnect and revocation.

## Dependencies

- `rw-map-rendering/render` — consumes renderer metadata and tile paths. [Map service](../../src/service/map-service.ts)
- `rw-plugin-oz-map-renderer` — consumes the native Atlas metadata and fixed tile route. [Native map service](../../src/service/native-map-service.ts)
