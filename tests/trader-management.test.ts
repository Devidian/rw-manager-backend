import { randomUUID } from 'node:crypto';
import { EventEmitter } from 'node:events';
import { jest } from '@jest/globals';
import express from 'express';
import request from 'supertest';
import { WebSocket, type WebSocketServer } from 'ws';
import { receiveTraderEvent, resetTraderAvailability, traderAvailability } from '../src/service/trader-availability-service.js';

class ConnectorError extends Error { constructor(readonly code: string) { super(code); } }
const rpc = jest.fn<(...args: unknown[]) => Promise<unknown>>();
const audit = jest.fn();
let user: { steamId: string; steamVerifiedAt?: Date } | undefined;
let allowed = true;
jest.unstable_mockModule('../src/db/manager-store.js', () => ({
  findServerById: async (id: string) => ({ id }), listServers: async () => [],
}));
jest.unstable_mockModule('../src/service/auth-token-service.js', () => ({
  getUserFromBearerToken: async (token: string) => token === 'Bearer admin' ? user : null,
}));
jest.unstable_mockModule('../src/service/player-projection-service.js', () => ({
  adminOf: (server: { id: string }, steamId: string) => allowed && server.id === steamId,
}));
jest.unstable_mockModule('../src/service/game-connector-websocket-service.js', () => ({
  requestGameConnector: rpc, GameConnectorRequestError: ConnectorError,
  hasActiveGameConnectorFeature: jest.fn(), registerGameConnectorEventHandler: jest.fn(),
  registerGameConnectorFeatureHandler: jest.fn(),
}));
jest.unstable_mockModule('../src/db/mongodb.js', () => ({ getMongoClient: jest.fn() }));
jest.unstable_mockModule('../src/utils/logger.js', () => ({ defaultLogger: { log: audit } }));
const { traderCapabilityHandler, traderRequestHandler } = await import('../src/handler/trader-management-handler.js');
const { attachTraderSubscriptions } = await import('../src/service/trader-live-service.js');
const app = express();
app.use((req, _res, next) => { Object.assign(req, { user }); next(); });
app.get('/server/:id/capability', traderCapabilityHandler);
app.post('/server/:id/request', traderRequestHandler);
const post = (body: Record<string, unknown>, serverId = 'a') =>
  request(app).post('/server/' + serverId + '/request').send({ requestId: randomUUID(), ...body });
const enabled = { status: 'enabled', version: 'v1' };
const flush = () => new Promise(resolve => setImmediate(resolve));

beforeEach(() => {
  user = { steamId: 'a', steamVerifiedAt: new Date() };
  allowed = true;
  rpc.mockReset().mockResolvedValue({ traders: [] });
  audit.mockClear();
  resetTraderAvailability('a');
  resetTraderAvailability('b');
  receiveTraderEvent('a', enabled);
  receiveTraderEvent('b', enabled);
});

test('requires a verified server administrator for reads, writes and status', async () => {
  expect((await request(app).get('/server/b/capability')).status).toBe(403);
  expect((await post({ operation: 'getTraderList' }, 'b')).status).toBe(403);
  user = { steamId: 'a' };
  expect((await post({ operation: 'triggerAllTraderCycle' })).status).toBe(403);
  user = undefined;
  expect((await request(app).get('/server/a/capability')).status).toBe(403);
  expect(rpc).not.toHaveBeenCalled();
});

test('limits ingredient price reads to the authorized server and bounded item lists', async () => {
  const query = { operation: 'getIngredientPrices', items: ['yarn'], includeSystem: false };
  rpc.mockResolvedValue({ prices: [] });
  expect((await post(query, 'b')).status).toBe(403);
  for (const items of [[], [null], [''], Array(257).fill('yarn')])
    expect((await post({ ...query, items })).status).toBe(400);
  expect((await post({ ...query, includeSystem: 'false' })).status).toBe(400);
  expect((await post(query)).body).toEqual({ prices: [] });
  expect(rpc).toHaveBeenCalledTimes(1);
  expect(audit).not.toHaveBeenCalled();
});

test('scopes draft price previews and Wallet codes as bounded reads', async () => {
  const operation = 'previewTraderOffer';
  const query = { operation, content: '[]' };
  const preview = { currencies: ['OZC'], prices: [] };
  rpc.mockResolvedValue(preview);
  expect((await post(query, 'b')).status).toBe(403);
  expect((await post({ ...query, file: '../other.json' })).status).toBe(400);
  expect((await post({ ...query, content: 'a'.repeat(16385) })).status).toBe(400);
  expect((await post({ ...query, stock: 7 })).status).toBe(400);
  expect((await post(query)).body).toEqual(preview);
  expect((await post({ ...query, file: 'johanna-trader.json' })).body).toEqual(preview);
  expect(rpc).toHaveBeenCalledTimes(2);
  expect(audit).not.toHaveBeenCalled();
});

test('rejects unsupported operations, extra authority and forbidden fields', async () => {
  for (const operation of ['createTrader', 'deleteTrader', 'moveTrader', 'updateTraderBalance',
    'deleteOfferFile', 'renameOfferFile', 'console', '__proto__', 'constructor']) {
    expect((await post({ operation })).status).toBe(400);
  }
  for (const extra of [{ adminId: 'b' }, { balance: 0 }, { x: 32 }, { requestId: 'bad' }]) {
    expect((await post({ operation: 'updateTraderName', id: 'one', name: 'new', revision: 'r', ...extra })).status).toBe(400);
  }
  expect((await post({ operation: 'updateTraderOffer', id: 'one', offerId: 'x', stock: -1, revision: 'r' })).status).toBe(400);
  expect(rpc).not.toHaveBeenCalled();
});

test('parses protected file bodies after authorization and rejects oversize or malformed documents', async () => {
  const body = { operation: 'updateOfferFile', file: 'custom.json', revision: 'r', content: 'a'.repeat(3 * 1024 * 1024) };
  expect((await post(body, 'b')).status).toBe(403);
  expect((await post({ ...body, content: body.content + body.content })).status).toBe(413);
  expect((await request(app).post('/server/a/request').type('json').send('{')).status).toBe(400);
  expect(rpc).not.toHaveBeenCalled();
  expect((await post(body)).status).toBe(200);
  expect(rpc).toHaveBeenCalledTimes(1);
});

test('enforces availability changes and prevents stale reads across a disable and re-enable', async () => {
  expect((await request(app).get('/server/a/capability')).body).toEqual(enabled);
  resetTraderAvailability('a', true);
  expect(traderAvailability('a').status).toBe('unavailable');
  resetTraderAvailability('a');
  resetTraderAvailability('a', true);
  expect(traderAvailability('a').status).toBe('unsupported');
  receiveTraderEvent('a', { ...enabled, status: 'disabled' });
  expect((await post({ operation: 'getTraderList' })).status).toBe(503);
  expect(rpc).not.toHaveBeenCalled();
  receiveTraderEvent('a', enabled);
  rpc.mockImplementationOnce(async () => {
    receiveTraderEvent('a', { ...enabled, status: 'disabled' });
    receiveTraderEvent('a', enabled);
    return { traders: [{ name: 'stale' }] };
  });
  expect((await post({ operation: 'getTraderList' })).body).toEqual({ error: 'unavailable' });
});

test('forwards stable mutation IDs once, reports uncertainty and audits without offer content', async () => {
  const command = { operation: 'updateOfferFile', file: 'custom.json', revision: 'r', content: 'private', requestId: randomUUID() };
  rpc.mockRejectedValueOnce(new ConnectorError('outcome_uncertain'));
  expect((await post(command)).status).toBe(504);
  expect(rpc).toHaveBeenCalledTimes(1);
  expect(rpc).toHaveBeenCalledWith('a', 'traderManagementV1', { ...command, adminId: 'a' });
  expect(audit).toHaveBeenCalledWith('Trader management', expect.objectContaining({
    adminId: 'a', serverId: 'a', requestId: command.requestId, target: command.file, outcome: 'outcome_uncertain',
  }));
  expect(JSON.stringify(audit.mock.calls)).not.toContain('private');
});

test('checks current game version before every hit and isolates pages, languages and servers', async () => {
  rpc.mockImplementation(async (serverId, _feature, body) => {
    const data = body as Record<string, unknown>;
    const version = traderAvailability(String(serverId)).version;
    if (data.operation === 'getGameDataVersion') return { version };
    return { version, entries: [{ serverId, language: data.language }], nextOffset: null };
  });
  const page = { operation: 'getAllItems', language: 'de', offset: 0 };
  const result = await post(page);
  expect((await post(page)).body).toEqual(result.body);
  expect(rpc).toHaveBeenCalledTimes(3);
  expect((await post({ ...page, language: 'en' })).body.entries[0].language).toBe('en');
  user = { steamId: 'b', steamVerifiedAt: new Date() };
  expect((await post(page, 'b')).body.entries[0].serverId).toBe('b');
  receiveTraderEvent('b', { ...enabled, version: 'v2' });
  expect((await post(page, 'b')).body.version).toBe('v2');
  receiveTraderEvent('b', { ...enabled, status: 'disabled' });
  expect((await post(page, 'b')).status).toBe(503);
  allowed = false;
  expect((await post(page, 'b')).status).toBe(403);
  expect(rpc).toHaveBeenCalledTimes(9);
});

test('delivers only authorized targeted notifications and clears pending events on disable', async () => {
  const live = attachTraderSubscriptions(new EventEmitter() as WebSocketServer);
  const sent: Record<string, unknown>[] = [];
  const socket = { readyState: WebSocket.OPEN, bufferedAmount: 0,
    send: (text: string) => sent.push(JSON.parse(text)) } as unknown as WebSocket;
  const subscribe = (serverId: string, token?: string) =>
    live.handle(socket, { type: 'traders.subscribe', schemaVersion: 1, serverId }, token);
  try {
    subscribe('a');
    subscribe('b', 'admin');
    subscribe('a', 'admin');
    await flush();
    expect(sent).toContainEqual({ type: 'traders.denied', schemaVersion: 1, serverId: 'b' });
    expect(sent).toContainEqual({ type: 'traders.status', schemaVersion: 1, serverId: 'a', status: 'enabled' });
    receiveTraderEvent('b', { ...enabled, change: 'stock', traderId: 'secret' });
    for (let i = 0; i < 10; i++) receiveTraderEvent('a', { ...enabled, change: 'stock', traderId: 'one' });
    await new Promise(resolve => setTimeout(resolve, 550));
    expect(sent.filter(item => item.type === 'traders.changed')).toEqual([
      { type: 'traders.changed', schemaVersion: 1, serverId: 'a', change: 'stock', traderId: 'one' },
    ]);
    receiveTraderEvent('a', { ...enabled, change: 'stock', traderId: 'two' });
    receiveTraderEvent('a', { ...enabled, status: 'disabled' });
    await flush();
    expect(sent.at(-1)).toMatchObject({ type: 'traders.status', status: 'disabled' });
    allowed = false;
    receiveTraderEvent('a', enabled);
    await flush();
    expect(sent.at(-1)).toMatchObject({ type: 'traders.denied', serverId: 'a' });
    expect(JSON.stringify(sent)).not.toContain('two');
  } finally { live.close(); }
});

test('reuses a representative paged item catalog without retransmitting definitions', async () => {
  const items = Array.from({ length: 4446 }, (_, index) => ({
    id: 'item-' + index, name: 'Item ' + index, type: 'item', category: 'test',
    variants: [0, 1, 2], stackSize: 64,
  }));
  let transmitted = 0;
  rpc.mockImplementation(async (_serverId, _feature, body) => {
    const data = body as Record<string, unknown>;
    if (data.operation === 'getGameDataVersion') return { version: 'v1' };
    const offset = Number(data.offset);
    const entries = items.slice(offset, offset + 256);
    const page = { version: 'v1', entries, nextOffset: offset + 256 < items.length ? offset + 256 : null };
    transmitted += Buffer.byteLength(JSON.stringify(page));
    return page;
  });
  const read = async () => {
    const entries = [];
    for (let offset = 0; offset < items.length; offset += 256) {
      const response = await post({ operation: 'getAllItems', offset });
      expect(response.status).toBe(200);
      entries.push(...response.body.entries);
    }
    expect(entries).toEqual(items);
  };
  await read();
  const before = transmitted;
  await read();
  expect(before).toBeGreaterThan(0);
  expect(transmitted).toBe(before);
  expect(rpc).toHaveBeenCalledTimes(54);
});
