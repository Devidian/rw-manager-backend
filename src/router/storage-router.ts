import { bossCapabilityHandler, bossRequestHandler, gameDefinitionsHandler } from '../handler/boss-configuration-handler.js';
import { traderCapabilityHandler, traderRequestHandler } from '../handler/trader-management-handler.js';
import { RequestHandler, Router } from 'express';
import { hasActiveGameConnectorFeature } from '../service/game-connector-websocket-service.js';
import { mayViewEvents } from '../service/events-live-service.js';
import { AppConfig } from '../utils/app-config.js';
import { requireAuth } from './require-auth.js';
import { listServersHandler } from '../handler/list-servers-handler.js';
import { listUsersHandler } from '../handler/list-users-handler.js';
import { updateStorageUserHandler } from '../handler/update-storage-user-handler.js';
import { deleteStorageUserHandler } from '../handler/delete-storage-user-handler.js';
import { pinServerHandler } from '../handler/pin-server-handler.js';
import { unpinServerHandler } from '../handler/unpin-server-handler.js';
import { refreshServerQueryDataHandler } from '../handler/refresh-server-query-data-handler.js';
import { getServerLiveStatusHandler } from '../handler/get-server-live-status-handler.js';
import { getServerStatisticsHandler } from '../handler/get-server-statistics-handler.js';
import { getGlobalStatisticsHandler } from '../handler/get-global-statistics-handler.js';
import { getServerMapHandler } from '../handler/get-server-map-handler.js';
import { getNativeMapTileHandler } from '../handler/get-native-map-tile-handler.js';
import { listServerPluginsHandler } from '../handler/list-server-plugins-handler.js';
import { getMapLayerCapabilitiesHandler } from '../handler/get-map-layer-capabilities-handler.js';
import { getMapClaimsHandler } from '../handler/get-map-claims-handler.js';
import { getMapPlayersHandler } from '../handler/get-map-players-handler.js';
import { getMapGpsGlobalMarkersHandler } from '../handler/get-map-gps-global-markers-handler.js';
import { getMapMarketplaceOffersHandler } from '../handler/get-map-marketplace-offers-handler.js';
import { getMapGlobalMarketplaceOffersHandler } from '../handler/get-map-global-marketplace-offers-handler.js';
import { getAllPlayersHandler } from '../handler/get-all-players-handler.js';
import { getServerConfigHandler } from '../handler/get-server-config-handler.js';
import { getServerAdminListHandler } from '../handler/get-server-admin-list-handler.js';
import { setServerBlockedHandler } from '../handler/set-server-blocked-handler.js';
import { listServerDuplicatesHandler, mergeServersHandler, previewServerMergeHandler, resolveServerIdHandler } from '../handler/server-duplicate-handler.js';
import { resolveServerId } from '../service/server-duplicate-service.js';
import { getPlayerMapHistoryHandler } from '../handler/get-player-map-history-handler.js';
import { getMapNpcMarketsHandler } from '../handler/get-map-npc-markets-handler.js';
import { getPlayerServerHistoryHandler } from '../handler/get-player-server-history-handler.js';
import { maskGuestSteamIds, requirePlayerProfileAuth } from '../service/public-steam-id-service.js';
import { approveMasterServerHandler } from '../handler/approve-master-server-handler.js';
import { getGuestOnlinePlayersHandler } from '../handler/get-guest-online-players-handler.js';

const storageRouter = Router();
storageRouter.use(maskGuestSteamIds);

// Canonicalize former server IDs for existing REST routes without changing their contracts.
storageRouter.use(async (req, res, next) => {
  const match = /^\/server\/([^/?]+)(?=\/|\?|$)/.exec(req.url);
  if (!match || ['duplicates', 'merge', 'refresh-query-data'].includes(match[1])) return next();
  try {
    const requested = decodeURIComponent(match[1]);
    const canonical = await resolveServerId(requested);
    if (canonical && canonical !== requested) {
      req.url = req.url.replace(match[1], encodeURIComponent(canonical));
    }
    next();
  } catch (error) { next(error); }
});

const noAuth: RequestHandler = (_req, _res, next) => next();
const requireServerGetAuth =
  AppConfig.enableAuth && AppConfig.forceAuth ? requireAuth : noAuth;

storageRouter.get('/server', listServersHandler);
storageRouter.get('/statistics', getGlobalStatisticsHandler);
storageRouter.get('/server/:id/guest-online-players', getGuestOnlinePlayersHandler);
storageRouter.get('/player/:id/history', requirePlayerProfileAuth, getPlayerServerHistoryHandler);
storageRouter.post('/server/:id/approve', requireAuth, approveMasterServerHandler);
storageRouter.post('/server/refresh-query-data', requireAuth, refreshServerQueryDataHandler);
storageRouter.get('/server/:id/events-capability', requireAuth, async (req, res) => {
  const token = req.header('authorization')?.replace(/^Bearer\s+/i, '') ?? '';
  const serverId = typeof req.params.id === 'string' ? req.params.id : '';
  const available = hasActiveGameConnectorFeature(serverId, 'ozEvent') && await mayViewEvents(serverId, token);
  res.setHeader('Cache-Control', 'no-store');
  res.json({ available });
});
storageRouter.get('/server/:id/bosses/capability', requireAuth, bossCapabilityHandler);
storageRouter.post('/server/:id/bosses/request', requireAuth, bossRequestHandler);
storageRouter.get('/server/:id/traders/capability', requireAuth, traderCapabilityHandler);
storageRouter.post('/server/:id/traders/request', requireAuth, traderRequestHandler);
storageRouter.get('/server/:id/definitions/:category', requireAuth, gameDefinitionsHandler);
storageRouter.get('/server/:id/live', requireAuth, getServerLiveStatusHandler);
storageRouter.get('/server/:id/statistics', getServerStatisticsHandler);
storageRouter.get('/server/:id/map', getServerMapHandler);
storageRouter.get('/server/:id/map/tile', getNativeMapTileHandler);
storageRouter.get('/server/:id/plugins', listServerPluginsHandler);
storageRouter.get('/server/:id/player', requireAuth, getAllPlayersHandler);
storageRouter.get('/server/:id/config', requireAuth, getServerConfigHandler);
storageRouter.get('/server/:id/admins', requireServerGetAuth, getServerAdminListHandler);
storageRouter.get('/server/:id/map/layers', getMapLayerCapabilitiesHandler);
storageRouter.get('/server/:id/map/layers/claims', requireAuth, getMapClaimsHandler);
storageRouter.get('/server/:id/map/layers/players', requireAuth, getMapPlayersHandler);
storageRouter.get('/server/:id/map/layers/player-history', requireAuth, getPlayerMapHistoryHandler);
storageRouter.get(
  '/server/:id/map/layers/gps-global-markers',
  requireAuth,
  getMapGpsGlobalMarkersHandler,
);
storageRouter.get('/server/:id/map/layers/:kind', requireAuth, getMapNpcMarketsHandler);
storageRouter.get(
  '/server/:id/map/layers/marketplaces/global/offers',
  requireAuth,
  getMapGlobalMarketplaceOffersHandler,
);
storageRouter.get(
  '/server/:id/map/layers/marketplaces/:areaId/offers',
  requireAuth,
  getMapMarketplaceOffersHandler,
);

if (AppConfig.superAdminId) {
  storageRouter.get('/server/duplicates', requireAuth, listServerDuplicatesHandler);
  storageRouter.post('/server/merge/preview', requireAuth, previewServerMergeHandler);
  storageRouter.post('/server/merge', requireAuth, mergeServersHandler);
  storageRouter.patch('/server/:id/blocked', requireAuth, setServerBlockedHandler);
  storageRouter.get('/user', requireAuth, listUsersHandler);
  storageRouter.patch('/user/:id', requireAuth, updateStorageUserHandler);
  storageRouter.delete('/user/:id', requireAuth, deleteStorageUserHandler);
}

storageRouter.get('/server/:id/resolve', requireServerGetAuth, resolveServerIdHandler);

export default storageRouter;
