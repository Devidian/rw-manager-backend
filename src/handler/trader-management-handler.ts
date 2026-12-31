import { json, type Request, type Response } from 'express';
import type { RequestWithUser } from '../interfaces/request-with-user.js';
import { findServerById } from '../db/manager-store.js';
import { adminOf } from '../service/player-projection-service.js';
import { GameConnectorRequestError } from '../service/game-connector-websocket-service.js';
import { manageTrader } from '../service/trader-management-service.js';
import { maxTraderBytes, traderAvailability } from '../service/trader-availability-service.js';
import { validateTraderRequest } from '../validator/trader-request-validator.js';

const parseTraderDocument = json({ limit: maxTraderBytes, inflate: false });

async function authorize(req: Request, res: Response) {
  res.setHeader('Cache-Control', 'private, no-store');
  const user = (req as RequestWithUser).user;
  const serverId = typeof req.params.id === 'string' ? req.params.id : '';
  const server = await findServerById(serverId);
  if (!user?.steamVerifiedAt || !user.steamId || !server || server.id !== serverId || !adminOf(server, user.steamId)) {
    res.status(403).json({ error: 'forbidden' });
    return;
  }
  return { serverId, adminId: user.steamId };
}

export async function traderCapabilityHandler(req: Request, res: Response) {
  const admin = await authorize(req, res);
  if (admin) res.json(traderAvailability(admin.serverId));
}

export async function traderRequestHandler(req: Request, res: Response) {
  const admin = await authorize(req, res);
  if (!admin) return;
  try {
    await new Promise<void>((resolve, reject) => parseTraderDocument(req, res, error => error ? reject(error) : resolve()));
  } catch (error) {
    if (error && typeof error === 'object' && 'status' in error && error.status === 413) {
      return res.status(413).json({ error: 'request_too_large' });
    }
    return res.status(400).json({ error: 'invalid_request' });
  }
  const request = validateTraderRequest(req.body);
  if (!request) return res.status(400).json({ error: 'invalid_request' });
  try {
    const value = await manageTrader(admin.serverId, admin.adminId, request);
    return res.json(value);
  } catch (error) {
    if (!(error instanceof GameConnectorRequestError)) return res.status(500).json({ error: 'internal_error' });
    const status = error.code === 'outcome_uncertain' ? 504 : error.code === 'request_too_large' ? 413 :
      error.code === 'definitions_changed' ? 409 : error.code === 'busy' ? 429 : 503;
    return res.status(status).json({ error: error.code });
  }
}
