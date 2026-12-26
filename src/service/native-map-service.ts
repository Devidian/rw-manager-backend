import { isIPv4 } from 'node:net';
import type { ServerConfig } from '../interfaces/server-config.js';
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
const MAX_WAITING = 128;
let inFlight = 0;
const waiting = new Set<() => void>();

function acquire(signal: AbortSignal): Promise<boolean> {
  if (signal.aborted) return Promise.resolve(false);
  if (inFlight < MAX_IN_FLIGHT) {
    inFlight += 1;
    return Promise.resolve(true);
  }
  if (waiting.size >= MAX_WAITING) return Promise.resolve(false);
  return new Promise(resolve => {
    const cancel = () => {
      waiting.delete(start);
      resolve(false);
    };
    const start = () => {
      signal.removeEventListener('abort', cancel);
      resolve(true);
    };
    waiting.add(start);
    signal.addEventListener('abort', cancel, { once: true });
  });
}

function release(): void {
  // Transfer the occupied slot directly to the oldest live request.
  const next = waiting.values().next().value;
  if (next) {
    waiting.delete(next);
    next();
  } else {
    inFlight -= 1;
  }
}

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
  if (!root || root.href !== advertisedRoot.href) return undefined;
  return proxyEndpoint(serverId, root);
}

/** Only literal public catalog IPs with the canonical query port can bypass manual approval. */
export function catalogMapEndpoint(server: ServerConfig): NativeMapEndpoint | undefined {
  if (!server.public || server.blocked || !server.connectorCredential) return undefined;
  const manual = AppConfig.mapNativeEndpoints;
  if (manual && Object.hasOwn(manual, server.id)) {
    const approved = parseUrl(manual[server.id]);
    return approved && nativeMapEndpoint(server.id, approved);
  }
  const { ip, port } = server;
  if (!ip || !isIPv4(ip) || !port || !Number.isInteger(port) || port < 2 || port > 65535 ||
      server.queryUrlExplicit || !server.queryUrl || server.queryUrl.replace(/\/$/, '') !== `http://${ip}:${port - 1}`) return undefined;
  const [a, b, c] = ip.split('.').map(Number);
  if (!a || a === 10 || a === 127 || a >= 224 || (a === 100 && b >= 64 && b < 128) ||
      (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31) ||
      (a === 192 && (b === 168 || b === 0 || (b === 88 && c === 99))) ||
      (a === 198 && (b === 18 || b === 19 || (b === 51 && c === 100))) ||
      (a === 203 && b === 0 && c === 113)) return undefined;
  return proxyEndpoint(server.id, new URL(ROOT, server.queryUrl));
}

function proxyEndpoint(serverId: string, root: URL): NativeMapEndpoint | undefined {
  const publicOrigin = parseUrl(AppConfig.mapNativePublicOrigin);
  const api = AppConfig.enableData ? 'data' : AppConfig.enableStorage ? 'storage' : undefined;
  if (!root || !['http:', 'https:'].includes(root.protocol) ||
      root.href !== root.origin + ROOT ||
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
  endpoint: NativeMapEndpoint, path: string, ifNoneMatch: string | undefined, client?: AbortSignal,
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
  }, client) ?? { status: 503 };
}

function contentType(response: Response): string | undefined {
  return response.headers.get('content-type')?.split(';', 1)[0].trim().toLowerCase();
}

async function requestNativeMap<T>(
  url: URL, headers: HeadersInit, read: (response: Response) => Promise<T | undefined>, client?: AbortSignal,
): Promise<T | undefined> {
  const deadline = AbortSignal.timeout(TIMEOUT_MS);
  const signal = client ? AbortSignal.any([client, deadline]) : deadline;
  if (!await acquire(signal)) return undefined;
  try {
    const response = await fetch(url, { headers, redirect: 'error', signal });
    try {
      return await read(response);
    } finally {
      await response.body?.cancel();
    }
  } catch {
    return undefined;
  } finally {
    release();
  }
}
