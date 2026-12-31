# Game data and live updates
<!-- codemap-id: rw-manager-backend/live -->

## Responsibility

Collect game and plugin data, project player privacy and publish live status over WebSockets. Contract changes require reviewing game and frontend consumers.

## Source and tests

- [Shop availability](../../src/service/trader-availability-service.ts) follows authenticated connector lifecycle and version events. [Trader subscriptions](../../src/service/trader-live-service.ts) revalidate administrators on the server status socket. [Definition cache](../../src/service/game-definition-cache-service.ts) serves versioned pages only after a live check. [Connector tests](../../tests/game-connector-websocket-service.test.ts) cover document limits and disconnects.

- [Map live publication](../../src/service/map-live-service.ts) reuses storage reads within one publish while evaluating each viewer independently. [Projection tests](../../tests/player-projection-service.test.ts) cover that boundary.
- [Public Steam ID masking](../../src/utils/mask-public-steam-ids.ts) is a dependency-free transformation applied within player projection. [HTTP middleware](../../src/service/public-steam-id-service.ts) delegates to that projection.
- [Game connector](../../src/service/game-connector-websocket-service.ts), [plugin cache](../../src/service/plugin-data-cache-service.ts), and [player projection](../../src/service/player-projection-service.ts) handle ingestion and projection. [Connector event subscriber](../../src/service/server-live-status-service.ts) handles Admin Utils player status and consent revocations.
- [Event subscriptions](../../src/service/events-live-service.ts) multiplex private own-server administrator events on the server-status socket. [Isolation tests](../../tests/events-live-service.test.ts) and [WebSocket integration](../../tests/events-live-integration.test.ts) cover authorization and delivery.
- [Server status live](../../src/service/server-status-live-service.ts) and [WebSocket routing](../../src/service/websocket-upgrade-router.ts) publish events.
- [Master discovery](../../src/service/master-server-list-service.ts) maintains catalog membership. The [independent live refresh](../../src/service/master-only-live-service.ts) updates [ephemeral observations](../../src/service/master-only-cache-service.ts) for the scheduled [global player total](../../src/service/global-player-observation.ts). The public catalog carries expiring character labels and the native query status, count, map name and version. The server WebSocket contract remains scoped to participating servers.
- [Live integration test](../../tests/server-status-live-integration.test.ts) and [plugin cache test](../../tests/plugin-data-cache-service.test.ts) cover related behavior.

- [Boss configuration routes](../../src/handler/boss-configuration-handler.ts) authorize every request and route name groups through their own capability. [Game definitions](../../src/service/game-definition-cache-service.ts) cache item, NPC and clothing catalogs by exact version, category, format and content fingerprint in MongoDB. [Cache tests](../../tests/game-definition-cache-service.test.ts) cover isolation and refresh.
- [Advanced Chat](../../src/service/advanced-chat-service.ts) serves separately authenticated chat and negotiates GameConnector version 1. Its server-scoped history and presence state are volatile.

## Dependencies

- `rw-plugin-oz-tools/shared-api` — game connector protocol peer. [Connector](../../src/service/game-connector-websocket-service.ts)
- `rw-plugin-oz-admin-utils/exports` — consumes native routes and the `playerStatus` and `playerConsentRevoked` connector events. [Plugin cache](../../src/service/plugin-data-cache-service.ts) and [event subscriber](../../src/service/server-live-status-service.ts)
- `rw-plugin-oz-gps/markers` — consumes native plugin HTTP data when exposed by the game server. [Route list](../../src/service/plugin-data-cache-service.ts)
- `rw-plugin-oz-land-claim/leases-exports` — consumes native plugin HTTP data when exposed by the game server. [Route list](../../src/service/plugin-data-cache-service.ts)
- `rw-plugin-oz-marketplace/trading` — consumes native plugin HTTP data when exposed by the game server. [Route list](../../src/service/plugin-data-cache-service.ts)
- `rw-plugin-oz-shop/traders` — consumes native plugin HTTP data and the optional `traderManagementV1` connector feature. [Route list](../../src/service/plugin-data-cache-service.ts) and [Shop dispatch](../../src/service/trader-management-service.ts)
