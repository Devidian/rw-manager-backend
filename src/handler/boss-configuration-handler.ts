import type { Request, Response } from 'express';
import type { RequestWithUser } from '../interfaces/request-with-user.js';
import { findServerById } from '../db/manager-store.js';
import { adminOf } from '../service/player-projection-service.js';
import { GameConnectorRequestError, hasActiveGameConnectorFeature, requestGameConnector } from '../service/game-connector-websocket-service.js';
import { getGameDefinitions } from '../service/game-definition-cache-service.js';

async function authorized(req: Request, res: Response): Promise<string | undefined> {
  res.setHeader('Cache-Control', 'no-store');
  const user = (req as RequestWithUser).user;
  const id = typeof req.params.id === 'string' ? req.params.id : '';
  const server = await findServerById(id);
  if (!user?.steamVerifiedAt || !user.steamId || !server || !adminOf(server, user.steamId)) {
    res.status(403).json({ error: 'forbidden' });
    return undefined;
  }
  return id;
}

function errorResponse(res: Response, error: unknown) {
  if (!(error instanceof GameConnectorRequestError)) return res.status(500).json({ error: 'internal_error' });
  const status = error.code === 'outcome_uncertain' ? 504 : error.code === 'request_too_large' ? 413 :
    error.code === 'definitions_changed' ? 409 : 503;
  return res.status(status).json({ error: error.code });
}

export async function bossCapabilityHandler(req: Request, res: Response) {
  try {
    const id = await authorized(req, res);
    if (id) return res.json({
      available: hasActiveGameConnectorFeature(id, 'bossConfigurationV1'),
      nameGroups: hasActiveGameConnectorFeature(id, 'bossNameGroupsV1'),
    });
  } catch (error) { return errorResponse(res, error); }
}

export async function bossRequestHandler(req: Request, res: Response) {
  try {
    const id = await authorized(req, res);
    if (!id) return;
    const body = req.body as Record<string, unknown> | undefined;
    if (!body || typeof body !== 'object' || Array.isArray(body) ||
      !['list', 'get', 'create', 'update', 'delete'].includes(String(body.action)) ||
      !['boss', 'loot', 'names'].includes(String(body.kind))) return res.status(400).json({ error: 'invalid_request' });
    const feature = body.kind === 'names' ? 'bossNameGroupsV1' : 'bossConfigurationV1';
    return res.json(await requestGameConnector(id, feature, body));
  } catch (error) { return errorResponse(res, error); }
}

export async function gameDefinitionsHandler(req: Request, res: Response) {
  try {
    const id = await authorized(req, res);
    if (!id) return;
    const category = req.params.category;
    if (category !== 'items' && category !== 'npcs' && category !== 'clothing') return res.status(400).json({ error: 'invalid_category' });
    return res.json(await getGameDefinitions(id, category, req.query.refresh === 'true'));
  } catch (error) { return errorResponse(res, error); }
}
