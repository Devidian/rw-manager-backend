import { registeredMap } from './native-map-registration.js';
import { findServerById } from '../db/manager-store.js';
import type { GetServerMapResponse } from '../dto/get-server-map-response.js';
import type { ServerConfig } from '../interfaces/server-config.js';
import { getNativeRendererMap, getServerMap } from './map-service.js';
import {
  isNativeMapRoot, isNativeTilePath, nativeMapEndpoint, readNativeMapTile, type NativeMapTile, type NativeMapEndpoint,
} from './native-map-service.js';

function serverTileRootUrl(mapUrl: string | undefined): URL | undefined {
  if (!mapUrl) return undefined;
  try {
    return new URL(mapUrl);
  } catch {
    return undefined;
  }
}

function storedNativeMapEndpoint(server: ServerConfig, root: URL) {
  if (server.public && !server.blocked) return nativeMapEndpoint(server.id, root);
  return undefined;
}

export async function getStoredServerMap(serverId: string): Promise<GetServerMapResponse> {
  const server = await findServerById(serverId);
  if (!server) throw new Error('SERVER_NOT_FOUND');
  const automatic = registeredMap(server);
  if (automatic) {
    const result = await getNativeRendererMap(automatic, server.id);
    return registeredMap(server)?.root.href === automatic.root.href ? result : { available: false };
  }
  const sourceId = server.mapSourceId ?? server.id;
  const parsedRoot = serverTileRootUrl(server.mapUrl);
  if (parsedRoot && isNativeMapRoot(parsedRoot)) {
    const endpoint = storedNativeMapEndpoint(server, parsedRoot);
    return endpoint ? getNativeRendererMap(endpoint, server.id) : { available: false };
  }
  const root = parsedRoot?.href;
  // The renderer publishes each server below the tile root, not at its root.
  const sourceUrl = root && parsedRoot.pathname.replace(/\/+$/, '').endsWith(`/${sourceId}`)
    ? root : root ? new URL(`${encodeURIComponent(sourceId)}/`, `${root.replace(/\/+$/, '')}/`).toString() : undefined;
  const result = await getServerMap(undefined, undefined, sourceId, sourceUrl);
  if (result.available) {
    result.metadata.serverId = server.id;
    result.metadata.worldKey = server.id;
  }
  return result;
}

// Same transparent 1x1 PNG as the archive tile service. Never use it to prove registration.
const EMPTY_TILE = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNgYAAAAAMAASsJTYQAAAAASUVORK5CYII=', 'base64',
);
const layerChecks = new Map<string, Promise<GetServerMapResponse>>();

function publishedLayers(endpoint: NativeMapEndpoint, serverId: string): Promise<GetServerMapResponse> {
  const key = JSON.stringify([serverId, endpoint.root.href]);
  const pending = layerChecks.get(key);
  if (pending) return pending;
  const check = getNativeRendererMap(endpoint, serverId).finally(() => layerChecks.delete(key));
  layerChecks.set(key, check);
  return check;
}

export async function getStoredNativeMapTile(
  serverId: string, path: unknown, ifNoneMatch: string | undefined, client?: AbortSignal,
): Promise<NativeMapTile | { status: 400 } | { status: 200; body: Buffer; placeholder: true }> {
  if (!isNativeTilePath(path)) return { status: 400 };
  const server = await findServerById(serverId);
  const root = server && serverTileRootUrl(server.mapUrl);
  const automatic = server && registeredMap(server);
  const endpoint = automatic ?? (server && root && storedNativeMapEndpoint(server, root));
  if (!endpoint || !server) return { status: 404 };
  const tile = await readNativeMapTile(endpoint, path, ifNoneMatch, client);
  const layers = tile.status === 404 && !client?.aborted ? await publishedLayers(endpoint, server.id) : undefined;
  if (automatic && registeredMap(server)?.root.href !== automatic.root.href) return { status: 404 };
  if (layers?.available && (!path.startsWith('satellite/') || layers.metadata.satelliteTileUrl)) {
    return { status: 200, body: EMPTY_TILE, placeholder: true };
  }
  return tile;
}
