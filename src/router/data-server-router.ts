import { getServerHeaderHandler } from '../handler/get-server-header-handler.js';
import { Router } from 'express';
import { requireAuth } from './require-auth.js';
import { getServerConfigHandler } from '../handler/get-server-config-handler.js';
import { getServerAdminListHandler } from '../handler/get-server-admin-list-handler.js';
import { getServerNameHandler } from '../handler/get-server-name-handler.js';
import { listServerPluginsHandler } from '../handler/list-server-plugins-handler.js';
import { getEmbeddedServerMapHandler, getServerMapHandler } from '../handler/get-server-map-handler.js';
import { getNativeMapTileHandler } from '../handler/get-native-map-tile-handler.js';
import { getMapLayerCapabilitiesHandler } from '../handler/get-map-layer-capabilities-handler.js';
import { getMapClaimsHandler } from '../handler/get-map-claims-handler.js';
import { getMapPlayersHandler } from '../handler/get-map-players-handler.js';
import {
  getMapGpsGlobalMarkersHandler,
} from '../handler/get-map-gps-global-markers-handler.js';
import { getMapMarketplaceOffersHandler } from '../handler/get-map-marketplace-offers-handler.js';
import { getMapGlobalMarketplaceOffersHandler } from '../handler/get-map-global-marketplace-offers-handler.js';
import { getPlayerMapHistoryHandler } from '../handler/get-player-map-history-handler.js';
import { getMapNpcMarketsHandler } from '../handler/get-map-npc-markets-handler.js';

import { randomGalleryHandler, getServerGalleryHandler, getServerGalleryImageHandler } from '../handler/get-server-gallery-handler.js';

const dataServerRouter = Router();

dataServerRouter.get('/server/:id/header', getServerHeaderHandler);
dataServerRouter.post('/gallery/random', randomGalleryHandler);
dataServerRouter.get('/server/:id/gallery', getServerGalleryHandler);
dataServerRouter.get('/server/:id/gallery/:imageId/:variant', getServerGalleryImageHandler);

dataServerRouter.get('/server/config', requireAuth, getServerConfigHandler);
dataServerRouter.get('/server/admins', getServerAdminListHandler);
dataServerRouter.get('/server/name', getServerNameHandler);
dataServerRouter.get('/server/plugins', listServerPluginsHandler);
dataServerRouter.get('/server/map', getServerMapHandler);
dataServerRouter.get('/server/map/layers', getMapLayerCapabilitiesHandler);
dataServerRouter.get('/server/map/layers/claims', requireAuth, getMapClaimsHandler);
dataServerRouter.get('/server/map/layers/players', requireAuth, getMapPlayersHandler);
dataServerRouter.get('/server/map/layers/player-history', requireAuth, getPlayerMapHistoryHandler);
dataServerRouter.get('/server/map/layers/gps-global-markers', requireAuth, getMapGpsGlobalMarkersHandler);
dataServerRouter.get('/server/map/layers/:kind', requireAuth, getMapNpcMarketsHandler);
dataServerRouter.get('/server/:id/plugins', listServerPluginsHandler);
dataServerRouter.get('/server/:id/map', getEmbeddedServerMapHandler);
dataServerRouter.get('/server/:id/map/tile', getNativeMapTileHandler);
dataServerRouter.get('/server/:id/map/layers', getMapLayerCapabilitiesHandler);
dataServerRouter.get('/server/:id/map/layers/claims', requireAuth, getMapClaimsHandler);
dataServerRouter.get('/server/:id/map/layers/players', requireAuth, getMapPlayersHandler);
dataServerRouter.get('/server/:id/map/layers/player-history', requireAuth, getPlayerMapHistoryHandler);
dataServerRouter.get('/server/:id/map/layers/gps-global-markers', requireAuth, getMapGpsGlobalMarkersHandler);
dataServerRouter.get('/server/:id/map/layers/:kind', requireAuth, getMapNpcMarketsHandler);
dataServerRouter.get(
  '/server/map/layers/marketplaces/global/offers',
  requireAuth, getMapGlobalMarketplaceOffersHandler,
);
dataServerRouter.get(
  '/server/:id/map/layers/marketplaces/global/offers',
  requireAuth, getMapGlobalMarketplaceOffersHandler,
);
dataServerRouter.get(
  '/server/map/layers/marketplaces/:areaId/offers',
  requireAuth, getMapMarketplaceOffersHandler,
);
dataServerRouter.get(
  '/server/:id/map/layers/marketplaces/:areaId/offers',
  requireAuth, getMapMarketplaceOffersHandler,
);
export default dataServerRouter;
