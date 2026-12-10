import type { Request, Response } from 'express';
import typia from 'typia';
import type { GetServerMapResponse } from '../dto/get-server-map-response.js';
import { getServerMap } from '../service/map-service.js';
import { getStoredServerMap } from '../service/server-map-service.js';
import { serverIdFromRequest, serverRouteError } from './server-route-context.js';
import { getUserFromBearerToken } from '../service/auth-token-service.js';

export function getServerMapHandler(req: Request, res: Response) {
  return sendServerMap(req, res, false);
}

export function getEmbeddedServerMapHandler(req: Request, res: Response) {
  return sendServerMap(req, res, req.query.allowSat === '1');
}

async function sendServerMap(req: Request, res: Response, allowGuestSatellite: boolean) {
  try {
    const serverId = serverIdFromRequest(req);
    const response = serverId ? await getStoredServerMap(serverId) : await getServerMap();
    res.setHeader('Cache-Control', 'no-store');
    if (response.available && !(serverId && allowGuestSatellite) &&
        !await getUserFromBearerToken(req.header('authorization'))) {
      const { satelliteTileUrl: _satelliteTileUrl, ...metadata } = response.metadata;
      return res.json(typia.assert<GetServerMapResponse>({ available: true, metadata }));
    }
    return res.json(typia.assert<GetServerMapResponse>(response));
  } catch (error) {
    const mapped = serverRouteError(error);
    return res.status(mapped.status).json({ error: mapped.error });
  }
}
