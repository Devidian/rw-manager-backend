# rw-manager-backend

A verified user can still find a server under My Servers when the current player export is missing and their UID remains in the stored roster without a pending deletion. A current export takes precedence. This display rule grants no login or data rights. General map overlays also accept current Admin Utils administrator metadata for that server. Player positions require map consent and personal history still requires membership in the current Manager export.

Each master-list refresh fetches the server's `/info` response with a bounded timeout. Its name becomes the catalog label; the contact Steam ID is kept in the transient cache for servers without a participation marker so a verified contact can sign in and approve one. Approval always rechecks the live `/info` contact.

Backend API for Rising World server management with TypeScript, Express 5,
MongoDB storage and plugin-route cache integration.

## Online trader management

The authenticated read operation `getIngredientPrices` takes 1–256 item names in `items` and a boolean `includeSystem`. Shop returns matching offer files, variants, base prices and currency overrides. The editor excludes its current file. The result is limited to 5,000 matches.

Verified server administrators can query `GET /api/storage/server/:id/traders/capability` for `enabled`, `disabled`, `unavailable` or `unsupported`. The current Shop and Tools plugins must advertise `traderManagementV1` and provide an enabled status. Access requires a valid bearer token and current server administration on every request.

Use `POST /api/storage/server/:id/traders/request` with `operation`, a UUID v4 `requestId` and operation arguments. The backend supplies the administrator identity. Shop handles operation validation, revision checks and duplicate mutation IDs. Domain errors are returned in the response body. A timeout or disconnect can leave the outcome uncertain. Reload the affected data before taking another action. File requests and Shop responses have a 4 MiB limit including the connector envelope.

The read-only operation `previewTraderOffer` takes an optional `file` and a JSON string `content` containing a single-offer array or `[]` for Wallet currencies alone. The response includes `currencies` and `prices`. Each price row reports stock, effective currency and buy and sell prices from the player’s perspective.

The authenticated `/api/storage/server-live` socket accepts `traders.subscribe` and `traders.unsubscribe` with `schemaVersion: 1` and `serverId`. It sends `traders.status`, `traders.changed` and `traders.denied`. Stock changes are coalesced. The backend verifies access again before each delivery.

Item and recipe pages use a bounded in-memory cache keyed by server, plugin load version, language, item type, operation and offset. The backend checks the active Shop version before every hit and clears entries on status changes. See the [integration notes](docs/active/online-traders.md).

## Boss configuration and game definitions

Verified administrators may use `GET /api/storage/server/:id/bosses/capability` and `POST /api/storage/server/:id/bosses/request` while the connected server advertises remote configuration. The capability response reports `available` for boss and loot editing and `nameGroups` independently for name group editing. The request body contains `action`, `kind` (`boss`, `loot`, or `names`), and the applicable `id`, `revision`, and `value`. Domain errors are returned in the JSON response. A timeout or disconnect returns `outcome_uncertain` and callers should reload server state before retrying a mutation.

`GET /api/storage/server/:id/definitions/:category` returns `items`, `npcs`, or `clothing` definitions for a verified server administrator. The backend persists global definitions by game version, category, payload format, and content fingerprint. `?refresh=true` retrieves the category again from the game server. Server-scoped definitions are never shared in the global cache. Older connector peers may not support all categories or capabilities.

## Server Data API

When `ENABLE_DATA=true`, the backend exposes read-only server data including:

```text
GET /api/data/server/plugins
GET /api/data/server/map
GET /api/data/server/map/layers
GET /api/data/server/map/layers/claims
GET /api/data/server/map/layers/players
GET /api/data/server/map/layers/marketplaces/:areaId/offers
```

For maps from the external `rw-map-rendering` service, the backend loads
`metadata.json` from the server directory and publishes validated tile URLs
on the renderer host. Admin Utils can advertise that directory, for example
`https://tiles.example.com/server-abc123/`. The backend still accepts a shared
tile root and appends the stored renderer ID when needed.
`MAP_TILE_ROOT/<MAP_SERVER_ID>/metadata.json` remains a compatibility fallback.
Renderer metadata may additionally expose `satelliteTileUrl`; the map response
passes it through only after validating the server-specific satellite path.
Guests can request this field with `GET /api/data/server/:id/map?allowSat=1`.
Other map metadata routes require a valid session to return the satellite URL,
and protected map layer endpoints require their usual authorization.

`GET /api/storage/player/:id/history` reads durable `knownPlayers` records
for servers visible in the normal public list. Admin Utils player snapshots
refresh those records, including available playtime. The profile endpoint does
not query game servers and continues to work when a player database is offline.

When connected Admin Utils reports `playerConsentRevoked` with the player's UID and server DBID, the backend verifies that pair against the server's known players. A Manager revocation removes the player and their statistics; a map revocation strips stored position fields. Both invalidate cached plugin data. A disconnected server is reconciled on its next valid consent-filtered plugin export.

The backend does not require a Rising World installation to start. Missing
plugin-route cache data disables only the corresponding optional data features.

Authenticated users can save offer file visibility across servers with
`PATCH /api/auth/self/offer-files` and the JSON body `{"showSystemOfferFiles":true}`.
The endpoint accepts only this boolean and returns the private profile.
Login and session validation return `false` for existing profiles without the field.
MongoDB stores the preference alongside the account.

Authenticated users can save their public Global Intercom subscriptions with
`PATCH /api/auth/self/intercom-channels` and a JSON body such as
`{"channels":["global","web","trade"]}`. Names are normalized to lowercase,
limited to 64 characters, and capped at 20 submitted entries. The existing
`global` and `web` subscriptions are always retained. Login and session
validation include `intercomChannels`; legacy users default to those two.

Steam OpenID sign-in can optionally resolve a persona name through Steam's
GetPlayerSummaries API. Set `STEAM_API_KEY` only on the backend container; the
browser no longer calls Steam's Web API or receives this key. If the lookup is
unavailable, sign-in continues with the generated `steam_<SteamID>` name.
Set `STEAM_OPENID_RETURN_ORIGIN` to the frontend's HTTPS origin (for example,
`https://manager.example.com`). The backend validates the Steam OpenID signature,
callback origin and nonce before issuing a session; login fails closed when
this origin is unset or Steam verification is unavailable.

```text
MAP_TILE_ROOT=/appdata/rwman/map-tiles
MAP_TILE_ROOT_URL=https://tiles.example.com/maps
MAP_SERVER_ID=server-f8e7fa9ca73fd4b4943db61a
MAP_RECENT_PLAYER_DAYS=7
```

### Maps from OZ Map Renderer

Set `MAP_NATIVE_PUBLIC_ORIGIN` to the HTTPS origin serving the API. Enable the data or storage API. Automatic registration uses an authenticated `nativeMap` version 1 connector session. The trusted proxy must supply the catalog IPv4 address in `X-Real-IP`. The catalog server must be public and unblocked. The backend derives the HTTP target from this literal public address and the game port minus one. The connector supplies only a sample tile path and optional source approval. No map URL, administrator UID or per-server entry is required for this flow.

Manager confirms the source after validating metadata and retrieving a terrain PNG. Authorization expires after 150 seconds without renewal. The renderer normally checks every 60 seconds. Disconnecting, dropping the feature or changing identity or endpoint invalidates the grant. External source approval applies only to the same binding. Automatic grants are process-local. Route the connector and map requests to the same Manager instance.

Private networks, explicit query overrides and proxies require operator approval through `MAP_NATIVE_ENDPOINTS`. For the legacy manual flow, set Admin Utils' `mapUrl` to the native game
HTTP root, including the trailing slash. Enter the same URL under the server's
canonical Manager catalog ID in the backend environment. Set the public HTTPS
origin to the origin that already serves the Manager API.

```dotenv
MAP_NATIVE_ENDPOINTS='{"server-abc123":"http://game.internal:4254/plugins/oz---map-renderer/"}'
MAP_NATIVE_PUBLIC_ORIGIN=https://manager.example.com
```

The backend reads `/plugins/oz---map-renderer/metadata.json` directly. It
validates the Atlas schema-6 metadata and serves both tile templates through
`GET /api/data/server/:id/map/tile?path={z}/{x}/{y}.png` (prefix the path with
`satellite/` for satellite tiles). With only `ENABLE_STORAGE=true`, the tile
URL uses `/api/storage/`. The metadata keeps the Manager catalog ID and existing
guest satellite projection. Allowlisting a native endpoint makes its terrain
and satellite imagery publicly retrievable by tile URL, as with external
renderer assets.

For manual publication only the approved root matching the stored URL receives requests. Automatic public HTTP upstreams do not provide transport encryption. For trusted private deployments use a private network or configure
an HTTPS upstream with a trusted certificate. The Manager ignores client
credentials and extra query parameters when fetching tiles, rejects redirects,
and limits each request to five seconds. At most four native requests may be
in flight per backend process. Up to 128 more wait in arrival order within
the same five-second deadline. Disconnected tile clients release their slots.
Metadata is limited to 64 KiB and tiles to
512 KiB. Tiles support ETag revalidation. Missing tiles on a published layer return
a transparent 1×1 PNG with no-store. Unavailable maps and missing layers
retain HTTP 404. Registration requires a real terrain tile. Missing configuration makes the
native map unavailable. These settings apply to server-specific maps.

### Public server gallery

`POST /api/data/gallery/random` accepts `{"previous":[{"serverId":"…","imageId":"…"}]}` (empty array on first load). It returns `items` with `serverId`, `serverName`, `image` and `mapLayerAvailable` for paired, public, unblocked galleries. Six workers request one random row per updated plugin. A fresh plugin inventory excludes servers without Gallery. Unknown inventories are probed live. Each sample request has a one-second deadline including queue time. Failed upstream requests pause sampling for that server for 60 seconds. A successful direct gallery page clears the pause. Direct pages and JPEGs retain the standard timeout. Legacy paginated plugins use logarithmic single-row probes. Unavailable peers are omitted and the 20-second sampling budget returns completed results. No gallery state is stored.

`GET /api/data/server/:id/gallery?offset=0&limit=24` returns `available`,
`mapLayerAvailable`, `items`, and `nextOffset`. The limit range is 1–100.
Each item includes its ID, title, description, capture timestamp in Unix
milliseconds, world coordinates, and Manager-relative image and thumbnail URLs.

`GET /api/data/server/:id/gallery/:imageId/:variant` accepts `main` or
`thumbnail`. Both routes work for guests on public paired servers. Every
request reaches the secured game plugin route without reusing stored responses.
The plugin decides current publication eligibility. Manager returns 404 for
missing or unavailable images and serves no stale image data.

## Storage Server List

When `ENABLE_STORAGE=true`, the backend refreshes the public Rising World
master server list and stores server records in MongoDB. New catalog IDs are
derived from the master-list IP and game port. An admin-confirmed duplicate
merge preserves the oldest ID and stores former IDs in `alternateIds`; subsequent
imports keep that canonical ID when the current endpoint matches. Former IDs
resolve to the canonical record for existing API links but never identify a
newly observed endpoint on their own. Imported records keep compatibility fields
such as `queryUrl` and `backendUrl`, while exposing the new `mapUrl`,
`adminUid`, `firstSeen`, `lastSeen`, `data`, and `info` fields.
In-flight refreshes update existing records without recreating sources removed
by a confirmed merge.

`GET /api/storage/player/:id/history` accepts only a 24 character mapping
ObjectId and requires a bearer session even when `FORCE_AUTH=false`. A private
or unchecked player's history additionally requires a verified Steam login by
that player. Player REST and live responses expose the mapping ID but replace
private or unchecked names and UIDs with `**PRIVATE**`. Only a verified Steam
admin of the specific server sees those values in server player lists and map
players. Global views never grant this exception. Guests still see public
17-digit Steam IDs with only their first and last digits. REST middleware and
WebSocket publishers share player projection and its masking rule. When
`ENABLE_AUTH=false`, player history remains unavailable.

With `SUPER_ADMIN_ID` configured, `GET /api/storage/server/duplicates` proposes
strong and possible matches from name, short name, map, game mode, and OS.
Default-named records and groups without an online instance are excluded.
`POST /api/storage/server/merge/preview` and `POST /api/storage/server/merge`
accept `{ "targetId": "oldest-id", "sourceIds": ["newer-id"] }` and require that
Steam super-admin. Merge writes require a MongoDB replica set for transactions.
Back up MongoDB before the first production merge. Overlapping statistic hours
retain the strongest online observation and all observed player UIDs; former server links resolve through
`GET /api/storage/server/:id/resolve`.

```text
MASTER_SERVER_LIST_URL=https://api.rising-world.net/v5/serverlist
MASTER_SERVER_LIST_REFRESH_INTERVAL_MS=300000
SERVER_QUERY_REFRESH_INTERVAL_MS=86400000
PLAYERLIST_REFRESH_INTERVAL_MS=180000
ACTIVE_PLAYERLIST_REFRESH_INTERVAL_MS=30000
PLAYERLIST_REFRESH_CONCURRENCY=20
LIVE_QUERY_PROXY_CACHE_TTL_MS=5000
LIVE_QUERY_PROXY_TIMEOUT_MS=8000
MAX_PINNED_SERVERS=50
SERVER_LIVE_MAX_SERVER_IDS=1000
```

MongoDB is mandatory when `ENABLE_STORAGE=true`. On the first storage-enabled
start, a legacy `APP_DATA_ROOT/data.json` is imported, verified by document
counts, unique IDs and statistics aggregates, marked in MongoDB, then renamed
to `data.json.bak`. Do not restore an old JSON-writing backend over migrated
storage. With `ENABLE_STORAGE=false`, the backend uses deliberately ephemeral
in-memory state only; it never creates or writes a JSON database.

Storage bootstrap also adds `player_mappings` and ObjectId references to
stored server players and statistic buckets. The migration is repeatable and
retains internal UID fields. Back up MongoDB and Compose before the first
runtime start with this version. The hourly Steam check requires
`STEAM_API_KEY`; until a successful check, player identities are anonymous.

```text
MONGODB_URI=mongodb://rwmanager:rwmanager-dev-password@mongodb:27017/rw-manager?replicaSet=rs0&authSource=admin
MONGODB_DATABASE=rw-manager
MONGODB_CONNECT_TIMEOUT_MS=5000
```

Game-connector credentials are encrypted at rest with
`GAME_CONNECTOR_CREDENTIAL_KEY` (at least 32 characters). To rotate it, deploy
the new value together with the former value in
`GAME_CONNECTOR_PREVIOUS_CREDENTIAL_KEYS` (comma-separated). A connector that
successfully authenticates with a former key is immediately re-encrypted with
the current key. Remove the former key only after active connectors have
reconnected; neither key is logged.

For local Change Stream compatible tests, use the minimal replica-set example.
The backend should use the URI above when it runs in the same Compose network.
Set `MONGODB_PORT` when the host port `27017` is already occupied.

```text
docker compose -f deployment-example.local/docker-compose.mongodb-replicaset.yml up -d
MONGODB_PORT=27018 docker compose -f deployment-example.local/docker-compose.mongodb-replicaset.yml up -d
```

The backend derives `queryUrl` as `http://<ip>:<port - 1>`. Query `data` and
`info` are refreshed automatically no more often than
`SERVER_QUERY_REFRESH_INTERVAL_MS`. If `info.contact` is a valid Steam ID it is
stored as `adminUid`. During the transition, `@mapUrl:[url]` inside
`info.description` is stored as `mapUrl`.

Player lists use a two-phase refresh: empty servers are checked every
`PLAYERLIST_REFRESH_INTERVAL_MS`, while servers with at least one online player
are checked every `ACTIVE_PLAYERLIST_REFRESH_INTERVAL_MS`.
`PLAYERLIST_REFRESH_CONCURRENCY` bounds simultaneous game-server requests.

The frontend must not call the HTTP-only Rising World query server directly
from an HTTPS deployment. Live status requests are proxied through the manager
backend and cached briefly per server:

```text
GET /api/storage/server/:id/live
```

Clients use one WebSocket for server-status snapshots and player-list deltas:

```text
WS /api/storage/server-live
```

The first frame subscribes with `server.status.subscribe`; later
`server.status.set-servers` frames replace the complete subscribed server set
without reconnecting. The backend sends an initial `server.status.snapshot`
and then `server.status.changed` field deltas. REST remains available for
manual refresh and fallback for authenticated users.
`SERVER_LIVE_MAX_SERVER_IDS` bounds subscribed servers on one socket.

The live status route fetches `queryUrl` and `queryUrl + /info` server-side,
coalesces concurrent requests, and uses
`LIVE_QUERY_PROXY_CACHE_TTL_MS` to avoid repeated load when multiple users open
the same server page or list. Periodic query refreshes store the same live
fields (`status`, `queryData`, `infoData`, `onlinePlayers`, `lastChecked`, and
`errorMessage`) on the server record, so `GET /api/storage/server` can include
the latest known status without triggering another live request.

Every non-cached live status check records one hourly statistics sample. The
statistics API returns hourly buckets with sample count, average players,
maximum players, and availability:

```text
GET /api/storage/server/:id/statistics
GET /api/storage/server/:id/statistics?from=2026-06-25T00:00:00.000Z&to=2026-06-26T00:00:00.000Z
```

The existing `GET /api/storage/statistics` field `buckets` covers participating servers.
The additive `globalPlayerBuckets` field contains UTC-hour aggregates for participating
and discovered servers. Each bucket returns `hourStart`, `sampleCount`,
`minPlayers`, `maxPlayers`, and `averagePlayers`. An empty array indicates that the selected range has no observations.
The field can be absent if the global statistics store is unavailable.

The scheduled query refresh records one total when at least one usable count exists.
Unreachable servers can reduce coverage. A successful query count takes precedence
over the public roster, which can provide a partial count when the count is unavailable.
Overlapping server endpoints and reliable player UIDs are deduplicated in memory.
MongoDB stores only timestamp/count samples in the separate
`global_player_statistics` collection. It follows the existing statistics retention
model, with no expiry index or historical backfill.

`GET /api/storage/server` exposes fresh status, player count, map name and game
version for discovered, unregistered rows when the native query supplies them.
Optional `masterOnlyPlayerNames` and `masterOnlyLiveUntil` provide public
character labels and their expiry. The `masterOnly=true` query
parameter limits the catalog response to discovered rows. The live refresh runs
independently of the master discovery loop, and a catalog refresh preserves
observations for unchanged endpoints. These labels carry no player
identity references and stay in memory. Existing detail routes and WebSocket
subscriptions remain scoped to registered servers.

The stored server catalog is public, including offline participating servers.
`GET /api/storage/server/:id/guest-online-players` reads current names and count
from the native player list without persisting them. Steam login requires a
consented player export, a live verified server contact, or the superadmin ID.
Dashboard data, protected map overlays, market offers, and live channels
require an authenticated Manager account.

Superadmins can force-refresh stored query `data` and `info`:

```text
POST /api/storage/server/refresh-query-data
```

Map layer APIs prefer cached plugin-route data. Transitional local SQLite
fallbacks remain only for migration parity checks.

While a frontend map is open it connects to the authenticated, server-scoped
WebSocket endpoint below. The first client frame selects exactly one server;
the backend then refreshes only servers with active subscribers and emits
changed map entities as `upserted`/`removedIds` deltas. REST map routes supply
the initial state and remain the fallback when WebSocket upgrades are
unavailable. The backend sends protocol ping frames to keep healthy proxied
connections alive and removes peers that stop answering with pong frames.

```text
WS /api/storage/map-live
MAP_LIVE_REFRESH_INTERVAL_MS=2000
```

Reverse proxies must forward HTTP Upgrade and Connection headers for this
path. `FORCE_AUTH=true` requires the existing bearer token in the initial
subscription frame; tokens are never placed in the WebSocket URL.

## Runtime Baseline

* Node.js 24 LTS
* Yarn 4 with the `node-modules` linker
* Docker image as the primary deployment target

## Docker Compose Examples

### Minimal local or single-host deployment

```yml
services:
  app:
    image: devidian/rw-manager-backend:latest
    container_name: rw-manager-backend
    ports:
      - "3000:3000"
    environment:
      NODE_ENV: production
      APP_DATA_ROOT: /appdata/rwman
      ENABLE_DATA: true
      MAP_TILE_ROOT: /appdata/rwman/map-tiles
      MAP_TILE_ROOT_URL: https://tiles.example.com/maps
      ENABLE_STORAGE: true
      ENABLE_AUTH: false
      FORCE_AUTH: false
      ENABLE_LOG_COLORS: true
      LOG_STYLE: detailed
    volumes:
      - ./app-data:/appdata/rwman
      - ./cert:/app/cert
    restart: unless-stopped
    healthcheck:
      test: ["CMD", "node", "-e", "require('http').get('http://localhost:3000/health', r => process.exit(r.statusCode === 200 ? 0 : 1)).on('error', () => process.exit(1))"]
      interval: 10s
      timeout: 3s
      retries: 5
      start_period: 15s
```

### Auth-enabled deployment behind a reverse proxy

The game-server connector uses `WS /ws`. nginx must proxy that exact path to
the backend with HTTP Upgrade and `X-Real-IP $remote_addr`. Set
`GAME_CONNECTOR_CREDENTIAL_KEY` to a 32+ character deployment secret and
`GAME_CONNECTOR_TRUSTED_PROXY_IPS` to the exact nginx container IP; the
connector fails closed when either is absent. Its first frame is either
`connector.provision` (`schemaVersion: 1`) with the game runtime port, which
only pairs a uniquely matched master-list peer-IP-and-port tuple and stores the generated credential encrypted, or
`connector.authenticate` with that credential. An authenticated session may
register its bounded event list with `connector.features`.

Protected native plugin routes use the encrypted connector credential. Ordinary
server-list refreshes preserve that credential, and provisioning claims it
atomically. A `401` suspends protected-route polling for that server briefly
(with exponential retry delay); warnings include server id, name, host and
route, but never the credential. When that server still has an authenticated
connector session, the backend conditionally removes only the rejected
credential and sends `connector.reset`; Tools deletes its matching local
credential, reconnects, and provisions a replacement. A subsequent
authenticated connector session clears the suspension.

```yml
services:
  app:
    image: devidian/rw-manager-backend:latest
    container_name: rw-manager-backend-prod
    environment:
      NODE_ENV: production
      APP_DATA_ROOT: /appdata/rwman
      ENABLE_DATA: true
      MAP_TILE_ROOT: /appdata/rwman/map-tiles
      MAP_TILE_ROOT_URL: https://tiles.example.com/maps
      ENABLE_STORAGE: true
      ENABLE_AUTH: true
      FORCE_AUTH: true
      DEFAULT_USER_ROLE: user
      AUTH_SESSION_SECRET: change-me
      SUPER_ADMIN_ID: ""
      ENABLE_LOG_COLORS: true
      LOG_STYLE: detailed
    expose:
      - "3000"
    volumes:
      - ./app-data:/appdata/rwman
      - ./data:/appdata/rising-world/dedicated-server
      - ./cert:/app/cert
    restart: always
    healthcheck:
      test: ["CMD", "node", "-e", "require('http').get('http://localhost:3000/health', r => process.exit(r.statusCode === 200 ? 0 : 1)).on('error', () => process.exit(1))"]
      interval: 5s
      timeout: 3s
      retries: 5
      start_period: 15s

  nginx:
    image: nginx:stable
    container_name: rw-manager-backend-proxy
    ports:
      - "80:80"
      - "443:443"
    volumes:
      - ./nginx/nginx.conf:/etc/nginx/nginx.conf:ro
      - ./certbot/www:/var/www/certbot
      - ./certbot/conf:/etc/letsencrypt
    depends_on:
      app:
        condition: service_healthy
    restart: always
```

## Notes

* Application data is stored under `APP_DATA_ROOT`. It defaults to `./data`
  outside containers and `/appdata/rwman` in the published Docker image.
* The complete Rising World dedicated server root is expected at `SERVER_ROOT`;
  mounting only selected world data does not expose plugin inventory or maps.
* Ignored local deployment files are intentionally not treated as maintained repository examples.

### Server header images

Server headers are loaded through the Manager backend at `GET /api/data/server/:id/header`. Configure the Manager backend URL with HTTPS when serving the frontend over HTTPS. The backend fetches the stored game server URL at `/images/header` over HTTP or HTTPS; no game-server TLS setup is required. Deploy the backend endpoint before the frontend update. Headers require a configured Manager backend.

The public image endpoint accepts stored server IDs only, rejects redirects and non-raster content types, limits responses to 5 MiB and 5 seconds, and sets a five-minute browser cache. Unknown servers return 404; unavailable or invalid upstream images return 502.

### Native plugin versions

Native `/pluginlist` discovery accepts plain release versions and legacy manifest
`Version:` lines. Missing versions remain unknown; normal refresh updates cached
versions without resetting storage.

### OZ Events live delivery

An OZ Tools connector advertises `ozEvent` only when its OZ Events provider enables Manager live events. The backend acknowledges support with `ozEventsLive: true`. Older backends do not send this acknowledgement. The existing authenticated server-status WebSocket accepts `events.watch` to receive live events for all authorized servers. It first sends a complete `events.capabilities` snapshot, followed by `events.capability` updates. The existing `events.subscribe` and `events.unsubscribe` messages remain available for a single server. A subscription requires a valid bearer token with a verified Steam identity and that identity must be an administrator of the selected server. The authenticated connector establishes the originating server. Events are sent only to matching authorized subscriptions, and are not stored, logged, or replayed. Authorization is checked during delivery and periodically while idle. A connector disconnect or disabled feature cancels the subscription. High event volume is limited independently of other connector messages to 120 events per minute, with excess events discarded. Each watcher also discards new events when 16 authorization checks are already in progress.

Advanced Chat uses `/api/storage/advanced-chat` for verified server-scoped WebSocket access. The GameConnector checks membership, both consent purposes and game-side send permissions. The backend keeps up to 50 messages per server in memory and clears them when the connector reconnects or withdraws the feature. During a connector outage, previously verified members with valid Manager sessions may read history for up to 60 seconds. In-game consent changes during a partition reach the Manager after reconnection.
Advanced Chat accepts an optional plain-text `originIndicator` on version 1 messages. An empty string hides the message icon. Missing or invalid values keep the legacy origin display.
