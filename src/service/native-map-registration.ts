import { createHash } from 'node:crypto';
import type { ServerConfig } from '../interfaces/server-config.js';
import { AppConfig } from '../utils/app-config.js';
import { catalogMapEndpoint, isNativeTilePath, readNativeMapTile } from './native-map-service.js';
import { getNativeRendererMap } from './map-service.js';

function approvedOverride(id: string) {
  return Object.hasOwn(AppConfig.mapNativeEndpoints ?? {}, id);
}

export function mapIdentity(server: ServerConfig): string {
  return JSON.stringify([server.id, server.steamId, server.ip, server.port, server.queryUrl,
    server.connectorCredential, server.queryUrlExplicit]);
}

function source(server: ServerConfig): string {
  return createHash('sha256').update(JSON.stringify([
    mapIdentity(server), server.mapUrl, server.mapSourceId, catalogMapEndpoint(server)?.root.href,
    AppConfig.mapTileRoot, AppConfig.mapTileRootUrl, approvedOverride(server.id),
  ])).digest('hex');
}

// A missing feature withdrawal (e.g. lost socket) cannot leave an indefinite grant.
const active = new Map<string, { binding: string; until: number }>();

export function revokeMap(id: string): void {
  active.delete(id);
}

export function registeredMap(server: ServerConfig) {
  const grant = active.get(server.id);
  if (!grant) return undefined;
  if (grant.until > Date.now() && grant.binding === source(server)) return catalogMapEndpoint(server);
  revokeMap(server.id);
  return undefined;
}

/** Never persist an automatic address over the operator's previous map. */
export async function registerMap(server: ServerConfig, identity: string, confirmed: string | undefined,
  current: () => boolean, sample: unknown, peer?: string) {
  const endpoint = catalogMapEndpoint(server);
  if (!endpoint || identity !== mapIdentity(server) ||
      (!approvedOverride(server.id) && (!peer || peer !== server.ip))) {
    return { status: 'rejected' };
  }
  const binding = source(server);
  const previous = server.mapUrl ?? AppConfig.mapTileRootUrl ?? AppConfig.mapTileRoot;
  if (previous && previous !== endpoint.root.href && confirmed !== binding) {
    return { status: 'external', binding };
  }
  const map = await getNativeRendererMap(endpoint, server.id);
  if (!current() || binding !== source(server) || !map.available) return { status: 'unreachable' };
  if (!isNativeTilePath(sample) || sample.startsWith('satellite/') ||
      (await readNativeMapTile(endpoint, sample, undefined)).status !== 200 || !current() || binding !== source(server)) {
    return { status: 'unreachable' };
  }
  active.set(server.id, { binding, until: Date.now() + 150_000 });
  return { status: 'available', binding };
}
