import type { Request, Response } from 'express';
import { getStoredNativeMapTile } from '../service/server-map-service.js';
import { serverIdFromRequest } from './server-route-context.js';

export async function getNativeMapTileHandler(req: Request, res: Response): Promise<void> {
  res.set('Cache-Control', 'no-store');
  if (req.method !== 'GET') {
    res.set('Allow', 'GET').status(405).end();
    return;
  }
  const serverId = serverIdFromRequest(req);
  if (!serverId) {
    res.status(404).end();
    return;
  }
  try {
    const tile = await getStoredNativeMapTile(serverId, req.query.path, req.header('if-none-match'));
    if (tile.status === 200 || tile.status === 304) {
      res.set('Cache-Control', 'public, no-cache');
      res.set('Access-Control-Allow-Origin', '*');
      if (tile.etag) res.set('ETag', tile.etag);
    }
    if (tile.status === 200) {
      res.set('Content-Type', 'image/png');
      res.set('X-Content-Type-Options', 'nosniff');
      res.set('Content-Length', String(tile.body.length)).status(200).end(tile.body);
      return;
    }
    res.status(tile.status).end();
  } catch {
    res.status(503).end();
  }
}
