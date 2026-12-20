import { findServerById, listServers } from '../db/manager-store.js';
import type { GalleryImage, GalleryImageMetadata, ServerGalleryResponse } from '../dto/server-gallery-response.js';
import type { ServerConfig } from '../interfaces/server-config.js';
import { readBoundedResponseBody } from '../utils/bounded-response-body.js';
import { fetchNativePluginResponse } from './native-plugin-request-service.js';
import { getCachedPluginData } from './plugin-data-cache-service.js';
import { hasNativePluginRoute } from './native-plugin-list.js';

const GALLERY_PLUGIN = 'oz---server-gallery';
const GALLERY_ROUTE = `plugins/${GALLERY_PLUGIN}/gallery`;
const SAMPLE_TIMEOUT_MS = 1_000;
const RETRY_DELAY_MS = 60_000;
const retryAfter = new Map<string, number>();
const GALLERY_WIRE_VERSION = 1;
const MAX_PAGE_BYTES = 1024 * 1024;
const MAX_IMAGE_BYTES = { main: 16 * 1024 * 1024, thumbnail: 2 * 1024 * 1024 };
const MAX_IN_FLIGHT = 16;
let inFlight = 0;

const protectedOptions = { requireAuthorization: true, missingExpected: true };
const unavailable: ServerGalleryResponse = {
  available: false, mapLayerAvailable: false, items: [], nextOffset: null,
};
const imageIdPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

export type GalleryImageVariant = keyof typeof MAX_IMAGE_BYTES;

export function isGalleryImageId(value: unknown): value is string {
  return typeof value === 'string' && imageIdPattern.test(value);
}

function pluginUrl(server: ServerConfig, route: string, query: Record<string, string>): string | undefined {
  try {
    const base = new URL(server.queryUrl);
    if (!['http:', 'https:'].includes(base.protocol) || base.username || base.password) return undefined;
    base.pathname = base.pathname.replace(/\/+$/, '') + '/';
    const url = new URL(route, base);
    url.search = new URLSearchParams(query).toString();
    return url.href;
  } catch {
    return undefined;
  }
}

async function requestGallery<T>(
  serverId: string,
  route: string,
  query: Record<string, string>,
  read: (response: Response) => Promise<T>,
  sampling = false,
): Promise<T | undefined> {
  if (inFlight >= MAX_IN_FLIGHT) return undefined;
  inFlight++;
  try {
    const server = await findServerById(serverId);
    if (!server?.public || server.blocked) return undefined;
    const url = pluginUrl(server, route, query);
    if (!url) return undefined;
    const signal = sampling ? AbortSignal.timeout(SAMPLE_TIMEOUT_MS) : undefined;
    const response = await fetchNativePluginResponse(server, url, read, { ...protectedOptions, signal });
    if (response.ok && route === GALLERY_ROUTE) retryAfter.delete(serverId);
    if (sampling && !response.ok && !response.error.startsWith('NATIVE_')) {
      retryAfter.set(serverId, Date.now() + RETRY_DELAY_MS);
    }
    return response.ok ? response.data : undefined;
  } finally {
    inFlight--;
  }
}

function parseMetadata(item: unknown): GalleryImageMetadata | undefined {
  if (!item || typeof item !== 'object') return undefined;
  const { id, title, description, capturedAtMs, x, y, z } = item as Partial<GalleryImageMetadata>;
  if (!isGalleryImageId(id) || typeof title !== 'string' || title.length > 256
    || typeof description !== 'string' || description.length > 2048
    || typeof capturedAtMs !== 'number' || !Number.isSafeInteger(capturedAtMs) || capturedAtMs < 0
    || typeof x !== 'number' || !Number.isFinite(x)
    || typeof y !== 'number' || !Number.isFinite(y)
    || typeof z !== 'number' || !Number.isFinite(z)) return undefined;
  return { id, title, description, capturedAtMs, x, y, z };
}

export async function getServerGallery(serverId: string, offset: number, limit: number): Promise<ServerGalleryResponse> {
  return readPage(serverId, offset, limit, {});
}

async function readPage(serverId: string, offset: number, limit: number, options: Record<string, string>, sampling = false): Promise<ServerGalleryResponse> {
  const page = await requestGallery(serverId, GALLERY_ROUTE, { offset: String(offset), limit: String(limit), ...options },
    async (response): Promise<unknown> => JSON.parse((await readBoundedResponseBody(response, MAX_PAGE_BYTES)).toString()), sampling);
  if (!page || typeof page !== 'object') return unavailable;

  const { version, available, mapLayerAvailable, items, nextOffset } = page as Record<string, unknown>;
  if (version !== GALLERY_WIRE_VERSION || available !== true || typeof mapLayerAvailable !== 'boolean'
    || !Array.isArray(items) || items.length > limit
    || !(nextOffset === null || (typeof nextOffset === 'number' && Number.isSafeInteger(nextOffset)
      && nextOffset > offset && nextOffset <= 2_147_483_647 && items.length > 0))) return unavailable;

  const projected = items.map(parseMetadata);
  if (!projected.every((item) => item !== undefined)) return unavailable;
  const base = `/api/data/server/${encodeURIComponent(serverId)}/gallery`;
  return {
    available: true, mapLayerAvailable, nextOffset,
    items: projected.map((item) => ({
      ...item,
      imageUrl: `${base}/${item.id}/main`,
      thumbnailUrl: `${base}/${item.id}/thumbnail`,
    })),
  };
}

export async function getServerGalleryImage(
  serverId: string, id: string, variant: GalleryImageVariant,
): Promise<Buffer | undefined> {
  return requestGallery(serverId, `${GALLERY_ROUTE}/image`, { id, variant }, async (response) => {
    const mediaType = response.headers.get('content-type')?.split(';')[0].trim().toLowerCase();
    if (mediaType !== 'image/jpeg') {
      await response.body?.cancel();
      throw new Error('GALLERY_IMAGE_MEDIA_TYPE');
    }
    const body = await readBoundedResponseBody(response, MAX_IMAGE_BYTES[variant]);
    if (body.length < 4 || body[0] !== 0xff || body[1] !== 0xd8
      || body.at(-2) !== 0xff || body.at(-1) !== 0xd9) throw new Error('GALLERY_IMAGE_INVALID');
    return body;
  });
}

async function pickImage(serverId: string, signal: AbortSignal, previous?: string) {
  const first = await readPage(serverId, 0, 1, previous ? { random: '1', previous } : { random: '1' }, true);
  const image = first.nextOffset === null ? first.items[0] : await legacyImage(serverId, first.items[0], signal, previous);
  return image && { image, mapLayerAvailable: first.mapLayerAvailable };
}

// Older plugins ignore random and return a paginated first row. Probe single
// offsets to locate the last row without transferring the full gallery.
async function legacyImage(serverId: string, first: GalleryImage, signal: AbortSignal, previous?: string) {
  const probeAt = (offset: number) => readPage(serverId, offset, 1, {}, true);
  const rows = new Map([[0, first]]);
  let low = 0;
  let high = 1;
  while (!signal.aborted) {
    const probe = await probeAt(high);
    if (!probe.available) return;
    if (!probe.items.length) break;
    rows.set(high, probe.items[0]);
    low = high;
    if (probe.nextOffset === null) break;
    high *= 2;
    if (high > 2_147_483_646) return;
  }
  while (!signal.aborted && high - low > 1) {
    const mid = Math.floor((high + low) / 2);
    const probe = await probeAt(mid);
    if (!probe.available) return;
    if (!probe.items.length) high = mid;
    else {
      rows.set(mid, probe.items[0]);
      low = mid;
    }
  }
  if (signal.aborted) return;
  const at = async (index: number) => rows.get(index) ?? (await probeAt(index)).items[0];
  const index = Math.floor(Math.random() * (low + 1));
  const image = await at(index);
  if (image?.id !== previous || !low) return image;
  return at((index + 1 + Math.floor(Math.random() * low)) % (low + 1));
}

export async function randomGallery(previous: Map<string, string>) {
  const signal = AbortSignal.timeout(20_000);
  const now = Date.now();
  for (const [id, until] of retryAfter) if (until <= now) retryAfter.delete(id);
  const servers = (await listServers()).filter(server => {
    if (!server.public || server.blocked || !server.connectorCredential || retryAfter.has(server.id)) return false;
    // A cold or expired inventory is unknown. Never trigger a full plugin refresh here.
    const cached = getCachedPluginData(server.id);
    return !cached || hasNativePluginRoute(cached.plugins, GALLERY_PLUGIN);
  });
  let cursor = 0;
  const items = new Map<string, { serverId: string; serverName: string; image: GalleryImage; mapLayerAvailable: boolean }>();
  async function worker() {
    while (!signal.aborted && cursor < servers.length) {
      const server = servers[cursor++];
      const sample = await pickImage(server.id, signal, previous.get(server.id)).catch(() => undefined);
      if (!sample || signal.aborted) continue;
      const name = (server.data as { name?: unknown } | undefined)?.name;
      const serverName = typeof name === 'string' && name.trim() ? name : server.name || server.label || server.id;
      items.set(server.id, { serverId: server.id, serverName, ...sample });
    }
  }
  // Return completed results even when a native request stalls.
  const workers = Promise.all(Array.from({ length: Math.min(6, servers.length) }, worker));
  await Promise.race([workers, new Promise<void>(resolve => {
    if (signal.aborted) resolve();
    else signal.addEventListener('abort', () => resolve(), { once: true });
  })]);
  return servers.flatMap(server => items.get(server.id) ?? []);
}
