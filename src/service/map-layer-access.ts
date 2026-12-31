import { parseNativeAdminUtilsInfo } from './native-admin-utils-info.js';
import type { PluginDataCacheEntry } from './plugin-data-cache-service.js';
import type { MapLayerCapabilities } from '../interfaces/map-layer.js';

export function mapLayerAccess(entry: PluginDataCacheEntry | undefined, verifiedSteamId: string | undefined) {
  const payload = entry?.data?.['ozadminutils.playerlist'] as {
    consentVersion?: unknown;
    players?: unknown;
    mapViewerUids?: unknown;
  } | undefined;
  const member = !!verifiedSteamId && payload?.consentVersion === 1 && Array.isArray(payload.players)
    && payload.players.some(player => player?.uid === verifiedSteamId);
  // Only current Admin Utils metadata for this server can grant independent overlay access.
  const admin = !!verifiedSteamId &&
    parseNativeAdminUtilsInfo(entry?.data?.['ozadminutils.info'])?.admins.includes(verifiedSteamId) === true;
  return {
    manager: member || admin,
    history: member,
    players: !!verifiedSteamId && payload?.consentVersion === 1 && Array.isArray(payload.mapViewerUids)
      && payload.mapViewerUids.includes(verifiedSteamId),
  };
}

export function restrictMapLayerCapabilities(
  capabilities: MapLayerCapabilities,
  access: ReturnType<typeof mapLayerAccess>,
): MapLayerCapabilities {
  const result = { ...capabilities, players: capabilities.players && access.players };
  if (!access.history) result.playerHistory = false;
  if (!access.manager) {
    for (const key of ['claims', 'claimSales', 'renewZones', 'marketplace', 'shop',
      'gpsGlobalMarkers', 'marketCriers', 'shopTraders'] as const) result[key] = false;
  }
  return result;
}
