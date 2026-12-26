# Native renderer in the Manager

Phase 4 covers the Manager backend. OZ Map Renderer owns game HTTP publication.
The Manager uses its existing map DTO and requires an authenticated catalog endpoint or an operator-approved override and an explicit public HTTPS origin before it fetches native maps.

- [x] Resolve the exact native root and schema-6 Atlas templates.
- [x] Serve bounded terrain and satellite requests through the Manager API.
- [x] Verify native and external routes, conditional responses and failure handling.
- [ ] Verify both layers through an HTTPS Manager against a live game server.

The relay accepts only a fixed map root for each public, unblocked server. It
rejects redirects and bounds upstream request time, concurrency and payload
size. Clearing the native renderer settings disables the relay. Existing
external maps keep their current configuration.

`yarn build` and the initial 403 tests passed on Node 24. The integration suite uses the
Manager API routers and a local native HTTP fixture. It checks the generated
HTTPS templates, both image layers, conditional requests and failure recovery.
For runtime acceptance, configure a live native endpoint as described in the
[README](../../README.md#maps-from-oz-map-renderer). Open the regular and
embedded Manager maps, switch between terrain and satellite, and check that
the browser fetches PNGs over the Manager HTTPS origin and revalidates cached
tiles with HTTP 304. Repeat with an external renderer server.

## Automatic publication

The isolated HTTPS embed loaded Java Atlas terrain and satellite tiles in Chromium through a loopback fixture. The test authenticated over WSS, intercepted the catalog HTTP target locally, checked a decoded terrain pixel and received HTTP 404 after feature withdrawal. The running game connector, real reverse proxy and public network remain live acceptance tasks.
