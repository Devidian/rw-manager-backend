import type { Request, Response } from 'express';
import { randomGallery, getServerGallery, getServerGalleryImage, isGalleryImageId } from '../service/server-gallery-service.js';
import { serverIdFromRequest } from './server-route-context.js';

function parseInteger(value: unknown, fallback: number, min: number, max: number): number | undefined {
  if (value === undefined) return fallback;
  if (typeof value !== 'string' || !/^\d{1,10}$/.test(value)) return undefined;
  const count = Number(value);
  return count >= min && count <= max ? count : undefined;
}

export async function getServerGalleryHandler(req: Request, res: Response) {
  res.setHeader('Cache-Control', 'no-store');
  const serverId = serverIdFromRequest(req);
  const offset = parseInteger(req.query.offset, 0, 0, 2_147_483_647);
  const limit = parseInteger(req.query.limit, 24, 1, 100);
  if (!serverId || offset === undefined || limit === undefined) {
    return res.status(400).json({ error: 'invalid gallery request' });
  }
  try {
    return res.json(await getServerGallery(serverId, offset, limit));
  } catch {
    return res.status(503).json({ error: 'gallery unavailable' });
  }
}

export async function getServerGalleryImageHandler(req: Request, res: Response) {
  res.setHeader('Cache-Control', 'no-store');
  const serverId = serverIdFromRequest(req);
  const { imageId, variant } = req.params;
  if (!serverId || !isGalleryImageId(imageId) || (variant !== 'main' && variant !== 'thumbnail')) {
    return res.status(404).end();
  }
  try {
    const image = await getServerGalleryImage(serverId, imageId, variant);
    if (!image) return res.status(404).end();
    res.setHeader('Content-Type', 'image/jpeg');
    res.setHeader('Content-Length', image.byteLength);
    res.setHeader('X-Content-Type-Options', 'nosniff');
    return res.end(image);
  } catch {
    return res.status(503).end();
  }
}

export async function randomGalleryHandler(req: Request, res: Response) {
  res.setHeader('Cache-Control', 'no-store');
  const previous = new Map<string, string>();
  if (!Array.isArray(req.body?.previous)) return res.status(400).json({ error: 'invalid gallery request' });
  for (const entry of req.body.previous) {
    if (typeof entry?.serverId !== 'string' || !isGalleryImageId(entry.imageId)) {
      return res.status(400).json({ error: 'invalid gallery request' });
    }
    previous.set(entry.serverId, entry.imageId);
  }
  try {
    return res.json({ items: await randomGallery(previous) });
  } catch {
    return res.status(503).json({ error: 'gallery unavailable' });
  }
}
