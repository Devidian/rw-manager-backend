# Boss configuration and shared definitions

Status: implementation and isolated Development integration verified, 2026-12-04.

## Objective and boundaries

Route authenticated administrator requests over the current server connector and persist compatible global item, NPC and clothing definitions in MongoDB. OZ Bosses owns domain validation and storage. The Manager never persists boss configuration. Name group editing uses a separate connector capability so older Bosses plugins retain boss and loot editing.

## Work

- [x] Correlated, bounded connector requests, including timeout and disconnection handling.
- [x] Verified server administrator authorization for every request.
- [x] Exact version and format definition cache, concurrent request deduplication and explicit refresh.
- [x] Targeted authorization, connector and cache checks plus owner build and tests.
- [ ] Verify clothing catalog and independent name-group capability on Development.

## Risks and validation

A timed-out mutation may have completed and must be reconciled by reading authoritative state. Previous peers remain unsupported unless they advertise the new capability. Cache only definitions explicitly declared global, validate metadata and payload before persistence, and isolate server-specific data. Test socket replacement, failures and incompatible metadata. Rollback by reverting the backend changes; existing collections and connectors continue to operate independently.

Local validation on 2026-12-04 passed the TypeScript build and 66 test suites with 342 tests, including connector and verified administrator coverage. The isolated Development Manager used the normal API router, a native TLS game connection and MongoDB. Item and NPC export, configuration CRUD, reference blocking, stale revisions, reload and restart persistence, and feature withdrawal all passed.
