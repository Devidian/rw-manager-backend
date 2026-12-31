## Unreleased

- Persist system offer file visibility in the authenticated Manager profile and update MongoDB user fields atomically.

- Keep known servers visible to verified players during export gaps. Permit current server admins to view general map overlays while retaining separate checks for player positions and personal history.

- Validate server-scoped ingredient price reads for the visual trader editor.

- Add verified server administrator access to OZ Shop trader management, scoped live invalidations and versioned item and recipe pages.

- Serve transparent gaps on published native layers and queue short tile bursts.

- Register public native maps through authenticated connector sessions, verify a terrain PNG and preserve existing sources until explicitly replaced.

- Serve OZ Map Renderer maps over the Manager's HTTPS API using per-server native endpoint allowlisting.
- Sample one approved image per public gallery with optional previous-image exclusion.
- Skip servers without Gallery in the current plugin inventory and limit slow sample requests to one second with a one-minute retry delay.
- Serve approved OZ Server Gallery pages and images to guests through a live, secured proxy.

- Show live status, counts, and public character names for discovered servers and collect separate anonymous hourly player statistics.

- Isolate public Steam ID masking from HTTP middleware so live projection can load it directly.

- Fetch `/info` for every master-list server, cache unapproved contact owners for Steam eligibility, and use the live `/info.name` as the server label.

- gate Steam account creation on consent-filtered player exports, live verified server contacts, or the superadmin ID; revoke confirmed losses without deleting servers.
- expose the stored server catalog publicly, including offline servers, and add a read-through guest online-name endpoint.
- close guest statistics, player, market, map overlay, and live routes across REST aliases and WebSockets; remove pin routes.

- accept authenticated `playerConsentRevoked` connector events to remove a server's matching player/statistics or strip map positions immediately, depending on purpose.

- add durable player ObjectId mappings, repeatable server/statistic references, and hourly Steam profile visibility checks.
- anonymize private and unchecked player names and UIDs in REST and both live channels; limit the server-admin exception to fresh native admin data and verified Steam accounts.
- require ObjectId player history paths and verified matching Steam identity for private history.

- require a valid session for player-server history and mask public Steam IDs for guests in REST and live status responses.
- prevent stale query-refresh snapshots from recreating merged source records.
- prefer online evidence and retain player UIDs when duplicate statistics overlap; record alias samples under the canonical ID.
- exclude default-named and entirely offline duplicate candidate groups.
- propose master-list server duplicates for super-admin review and merge selected entries into the earliest observed server ID.
- preserve former server IDs for links, favorites, and import identity while guarding against reused IP addresses.

- resolve Steam persona names on the backend and verify signed Steam OpenID callbacks before issuing sessions.
- expose cached public player-server history with available playtime and optional satellite map metadata.
- record successful account presence as an additive user timestamp for administrator views.
- remove account favorites with an atomic persisted operation before returning the updated user.

- Add authenticated map layers for marketplace criers and shop traders, including offers, wallet balances, current prices, and stock.
- Accept the NPC-market layer selector with the current Express route parser.
- Preserve plain native plugin-list versions alongside legacy manifest versions.
- Preserve connector credentials during master-list saves and bound retries of
  unauthorized protected native routes with server-aware diagnostics.
- Reset and reprovision a stale connector credential after a protected native-route 401 when its authenticated session is available.
- Reprovision a credential that can no longer be decrypted only after the trusted proxy resolves one exact game-server endpoint.
- Query Admin Utils native routes only when the game-owned plugin inventory exposes `OZ - Admin Utils`.
- Load renderer metadata from each server's external `mapUrl` when no compatible local map is available.

# Changelog

## Unreleased

### Fixed

* proxy server header images through the Manager API for HTTPS frontends, with bounded image downloads

### Added

* persist authenticated users' Global Intercom channel subscriptions and return them in user DTOs
* add authenticated server-scoped live map layer WebSocket invalidations
* refresh plugin map data only while the corresponding server has subscribers
* include changed and removed map entities in compatible live events
* stream dashboard server status snapshots and field deltas over one WebSocket
* enforce a configurable account favorite limit, defaulting to 50 servers

### Fixed

* normalize Marketplace listing timestamps exported as Unix milliseconds so zone offers are retained and shown on the map
* preserve explicitly configured server query URLs, including reverse-proxy path prefixes, during master-list refreshes
* derive Steam or Standalone platform labels from native player UIDs
* use only native Admin Utils routes for plugin inventory, map layers, server metadata, and complete persisted player data
* recover the native game plugin inventory from literal newlines in manifest
  strings and extract its comment-prefixed manifest version
* exclude persisted servers with invalid query URLs from the validated server-list response
* exclude persisted query URLs that fail Typia URL-format validation before serialization
* keep proxied map WebSockets alive with ping/pong health checks
* persist and publish offline status after failed scheduled query attempts

## [0.19.0](https://github.com/Devidian/rw-manager-backend/compare/rw-manager-backend-v0.18.0...rw-manager-backend-v0.19.0) (2026-12-31)


### Added

* **traders:** save system offer visibility in the signed-in profile ([d570385](https://github.com/Devidian/rw-manager-backend/commit/d570385c09699bf9fa62c981d6ca831c8d9123c7))

## [0.18.0](https://github.com/Devidian/rw-manager-backend/compare/rw-manager-backend-v0.17.0...rw-manager-backend-v0.18.0) (2026-12-31)


### Added

* support verified trader management and restore server and map visibility ([8294193](https://github.com/Devidian/rw-manager-backend/commit/8294193f4e5aece29eb6a4022a7dc7931e43db3a))

## [0.17.0](https://github.com/Devidian/rw-manager-backend/compare/rw-manager-backend-v0.16.0...rw-manager-backend-v0.17.0) (2026-12-26)


### Added

* **map:** integrate native map renderer with Manager ([aed48bc](https://github.com/Devidian/rw-manager-backend/commit/aed48bc25f54b942809494fa4e9d2f5a5c760726))
* **map:** register public native maps and serve transparent gaps ([078eacc](https://github.com/Devidian/rw-manager-backend/commit/078eacc7cdabc7f8827cb0f7b436aeb520fe2656))


### Documentation

* **agents:** require task-owned temporary resources and cleanup ([4519c70](https://github.com/Devidian/rw-manager-backend/commit/4519c70b9be539bdbbdcf54a2d892e00b707c527))


### Tests

* **manager:** cover map history, layer access and catalog administration ([603d668](https://github.com/Devidian/rw-manager-backend/commit/603d66810ec4ed569bdade5d79985d57bd2ee54f))

## [0.16.0](https://github.com/Devidian/rw-manager-backend/compare/rw-manager-backend-v0.15.0...rw-manager-backend-v0.16.0) (2026-12-20)


### Added

* sample one published image per server with bounded gallery requests ([60b459e](https://github.com/Devidian/rw-manager-backend/commit/60b459e886d232e9b8bb4cb9655d9e8bbb013041))

## [0.15.0](https://github.com/Devidian/rw-manager-backend/compare/rw-manager-backend-v0.14.1...rw-manager-backend-v0.15.0) (2026-12-20)


### Added

* support approved Server Gallery images and map access for guests ([bad7cf3](https://github.com/Devidian/rw-manager-backend/commit/bad7cf313a6ac1f717f1148892279625a33a9023))

## [0.14.1](https://github.com/Devidian/rw-manager-backend/compare/rw-manager-backend-v0.14.0...rw-manager-backend-v0.14.1) (2026-12-18)


### Fixed

* patch MongoDB, Handlebars, tar, cross-spawn and proxy-addr security advisories ([8e56365](https://github.com/Devidian/rw-manager-backend/commit/8e563653f593b68ba6154fcd9e6b0a4070cd5af8))

## [0.14.0](https://github.com/Devidian/rw-manager-backend/compare/rw-manager-backend-v0.13.0...rw-manager-backend-v0.14.0) (2026-12-13)


### Added

* support optional Advanced Chat origin indicators ([445ae1d](https://github.com/Devidian/rw-manager-backend/commit/445ae1d7dcea41812593284995975764963b1bb9))


### Tests

* retain all upstream chat authorization and failure cases ([35bacdf](https://github.com/Devidian/rw-manager-backend/commit/35bacdf42a419e86562de15dae600fad23d02e5b))

## [0.13.0](https://github.com/Devidian/rw-manager-backend/compare/rw-manager-backend-v0.12.1...rw-manager-backend-v0.13.0) (2026-12-10)


### Added

* add authenticated server chat ([2628281](https://github.com/Devidian/rw-manager-backend/commit/262828142a15815c38eb4ebfd8d5d8fff2cfc532))


### Tests

* cover chat access expiry and delivery failures ([611435b](https://github.com/Devidian/rw-manager-backend/commit/611435b32a184f9f67bd0b2540733aacf459824d))

## [0.12.1](https://github.com/Devidian/rw-manager-backend/compare/rw-manager-backend-v0.12.0...rw-manager-backend-v0.12.1) (2026-12-10)


### Fixed

* allow guest satellite imagery in map embeds ([ce7c1f0](https://github.com/Devidian/rw-manager-backend/commit/ce7c1f0277f1398e5025d8e3b97a77203de28aac))

## [0.12.0](https://github.com/Devidian/rw-manager-backend/compare/rw-manager-backend-v0.11.0...rw-manager-backend-v0.12.0) (2026-12-05)


### Added

* add boss configuration and game definitions ([c66099d](https://github.com/Devidian/rw-manager-backend/commit/c66099de647655b1579b91f1f6cec81cd0f9ec20))


### Tests

* cover boss configuration failure responses ([17a844d](https://github.com/Devidian/rw-manager-backend/commit/17a844da2eab1787bf5bb79fc846c500c6d3ae5e))

## [0.11.0](https://github.com/Devidian/rw-manager-backend/compare/rw-manager-backend-v0.10.0...rw-manager-backend-v0.11.0) (2026-11-28)


### Added

* stream authorized live events to server administrators ([9ac2a1d](https://github.com/Devidian/rw-manager-backend/commit/9ac2a1dc3bef777a8ed8c16b5f193fbfed1ae071))

## [0.10.0](https://github.com/Devidian/rw-manager-backend/compare/rw-manager-backend-v0.9.3...rw-manager-backend-v0.10.0) (2026-11-27)


### Added

* collect anonymous global player activity and discover live servers ([33b23e2](https://github.com/Devidian/rw-manager-backend/commit/33b23e2802dbc8a5e4b2bffeec80ab63bb9a408d))


### Tests

* cover discovery polling and global statistics validation ([22b1fc6](https://github.com/Devidian/rw-manager-backend/commit/22b1fc600df4e82481d4f0adec7f1fbb8f82a109))

## [0.9.3](https://github.com/Devidian/rw-manager-backend/compare/rw-manager-backend-v0.9.2...rw-manager-backend-v0.9.3) (2026-11-27)


### Changed

* remove the Manager Steam ID masking import cycle ([d621fac](https://github.com/Devidian/rw-manager-backend/commit/d621facfa466bc85961e08d1e735dd30155fe47b))
* share Manager map publication storage reads ([6061ebb](https://github.com/Devidian/rw-manager-backend/commit/6061ebb1d1e402cd3471ecdb47d9227c3bcd1a91))


### Documentation

* **codemap:** add repository navigation and maintenance workflow ([185b404](https://github.com/Devidian/rw-manager-backend/commit/185b404fcb8c4c2bc2f7faec07ebbaab465441ce))


### Maintenance

* checkpoint Yarn install state ([ad2f281](https://github.com/Devidian/rw-manager-backend/commit/ad2f281a375a3ea3cdfa172aabe119447eea9a61))
* **codex:** correct repository workflow references ([38a0164](https://github.com/Devidian/rw-manager-backend/commit/38a01647df1e9669c6b9d9ae62ee66544d89a4b8))

## [0.9.2](https://github.com/Devidian/rw-manager-backend/compare/rw-manager-backend-v0.9.1...rw-manager-backend-v0.9.2) (2026-11-18)


### Fixed

* coordinate Manager privacy, consent and server participation ([b5862f0](https://github.com/Devidian/rw-manager-backend/commit/b5862f066367557f38f5d0e91181fc7214212169))

## [0.9.1](https://github.com/Devidian/rw-manager-backend/compare/rw-manager-backend-v0.9.0...rw-manager-backend-v0.9.1) (2026-11-13)


### Fixed

* restrict player profiles and mask guest Steam IDs ([d645b1a](https://github.com/Devidian/rw-manager-backend/commit/d645b1ad69c67a19bd205a623aaf18946966e3c4))


### Documentation

* prepare Manager backend 0.9.1 stable release ([919b99c](https://github.com/Devidian/rw-manager-backend/commit/919b99cedc21919ebd39f0a50a140a23d1a5e549))

## [0.9.0](https://github.com/Devidian/rw-manager-backend/compare/rw-manager-backend-v0.8.0...rw-manager-backend-v0.9.0) (2026-11-11)


### Added

* add admin-reviewed server duplicate merging ([e989726](https://github.com/Devidian/rw-manager-backend/commit/e989726f3a6ea71ae8286c34f32051938a97662e))


### Fixed

* preserve online history when merging server duplicates ([ee04c6d](https://github.com/Devidian/rw-manager-backend/commit/ee04c6d5848dfb3158431a50f954459ff2a24005))
* prevent merged server records from returning during refresh ([4497934](https://github.com/Devidian/rw-manager-backend/commit/4497934835bde4f47d7733b191b846ed47bf4bc6))


### Documentation

* prepare Manager backend 0.9.0 stable release ([0d57ab5](https://github.com/Devidian/rw-manager-backend/commit/0d57ab5f564bba77de06292c3e8f0fa86de1006f))
* record backend RC rollout evidence ([7d02ff8](https://github.com/Devidian/rw-manager-backend/commit/7d02ff89cbe8f1943491bf6370a688f21e0da9e9))
* record duplicate repair acceptance and fix cleanup script ([622303c](https://github.com/Devidian/rw-manager-backend/commit/622303c9608b246245b5c9469fe06c62a37edb11))
* record final alias cleanup verification ([573a8a5](https://github.com/Devidian/rw-manager-backend/commit/573a8a5de69e78115278467d2fa480fc725d655c))


### Build

* publish backend images from stable v tags ([949415b](https://github.com/Devidian/rw-manager-backend/commit/949415b7d557553ec1c62ee8978ab7f35d1395e6))
* publish stable Manager backend Docker tags ([b710308](https://github.com/Devidian/rw-manager-backend/commit/b710308e4f1e8e0868f305726ad8c395d910d005))

## [0.8.0](https://github.com/Devidian/rw-manager-backend/compare/rw-manager-backend-v0.7.0...rw-manager-backend-v0.8.0) (2026-10-26)


### Added

* migrate manager storage to MongoDB ([7519382](https://github.com/Devidian/rw-manager-backend/commit/7519382e09c46531024a9dcf8db57309474ff19d))
* prepare intercom channel preference RC 0.8.0-rc.1 ([7566c7e](https://github.com/Devidian/rw-manager-backend/commit/7566c7e05e79ed10a8a773f7e290d636f79c9885))
* prepare manager backend RC 0.8.0-rc.2 ([4b0a250](https://github.com/Devidian/rw-manager-backend/commit/4b0a250efb148fc29cbfb5c0b9a3edc2b5a17994))
* preserve Steam display names ([72b2052](https://github.com/Devidian/rw-manager-backend/commit/72b205240bd9a07686215f275c75e0f0b7a4f640))


### Fixed

* persist manager presence and unpinned favorites ([0ec0da4](https://github.com/Devidian/rw-manager-backend/commit/0ec0da4a6365589d6931e0a5900c06a6bc2b33cf))
* preserve existing Mongo records during migration ([01fb050](https://github.com/Devidian/rw-manager-backend/commit/01fb050d74737bdabcfdbd12b2e95ac819528c78))
* verify Steam login and resolve persona server-side for rc.3 ([e8cd6a5](https://github.com/Devidian/rw-manager-backend/commit/e8cd6a598f209e6c52958064b221a5250c823cb0))


### Documentation

* archive completed manager backend plans ([3b96a58](https://github.com/Devidian/rw-manager-backend/commit/3b96a585d2d8e2de58a40ee2e03ee3bcd94c9bfa))
* prepare accepted backend 0.8.0 stable release ([c569d20](https://github.com/Devidian/rw-manager-backend/commit/c569d206b4e7ed3a74222be29f3cdd49d2fe072a))
* record Steam RC production validation and key rotation ([8414169](https://github.com/Devidian/rw-manager-backend/commit/84141697dcc38f56be055b5384ba8727c501de48))

## [0.7.0](https://github.com/Devidian/rw-manager-backend/compare/rw-manager-backend-v0.6.1...rw-manager-backend-v0.7.0) (2026-09-11)


### Added

* add global marketplace API rc ([ee1b16c](https://github.com/Devidian/rw-manager-backend/commit/ee1b16ce8dbc38594fe17e3345b1ebe2c791c2fe))
* add manager map history and release status ([575bd45](https://github.com/Devidian/rw-manager-backend/commit/575bd450e49bfc467c1c04ebed02dab814440371))
* expose global marketplace map data for rc ([049bc45](https://github.com/Devidian/rw-manager-backend/commit/049bc4587d91265dab31db1931633e7ef39383e3))
* expose NPC market map layers ([b20dac7](https://github.com/Devidian/rw-manager-backend/commit/b20dac722e8634b306a979d0bd1b1d290f2afd23))


### Fixed

* harden native plugin access recovery ([6c80c83](https://github.com/Devidian/rw-manager-backend/commit/6c80c831a620f89ef9a3c5d8c5169274292a2cef))
* load map metadata from renderer URL ([6f3e207](https://github.com/Devidian/rw-manager-backend/commit/6f3e20779cecada53238baf9f5194fdbaee5cc41))
* proxy server header images through manager API ([5d6b01d](https://github.com/Devidian/rw-manager-backend/commit/5d6b01d1e70bf13528b5867288d4854ff3ab68dc))
* recover connector credentials and gate admin routes ([fe37802](https://github.com/Devidian/rw-manager-backend/commit/fe378025208c1848329d118836a57f40657ba7d8))
* reprovision stale connector credentials ([190cd1e](https://github.com/Devidian/rw-manager-backend/commit/190cd1e4cdc56984b97eaad414c582555e74fbff))
* start NPC market routes with Express 5 ([a5fc304](https://github.com/Devidian/rw-manager-backend/commit/a5fc304ef6f918712d555cc03fb408dd4e07be4b))


### Maintenance

* **deps:** bump brace-expansion ([f6fac60](https://github.com/Devidian/rw-manager-backend/commit/f6fac609c60c1d12e2568d3401b788d47bf68449))
* **main:** release rw-manager-backend 0.6.1 ([9da0744](https://github.com/Devidian/rw-manager-backend/commit/9da0744d2df4a9a68b0229d7c008717b6873fa35))
* **main:** release rw-manager-backend 0.6.1 ([d71f64b](https://github.com/Devidian/rw-manager-backend/commit/d71f64bbcb08273774ca03e160576c6b3ba400f0))
* **main:** release rw-manager-backend 0.6.1 ([ba625c9](https://github.com/Devidian/rw-manager-backend/commit/ba625c9a7745ed8017fe04e5e8d0f2c92396ce72))
* **main:** release rw-manager-backend 0.6.1 ([9ec9c41](https://github.com/Devidian/rw-manager-backend/commit/9ec9c41d84ae2fd619167a5da8ecd484be8b998f))
* prepare 0.7.0 release ([f1b8750](https://github.com/Devidian/rw-manager-backend/commit/f1b87508f868cd67a99b794d7cfa59785a97bd06))


### Tests

* cover marketplace map exports ([6604d2e](https://github.com/Devidian/rw-manager-backend/commit/6604d2e104105dfc5ab2167b21d9be9c3e552614))
* cover plugin release inventory response ([de1cd90](https://github.com/Devidian/rw-manager-backend/commit/de1cd902e87da0b2df0e180335c649889fc57046))
* restore coverage gate ([a8e736f](https://github.com/Devidian/rw-manager-backend/commit/a8e736fddedf4ecd16663a71e70d50847d33b5c1))

## [0.6.1](https://github.com/Devidian/rw-manager-backend/compare/rw-manager-backend-v0.6.1...rw-manager-backend-v0.6.1) (2026-09-09)


### Added

* add manager map history and release status ([575bd45](https://github.com/Devidian/rw-manager-backend/commit/575bd450e49bfc467c1c04ebed02dab814440371))


### Fixed

* harden native plugin access recovery ([6c80c83](https://github.com/Devidian/rw-manager-backend/commit/6c80c831a620f89ef9a3c5d8c5169274292a2cef))
* load map metadata from renderer URL ([6f3e207](https://github.com/Devidian/rw-manager-backend/commit/6f3e20779cecada53238baf9f5194fdbaee5cc41))
* proxy server header images through manager API ([5d6b01d](https://github.com/Devidian/rw-manager-backend/commit/5d6b01d1e70bf13528b5867288d4854ff3ab68dc))
* recover connector credentials and gate admin routes ([fe37802](https://github.com/Devidian/rw-manager-backend/commit/fe378025208c1848329d118836a57f40657ba7d8))
* reprovision stale connector credentials ([190cd1e](https://github.com/Devidian/rw-manager-backend/commit/190cd1e4cdc56984b97eaad414c582555e74fbff))


### Maintenance

* **deps:** bump brace-expansion ([f6fac60](https://github.com/Devidian/rw-manager-backend/commit/f6fac609c60c1d12e2568d3401b788d47bf68449))
* **main:** release rw-manager-backend 0.6.1 ([ba625c9](https://github.com/Devidian/rw-manager-backend/commit/ba625c9a7745ed8017fe04e5e8d0f2c92396ce72))
* **main:** release rw-manager-backend 0.6.1 ([9ec9c41](https://github.com/Devidian/rw-manager-backend/commit/9ec9c41d84ae2fd619167a5da8ecd484be8b998f))


### Tests

* cover plugin release inventory response ([de1cd90](https://github.com/Devidian/rw-manager-backend/commit/de1cd902e87da0b2df0e180335c649889fc57046))
* restore coverage gate ([a8e736f](https://github.com/Devidian/rw-manager-backend/commit/a8e736fddedf4ecd16663a71e70d50847d33b5c1))

## [0.6.1](https://github.com/Devidian/rw-manager-backend/compare/rw-manager-backend-v0.6.1...rw-manager-backend-v0.6.1) (2026-09-08)


### Added

* add manager map history and release status ([575bd45](https://github.com/Devidian/rw-manager-backend/commit/575bd450e49bfc467c1c04ebed02dab814440371))


### Fixed

* harden native plugin access recovery ([6c80c83](https://github.com/Devidian/rw-manager-backend/commit/6c80c831a620f89ef9a3c5d8c5169274292a2cef))
* load map metadata from renderer URL ([6f3e207](https://github.com/Devidian/rw-manager-backend/commit/6f3e20779cecada53238baf9f5194fdbaee5cc41))
* proxy server header images through manager API ([5d6b01d](https://github.com/Devidian/rw-manager-backend/commit/5d6b01d1e70bf13528b5867288d4854ff3ab68dc))
* recover connector credentials and gate admin routes ([fe37802](https://github.com/Devidian/rw-manager-backend/commit/fe378025208c1848329d118836a57f40657ba7d8))
* reprovision stale connector credentials ([190cd1e](https://github.com/Devidian/rw-manager-backend/commit/190cd1e4cdc56984b97eaad414c582555e74fbff))


### Tests

* cover plugin release inventory response ([de1cd90](https://github.com/Devidian/rw-manager-backend/commit/de1cd902e87da0b2df0e180335c649889fc57046))

## [0.6.1](https://github.com/Devidian/rw-manager-backend/compare/rw-manager-backend-v0.6.0...rw-manager-backend-v0.6.1) (2026-09-05)


### Added

* add game connector player status transport ([72932e7](https://github.com/Devidian/rw-manager-backend/commit/72932e7dd1bbd6e1c679040861493eab4a87fbf1))
* map city and leasehold claim colors ([a514ee8](https://github.com/Devidian/rw-manager-backend/commit/a514ee8fe51bf21597c4b931564fd3e2791a9522))
* publish native plugin routes in rc ([a0cf1f8](https://github.com/Devidian/rw-manager-backend/commit/a0cf1f86bb7a2186c10d01c03ee259b30eb4e6bb))
* refresh online players by activity ([ad8b2fc](https://github.com/Devidian/rw-manager-backend/commit/ad8b2fcefebb907661c9c228e900db9e5b2c256b))
* secure game connector pairing ([124695a](https://github.com/Devidian/rw-manager-backend/commit/124695a08d08ac162b819f824c83cb9d8684e7bd))


### Fixed

* align persisted query URL validation with typia ([a1754f1](https://github.com/Devidian/rw-manager-backend/commit/a1754f17490a1522b7cd633111602a03ca25b869))
* classify native player platforms ([3abb3bd](https://github.com/Devidian/rw-manager-backend/commit/3abb3bddb7c2da18a6f504cc29dc8cf47d0d967f))
* complete native manager migration ([1fa9446](https://github.com/Devidian/rw-manager-backend/commit/1fa9446c5f2b8e9f2e79066ab82c19763bddc078))
* flush connector provisioning response ([74c5e19](https://github.com/Devidian/rw-manager-backend/commit/74c5e198b1acd0fb7d67ad44394c28c2de623735))
* keep rc images off stable tags ([0f2d496](https://github.com/Devidian/rw-manager-backend/commit/0f2d49662c104fd97eb32bf3b7569ba04a34870e))
* normalize persisted query URLs before serialization ([b0e8b56](https://github.com/Devidian/rw-manager-backend/commit/b0e8b563b5e927b5018410cd11035951b02f9a58))
* preserve explicit server query URLs ([43fc670](https://github.com/Devidian/rw-manager-backend/commit/43fc6700c0f9f92000116608d9421ddaa88a716c))
* recover native plugin manifest versions ([ecbcc75](https://github.com/Devidian/rw-manager-backend/commit/ecbcc75c536466fd034d6aa44f1e2ba841e466e8))
* retain marketplace offers with Unix timestamps ([0a5b0cf](https://github.com/Devidian/rw-manager-backend/commit/0a5b0cf2f7da1a5716889de34f641ef05a8ace45))
* skip servers with invalid query URLs ([28f642d](https://github.com/Devidian/rw-manager-backend/commit/28f642de65e2cf47aaa5762ba72edc97249ffb16))
* use game player list for online status ([1c14f73](https://github.com/Devidian/rw-manager-backend/commit/1c14f73ec5ba1d713244280b30f9d1f71fa33f4a))


### Documentation

* record city color rc deployment ([885330a](https://github.com/Devidian/rw-manager-backend/commit/885330a75e1dff5e3c4b577f6bffd00692bc5ef8))


### Maintenance

* prepare backend 0.6.1 release ([e98b02e](https://github.com/Devidian/rw-manager-backend/commit/e98b02eb3dc991cad4a5a54ae5ba97c753a5148c))

## [0.6.0](https://github.com/Devidian/rw-manager-backend/compare/rw-manager-backend-v0.5.0...rw-manager-backend-v0.6.0) (2026-08-04)


### Added

* stream dashboard server status updates ([d9a3064](https://github.com/Devidian/rw-manager-backend/commit/d9a30640cf5bc0033f49f28b81af2ff1dd2f26e9))
* stream server-scoped map invalidations ([a11a968](https://github.com/Devidian/rw-manager-backend/commit/a11a96848c90921eedc78d929e44a5b044ec0cf6))


### Fixed

* publish fresh bridge player presence ([8fb567e](https://github.com/Devidian/rw-manager-backend/commit/8fb567e94f6c2704fbf78fc41d91c7b4c259a993))
* reconcile servers by endpoint identity ([cdbc141](https://github.com/Devidian/rw-manager-backend/commit/cdbc14119d8dfbd1c7304731a53b7c70aa568a9b))
* refresh player map layer cache every 30 seconds ([2563cf8](https://github.com/Devidian/rw-manager-backend/commit/2563cf80c617ab0bda03a944b9c08b84fe34a3b8))
* stream live map entity deltas ([39f9500](https://github.com/Devidian/rw-manager-backend/commit/39f9500d862ca5e2da5a200b372d0232cbadf07d))


### Build

* update action versions ([2f06624](https://github.com/Devidian/rw-manager-backend/commit/2f06624233ac7e0b0bd1d08833c188e39f6a4d56))


### Maintenance

* add codex custom agents ([b805918](https://github.com/Devidian/rw-manager-backend/commit/b8059189c23ca87415f2de8a40c66ef97ef242df))

## [0.5.0](https://github.com/Devidian/rw-manager-backend/compare/rw-manager-backend-v0.4.0...rw-manager-backend-v0.5.0) (2026-07-06)


### Added

* add GPS map marker layer API ([430c9f5](https://github.com/Devidian/rw-manager-backend/commit/430c9f5273640efff6ea1a4fffa88593acf65d2e))
* add online map layer APIs ([d52c6fb](https://github.com/Devidian/rw-manager-backend/commit/d52c6fbb2a1741ad3c241c912ca93ab512c6da2e))
* plugin list & map (WIP) ([ae97b15](https://github.com/Devidian/rw-manager-backend/commit/ae97b1517efbbdb390f1bf9ca20de6fbbae6009a))
* release manager map layer updates ([e94daa9](https://github.com/Devidian/rw-manager-backend/commit/e94daa9a550d9cfe3e093e590dbbf43068945df8))
* render map tiles with semantic colors ([8edc092](https://github.com/Devidian/rw-manager-backend/commit/8edc092f06e1cbcc0beb82db0d1d57d348e724b2))


### Fixed

* compile typia transforms deterministically ([1b2d9af](https://github.com/Devidian/rw-manager-backend/commit/1b2d9af6a2b96a2f0009f0c408a1334c21ad9722))
* correct live map layer alignment ([9a94c74](https://github.com/Devidian/rw-manager-backend/commit/9a94c7407cb300766da79586df15f7f5311cdd3d))
* gh action workflow ([b0007e2](https://github.com/Devidian/rw-manager-backend/commit/b0007e204ec1b94d0ef947cddf9f4cc758b4c090))
* read plugin metadata from release jars ([f3eb3d9](https://github.com/Devidian/rw-manager-backend/commit/f3eb3d9d862b732c9be713cba8619f7402788d39))
* refine forest and arctic map colors ([2aad3d8](https://github.com/Devidian/rw-manager-backend/commit/2aad3d858a23ac8b367c7d888ae0b5cd433532e9))
* render water and LOD vegetation colors ([16b283a](https://github.com/Devidian/rw-manager-backend/commit/16b283aa12a7158f6581beefdb20fdacb45b9c81))
* startup without database ([da69222](https://github.com/Devidian/rw-manager-backend/commit/da692227f510c49cb7e321df6a69d264295961a3))
* test failed mkdir ([0857af4](https://github.com/Devidian/rw-manager-backend/commit/0857af49f92ecce81bb9c3f4a8bc77dec3f2145b))


### Changed

* agent refactoring according to AGENTS.md ([22f5314](https://github.com/Devidian/rw-manager-backend/commit/22f5314df8fdb367a25c0abcad01d6402ae43a07))


### Maintenance

* checkpoint backend repository migration ([5a178a1](https://github.com/Devidian/rw-manager-backend/commit/5a178a1b13b30f06dec6dd365b30b02e1f11ee21))
* **deps:** bump @babel/core ([1eac447](https://github.com/Devidian/rw-manager-backend/commit/1eac44788449f39fa5dea2a2e5287865cb5661c6))
* **deps:** bump @babel/core from 7.29.0 to 7.29.7 in the npm_and_yarn group across 1 directory ([102b7b7](https://github.com/Devidian/rw-manager-backend/commit/102b7b7153291628f48bcf21487c6019d7c05e11))
* **deps:** bump form-data from 4.0.5 to 4.0.6 in the npm_and_yarn group across 1 directory ([e2454eb](https://github.com/Devidian/rw-manager-backend/commit/e2454ebf7c3d6857ffb95152bc412da3ea79215c))
* **deps:** bump form-data in the npm_and_yarn group across 1 directory ([b194c33](https://github.com/Devidian/rw-manager-backend/commit/b194c338f309c4749e949827c0723f0e007c9b2b))
* **deps:** bump js-yaml from 3.14.2 to 3.15.0 in the npm_and_yarn group across 1 directory ([e7693ca](https://github.com/Devidian/rw-manager-backend/commit/e7693cad0a79f4cbe1082bb89544feb79fe1e781))
* **deps:** bump js-yaml in the npm_and_yarn group across 1 directory ([c85ddf2](https://github.com/Devidian/rw-manager-backend/commit/c85ddf2c0bd735f90686a3be04309a16d613de55))
* **deps:** bump minimatch from 3.1.2 to 3.1.5 in the npm_and_yarn group across 1 directory ([d793b12](https://github.com/Devidian/rw-manager-backend/commit/d793b12dc2810c79b5c0ff476a974b2cde9d9711))
* **deps:** bump minimatch in the npm_and_yarn group across 1 directory ([1b62baf](https://github.com/Devidian/rw-manager-backend/commit/1b62baf593413a0e804bdeb33a72d673de98c721))
* **deps:** bump the npm_and_yarn group across 1 directory with 9 updates ([59d7335](https://github.com/Devidian/rw-manager-backend/commit/59d7335c2eaa0a0f6ec7397222f904a4cb62e661))
* **deps:** bump the npm_and_yarn group across 1 directory with 9 updates ([a95c7c0](https://github.com/Devidian/rw-manager-backend/commit/a95c7c03ab1ef093e8d520313895b9089338f0f8))
* **main:** release rw-manager-backend 0.2.0 ([4906c1e](https://github.com/Devidian/rw-manager-backend/commit/4906c1e2ee28609473720d4cb5a8296617c402c5))
* **main:** release rw-manager-backend 0.2.0 ([d3406c6](https://github.com/Devidian/rw-manager-backend/commit/d3406c63b2c4803263bfdef5ef97705e581b8b8a))
* **main:** release rw-manager-backend 0.3.0 ([7c71ad0](https://github.com/Devidian/rw-manager-backend/commit/7c71ad0319788e46a098478c0a4355767a04c868))
* **main:** release rw-manager-backend 0.3.0 ([cdd3145](https://github.com/Devidian/rw-manager-backend/commit/cdd31458338b6a6e97f16b696627b01c617849c0))


### Tests

* cover backend statistics branches ([ca66b3e](https://github.com/Devidian/rw-manager-backend/commit/ca66b3efc3890eab51123db4cf0b87005aeb55e6))

## [0.3.0](https://github.com/Devidian/rw-manager-backend/compare/rw-manager-backend-v0.2.0...rw-manager-backend-v0.3.0) (2026-07-01)


### Added

* add GPS map marker layer API ([430c9f5](https://github.com/Devidian/rw-manager-backend/commit/430c9f5273640efff6ea1a4fffa88593acf65d2e))
* add online map layer APIs ([d52c6fb](https://github.com/Devidian/rw-manager-backend/commit/d52c6fbb2a1741ad3c241c912ca93ab512c6da2e))
* render map tiles with semantic colors ([8edc092](https://github.com/Devidian/rw-manager-backend/commit/8edc092f06e1cbcc0beb82db0d1d57d348e724b2))


### Fixed

* compile typia transforms deterministically ([1b2d9af](https://github.com/Devidian/rw-manager-backend/commit/1b2d9af6a2b96a2f0009f0c408a1334c21ad9722))
* correct live map layer alignment ([9a94c74](https://github.com/Devidian/rw-manager-backend/commit/9a94c7407cb300766da79586df15f7f5311cdd3d))
* read plugin metadata from release jars ([f3eb3d9](https://github.com/Devidian/rw-manager-backend/commit/f3eb3d9d862b732c9be713cba8619f7402788d39))
* refine forest and arctic map colors ([2aad3d8](https://github.com/Devidian/rw-manager-backend/commit/2aad3d858a23ac8b367c7d888ae0b5cd433532e9))
* render water and LOD vegetation colors ([16b283a](https://github.com/Devidian/rw-manager-backend/commit/16b283aa12a7158f6581beefdb20fdacb45b9c81))


### Maintenance

* **deps:** bump @babel/core ([1eac447](https://github.com/Devidian/rw-manager-backend/commit/1eac44788449f39fa5dea2a2e5287865cb5661c6))
* **deps:** bump @babel/core from 7.29.0 to 7.29.7 in the npm_and_yarn group across 1 directory ([102b7b7](https://github.com/Devidian/rw-manager-backend/commit/102b7b7153291628f48bcf21487c6019d7c05e11))
* **deps:** bump form-data from 4.0.5 to 4.0.6 in the npm_and_yarn group across 1 directory ([e2454eb](https://github.com/Devidian/rw-manager-backend/commit/e2454ebf7c3d6857ffb95152bc412da3ea79215c))
* **deps:** bump form-data in the npm_and_yarn group across 1 directory ([b194c33](https://github.com/Devidian/rw-manager-backend/commit/b194c338f309c4749e949827c0723f0e007c9b2b))
* **deps:** bump js-yaml from 3.14.2 to 3.15.0 in the npm_and_yarn group across 1 directory ([e7693ca](https://github.com/Devidian/rw-manager-backend/commit/e7693cad0a79f4cbe1082bb89544feb79fe1e781))
* **deps:** bump js-yaml in the npm_and_yarn group across 1 directory ([c85ddf2](https://github.com/Devidian/rw-manager-backend/commit/c85ddf2c0bd735f90686a3be04309a16d613de55))
* **deps:** bump the npm_and_yarn group across 1 directory with 9 updates ([59d7335](https://github.com/Devidian/rw-manager-backend/commit/59d7335c2eaa0a0f6ec7397222f904a4cb62e661))
* **deps:** bump the npm_and_yarn group across 1 directory with 9 updates ([a95c7c0](https://github.com/Devidian/rw-manager-backend/commit/a95c7c03ab1ef093e8d520313895b9089338f0f8))

## [0.2.0](https://github.com/Devidian/rw-manager-backend/compare/rw-manager-backend-v0.1.0...rw-manager-backend-v0.2.0) (2026-06-12)


### Added

* plugin list & map (WIP) ([ae97b15](https://github.com/Devidian/rw-manager-backend/commit/ae97b1517efbbdb390f1bf9ca20de6fbbae6009a))


### Fixed

* gh action workflow ([b0007e2](https://github.com/Devidian/rw-manager-backend/commit/b0007e204ec1b94d0ef947cddf9f4cc758b4c090))
* startup without database ([da69222](https://github.com/Devidian/rw-manager-backend/commit/da692227f510c49cb7e321df6a69d264295961a3))
* test failed mkdir ([0857af4](https://github.com/Devidian/rw-manager-backend/commit/0857af49f92ecce81bb9c3f4a8bc77dec3f2145b))


### Changed

* agent refactoring according to AGENTS.md ([22f5314](https://github.com/Devidian/rw-manager-backend/commit/22f5314df8fdb367a25c0abcad01d6402ae43a07))


### Maintenance

* checkpoint backend repository migration ([5a178a1](https://github.com/Devidian/rw-manager-backend/commit/5a178a1b13b30f06dec6dd365b30b02e1f11ee21))
* **deps:** bump minimatch from 3.1.2 to 3.1.5 in the npm_and_yarn group across 1 directory ([d793b12](https://github.com/Devidian/rw-manager-backend/commit/d793b12dc2810c79b5c0ff476a974b2cde9d9711))
* **deps:** bump minimatch in the npm_and_yarn group across 1 directory ([1b62baf](https://github.com/Devidian/rw-manager-backend/commit/1b62baf593413a0e804bdeb33a72d673de98c721))

## Changelog

All notable changes to this project will be documented in this file.

The format follows Common Changelog principles and the project uses Semantic Versioning.

## Unreleased

### Fixed

* identify master-list servers by their IP and port instead of the transient
  anonymous Steam server ID, and replace the server Steam-ID index with a
  unique endpoint index.

### Added

* Project-level agent rules aligned with the current TypeScript, Docker, Yarn, and release workflow.
* GitHub Actions workflows for CI, release PR automation, and Docker Hub publishing.
* A project-specific multi-agent configuration for architecture, API, persistence, testing, and release tasks.
* Jest ESM test configuration for the existing TypeScript test setup.
* Planning rules for agents in `PLANS.md`.
* Stronger documentation governance for `README.md` and Docker Compose examples.
* A minimum automated test coverage rule of 90 percent.
* CI parity with the Docker build by running the Typia setup step before build and test execution.
* A generated Jest test suite for the current service, db, mapper, and utility code paths with enforced coverage above 90 percent.
* Read-only plugin inventory and secure PNG tile routes under
  `/api/data/server`.
* Opt-in schema-5 map renderer with read-only Admin Utils source polling,
  backend-owned rendering state, native `2x2` chunk tiles, incremental parent
  pyramid, and atomic backend-local output.
* Read-only schema-1 map layer APIs for sectors, Land Claim areas, claim
  sales, Marketplace/Shop area flags, local offers, and privacy-filtered
  player positions.

### Changed

* Replaced plugin-generated schema-4 map output with backend-owned schema-5
  rendering and tile serving.
* Corrected online-map sector geometry to 256 chunks per axis, moved the
  renderer water threshold down to `Y=91`, and delegated online player status
  to each frontend server entry's existing player-list data.
* Migrated local package-manager execution from the obsolete Yarn 1 path file
  to the declared Yarn 4/Corepack baseline.
* Server list responses now include the latest cached live status fields from
  periodic query refreshes, including online status and player-list data.
