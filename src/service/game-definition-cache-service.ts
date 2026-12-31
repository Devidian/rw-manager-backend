import { createHash } from 'node:crypto';
import { getMongoClient } from '../db/mongodb.js';
import { AppConfig } from '../utils/app-config.js';
import { GameConnectorRequestError, requestGameConnector } from './game-connector-websocket-service.js';
import { subscribeTraderChanges, traderAvailability } from './trader-availability-service.js';
import type { TraderRequest } from '../validator/trader-request-validator.js';

// Shop versions include a unique load identifier. Keep these short-lived pages in memory.
type Page = Record<string, unknown>;
const traderPages = new Map<string, { serverId: string; value: Page; bytes: number }>();
const pageRequests = new Map<string, Promise<Page>>();
const maxPageBytes = 32 * 1024 * 1024;
let cachedBytes = 0;

subscribeTraderChanges((serverId, change) => {
  if (change) return;
  for (const [key, page] of traderPages) {
    if (page.serverId !== serverId) continue;
    traderPages.delete(key);
    cachedBytes -= page.bytes;
  }
});

export async function getTraderDefinitions(serverId: string, request: TraderRequest,
    load: () => Promise<Page>): Promise<Page> {
  const current = traderAvailability(serverId);
  const key = JSON.stringify([serverId, current.version, request.operation, request.language, request.itemType, request.offset]);
  const page = traderPages.get(key);
  if (page) {
    traderPages.delete(key);
    traderPages.set(key, page);
    return page.value;
  }
  const pending = pageRequests.get(key);
  if (pending) return pending;
  const task = (async () => {
    const value = await load();
    if (value.error) return value;
    if (current !== traderAvailability(serverId) || value.version !== current.version) {
      throw new GameConnectorRequestError('definitions_changed');
    }
    if (!Array.isArray(value.entries) || value.entries.length > 10000 ||
        !(value.nextOffset === null || (Number.isSafeInteger(value.nextOffset) && Number(value.nextOffset) > Number(request.offset)))) {
      throw new GameConnectorRequestError('invalid_response');
    }
    const bytes = Buffer.byteLength(JSON.stringify(value));
    if (bytes > maxPageBytes) throw new GameConnectorRequestError('invalid_response');
    while (cachedBytes + bytes > maxPageBytes || traderPages.size >= 512) {
      const oldest = traderPages.keys().next().value!;
      cachedBytes -= traderPages.get(oldest)!.bytes;
      traderPages.delete(oldest);
    }
    traderPages.set(key, { serverId, value, bytes });
    cachedBytes += bytes;
    return value;
  })();
  pageRequests.set(key, task);
  try { return await task; } finally { pageRequests.delete(key); }
}

type Category = 'items' | 'npcs' | 'clothing';
interface Metadata { gameVersion: string; formatVersion: number; scope: 'global' | 'server'; category: Category; fingerprint: string }
interface Definitions extends Metadata { definitions: Array<Record<string, unknown>> }
const inFlight = new Map<string, Promise<Definitions>>();

function metadata(value: unknown, category: Category): Metadata {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new GameConnectorRequestError('invalid_response');
  const data = value as Record<string, unknown>;
  if (typeof data.gameVersion !== 'string' || !data.gameVersion || data.gameVersion.length > 200 ||
      data.formatVersion !== 1 || (data.scope !== 'global' && data.scope !== 'server') ||
      data.category !== category || typeof data.fingerprint !== 'string' || !/^[a-f0-9]{64}$/.test(data.fingerprint)) {
    throw new GameConnectorRequestError('invalid_response');
  }
  return data as unknown as Metadata;
}

function definitions(value: unknown, expected: Metadata): Definitions {
  const actual = metadata(value, expected.category);
  if (actual.gameVersion !== expected.gameVersion || actual.formatVersion !== expected.formatVersion ||
      actual.scope !== expected.scope || actual.fingerprint !== expected.fingerprint) {
    throw new GameConnectorRequestError('definitions_changed');
  }
  const entries = (value as Definitions).definitions;
  if (!Array.isArray(entries) || entries.length === 0 || entries.length > 100000 || entries.some((entry) =>
    !entry || typeof entry !== 'object' || Array.isArray(entry) || typeof entry.id !== 'string' || !entry.id ||
    typeof entry.name !== 'string' || !entry.name)) throw new GameConnectorRequestError('invalid_response');
  const serialized = JSON.stringify(entries).replace(/\u2028/g, '\\u2028').replace(/\u2029/g, '\\u2029');
  const fingerprint = createHash('sha256').update(serialized, 'utf8').digest('hex');
  if (fingerprint !== expected.fingerprint) throw new GameConnectorRequestError('invalid_response');
  return { ...actual, definitions: entries };
}

/** Fingerprints isolate per-server native definition changes even when game versions match. */
export async function getGameDefinitions(serverId: string, category: Category, refresh = false): Promise<Definitions> {
  const meta = metadata(await requestGameConnector(serverId, 'gameDefinitionsV1', { action: 'metadata', category }), category);
  const cacheKey = createHash('sha256').update(JSON.stringify([meta.gameVersion, meta.formatVersion, category, meta.fingerprint])).digest('hex');
  const client = getMongoClient();
  const collection = client?.db(AppConfig.mongoDatabaseName).collection<{ _id: string; value: Definitions }>('game_definitions');
  if (!refresh && meta.scope === 'global' && collection) {
    const cached = await collection.findOne({ _id: cacheKey });
    if (cached) {
      try { return definitions(cached.value, meta); } catch { /* replace invalid cached data */ }
    }
  }
  const flightKey = meta.scope === 'global' ? cacheKey : `${serverId}:${cacheKey}`;
  const existing = inFlight.get(flightKey);
  if (existing) return existing;
  const request = (async () => {
    const result = await requestGameConnector(serverId, 'gameDefinitionsV1', {
      action: 'get', category, gameVersion: meta.gameVersion, formatVersion: meta.formatVersion, fingerprint: meta.fingerprint,
    });
    if (result && typeof result === 'object' && 'error' in result) {
      throw new GameConnectorRequestError(String((result as { error: unknown }).error));
    }
    const value = definitions(result, meta);
    if (meta.scope === 'global' && collection) await collection.updateOne({ _id: cacheKey }, { $set: { value } }, { upsert: true });
    return value;
  })();
  inFlight.set(flightKey, request);
  try { return await request; } finally { if (inFlight.get(flightKey) === request) inFlight.delete(flightKey); }
}
