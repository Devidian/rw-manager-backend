import { findServerById } from '../db/manager-store.js';
import type { GetServerMapResponse } from '../dto/get-server-map-response.js';
import type { ServerConfig } from '../interfaces/server-config.js';
import { getNativeRendererMap, getServerMap } from './map-service.js';
import {
  isNativeMapRoot, isNativeTilePath, nativeMapEndpoint, readNativeMapTile, type NativeMapTile,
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

export async function getStoredNativeMapTile(
  serverId: string, path: unknown, ifNoneMatch: string | undefined,
): Promise<NativeMapTile | { status: 400 }> {
  if (!isNativeTilePath(path)) return { status: 400 };
  const server = await findServerById(serverId);
  const root = server && serverTileRootUrl(server.mapUrl);
  const endpoint = server && root && storedNativeMapEndpoint(server, root);
  return endpoint ? readNativeMapTile(endpoint, path, ifNoneMatch) : { status: 404 };
}
