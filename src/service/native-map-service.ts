import { AppConfig } from '../utils/app-config.js';
import { readBoundedResponseBody } from '../utils/bounded-response-body.js';

const ROOT = '/plugins/oz---map-renderer/';
const TILE_PATH = /^(?:satellite\/)?[0-8]\/-?\d{1,10}\/-?\d{1,10}\.png$/;
const ETAG = /^"[0-9a-f]{64}"$/;
const PNG_SIGNATURE = Buffer.from('89504e470d0a1a0a', 'hex');
const MAX_IN_FLIGHT = 4;
const TIMEOUT_MS = 5000;
const MAX_METADATA_BYTES = 64 * 1024;
const MAX_TILE_BYTES = 512 * 1024;
let inFlight = 0;

export const NATIVE_TERRAIN_TEMPLATE = 'tile?path={z}/{x}/{y}.png';
export const NATIVE_SATELLITE_TEMPLATE = 'tile?path=satellite/{z}/{x}/{y}.png';

export interface NativeMapEndpoint {
  root: URL;
  publicTileBase: string;
}

export type NativeMapTile =
  | { status: 200; body: Buffer; etag?: string }
  | { status: 304; etag: string }
  | { status: 404 | 503 };

function parseUrl(value: unknown): URL | undefined {
  if (typeof value !== 'string') return undefined;
  try {
    return new URL(value);
  } catch {
    return undefined;
  }
}

export function isNativeMapRoot(url: URL): boolean {
  return url.pathname.replace(/\/+$/, '').endsWith(ROOT.slice(0, -1));
}

export function nativeMapEndpoint(serverId: string, advertisedRoot: URL): NativeMapEndpoint | undefined {
  const allowed = AppConfig.mapNativeEndpoints;
  if (!allowed || !Object.hasOwn(allowed, serverId)) return undefined;
  const root = parseUrl(allowed[serverId]);
  const publicOrigin = parseUrl(AppConfig.mapNativePublicOrigin);
  const api = AppConfig.enableData ? 'data' : AppConfig.enableStorage ? 'storage' : undefined;
  if (!root || !['http:', 'https:'].includes(root.protocol) ||
      root.href !== root.origin + ROOT || root.href !== advertisedRoot.href ||
      publicOrigin?.protocol !== 'https:' || publicOrigin.href !== publicOrigin.origin + '/' || !api) {
    return undefined;
  }
  return {
    root,
    publicTileBase: `${publicOrigin.origin}/api/${api}/server/${encodeURIComponent(serverId)}/map/`,
  };
}

export function isNativeTilePath(value: unknown): value is string {
  return typeof value === 'string' && TILE_PATH.test(value);
}

export function readNativeMapMetadata(endpoint: NativeMapEndpoint): Promise<unknown> {
  return requestNativeMap(
    new URL('metadata.json', endpoint.root), { Accept: 'application/json' },
    async (response) => response.status === 200 && contentType(response) === 'application/json'
      ? JSON.parse((await readBoundedResponseBody(response, MAX_METADATA_BYTES)).toString('utf8')) as unknown
      : undefined,
  );
}

export function isNativeTemplate(value: unknown, template: string): boolean {
  return value === ROOT + template;
}

export async function readNativeMapTile(
  endpoint: NativeMapEndpoint, path: string, ifNoneMatch: string | undefined,
): Promise<NativeMapTile> {
  const url = new URL(`tile?path=${path}`, endpoint.root);
  const headers: Record<string, string> = { Accept: 'image/png' };
  if (ifNoneMatch && ETAG.test(ifNoneMatch)) headers['If-None-Match'] = ifNoneMatch;
  return await requestNativeMap<NativeMapTile>(url, headers, async (response) => {
    if (response.status === 404) return { status: 404 };
    const tag = response.headers.get('etag');
    const etag = tag && ETAG.test(tag) ? tag : undefined;
    if (response.status === 304 && etag && etag === headers['If-None-Match']) {
      return { status: 304, etag };
    }
    if (response.status !== 200 || contentType(response) !== 'image/png') return undefined;
    const body = await readBoundedResponseBody(response, MAX_TILE_BYTES);
    if (!body.subarray(0, PNG_SIGNATURE.length).equals(PNG_SIGNATURE)) return undefined;
    return { status: 200, body, etag };
  }) ?? { status: 503 };
}

function contentType(response: Response): string | undefined {
  return response.headers.get('content-type')?.split(';', 1)[0].trim().toLowerCase();
}

async function requestNativeMap<T>(
  url: URL, headers: HeadersInit, read: (response: Response) => Promise<T | undefined>,
): Promise<T | undefined> {
  if (inFlight >= MAX_IN_FLIGHT) return undefined;
  inFlight += 1;
  try {
    const response = await fetch(url, { headers, redirect: 'error', signal: AbortSignal.timeout(TIMEOUT_MS) });
    try {
      return await read(response);
    } finally {
      await response.body?.cancel();
    }
  } catch {
    return undefined;
  } finally {
    inFlight -= 1;
  }
}
