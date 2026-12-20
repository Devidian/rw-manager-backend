# OZ Server Gallery

Provide read-only guest gallery and map metadata for public, paired catalog
servers. The game plugin owns screenshot storage, consent checks, moderation
and publication. Manager Backend forwards approved content to the Manager
frontend without exposing game-server credentials or endpoints.

- [x] Add offset-paginated metadata and live JPEG proxy routes.
- [x] Allowlist public image metadata and bound upstream work and body sizes.
- [x] Verify that an upstream denial invalidates a previously usable image URL.
- [x] Verify paired guest gallery and map responses. The user confirmed live unpublishing.
- [ ] Check consent withdrawal, deletion and disabling publication through the paired Manager separately.

Manager sends `Cache-Control: no-store` for metadata and images. Each request
rechecks the game route. Unknown, unsupported, private, blocked, or unreachable
servers return unavailable content. Manager stores no gallery data. A renderer
serving stale tiles after a world switch cannot be detected from the version 1
gallery payload.

Rollback removes both Manager gallery routes or restores the previous backend
build. This changes neither game-world data nor Manager database schema.
