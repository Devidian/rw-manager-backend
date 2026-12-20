import { findServerById } from '../db/manager-store.js';
import type { GalleryImageMetadata, ServerGalleryResponse } from '../dto/server-gallery-response.js';
import type { ServerConfig } from '../interfaces/server-config.js';
import { readBoundedResponseBody } from '../utils/bounded-response-body.js';
import { fetchNativePluginResponse } from './native-plugin-request-service.js';

const GALLERY_ROUTE = 'plugins/oz---server-gallery/gallery';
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
): Promise<T | undefined> {
  if (inFlight >= MAX_IN_FLIGHT) return undefined;
  inFlight++;
  try {
    const server = await findServerById(serverId);
    if (!server?.public || server.blocked) return undefined;
    const url = pluginUrl(server, route, query);
    if (!url) return undefined;
    const response = await fetchNativePluginResponse(server, url, read, protectedOptions);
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
  const page = await requestGallery(serverId, GALLERY_ROUTE, { offset: String(offset), limit: String(limit) },
    async (response): Promise<unknown> => JSON.parse((await readBoundedResponseBody(response, MAX_PAGE_BYTES)).toString()));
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
