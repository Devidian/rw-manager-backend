# Map metadata and layers
<!-- codemap-id: rw-manager-backend/maps -->

## Responsibility

Resolve renderer map metadata and serve map layers and live updates to frontend clients.

## Source and tests

- [Map service](../../src/service/map-service.ts) validates renderer metadata, [server map service](../../src/service/server-map-service.ts) resolves server paths, and [map live service](../../src/service/map-live-service.ts) publishes changes.
- [Server map tests](../../tests/server-map-service.test.ts) cover map routing and metadata.
- The [server-specific public data route](../../src/router/data-server-router.ts) accepts `allowSat=1` to include a validated satellite URL for guest embeds. The [map handler](../../src/handler/get-server-map-handler.ts) retains the guest projection on the other metadata routes.
- The [native map service](../../src/service/native-map-service.ts) reads Atlas metadata and tiles only from the configured endpoint for each public, unblocked server. The [tile handler](../../src/handler/get-native-map-tile-handler.ts) serves bounded PNG responses through the Manager HTTPS origin and preserves ETag revalidation. [Native map tests](../../tests/native-map-renderer.test.ts) exercise both API mounts and request boundaries.

## Dependencies

- `rw-map-rendering/render` — consumes renderer metadata and tile paths. [Map service](../../src/service/map-service.ts)
- `rw-plugin-oz-map-renderer` — consumes the native Atlas metadata and fixed tile route. [Native map service](../../src/service/native-map-service.ts)
