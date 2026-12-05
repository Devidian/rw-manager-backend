import { jest } from '@jest/globals';
import express from 'express';
import request from 'supertest';
let user: { steamId: string; steamVerifiedAt?: Date } | undefined;
const rpc = jest.fn<(...args: unknown[]) => Promise<unknown>>(async () => ({ revision: 'r1' }));
const features = new Set<string>();
const definitions = jest.fn<(...args: unknown[]) => Promise<unknown>>(async () => ({ definitions: [] }));
class ConnectorError extends Error { constructor(readonly code: string) { super(code); } }
jest.unstable_mockModule('../src/db/manager-store.js', () => ({ findServerById: async (id: string) => ({ id }) }));
jest.unstable_mockModule('../src/service/player-projection-service.js', () => ({ adminOf: (server: { id: string }, steamId: string) => server.id === steamId }));
jest.unstable_mockModule('../src/service/game-connector-websocket-service.js', () => ({
  GameConnectorRequestError: ConnectorError, requestGameConnector: rpc, hasActiveGameConnectorFeature: (_id: string, feature: string) => features.has(feature),
}));
jest.unstable_mockModule('../src/service/game-definition-cache-service.js', () => ({ getGameDefinitions: definitions }));
const { bossCapabilityHandler, bossRequestHandler, gameDefinitionsHandler } = await import('../src/handler/boss-configuration-handler.js');
const app = express();
app.use(express.json());
app.use((req, _res, next) => { Object.assign(req, { user }); next(); });
app.get('/server/:id/capability', bossCapabilityHandler);
app.post('/server/:id/request', bossRequestHandler);
app.get('/server/:id/definitions/:category', gameDefinitionsHandler);

beforeEach(() => { rpc.mockReset().mockResolvedValue({ revision: 'r1' }); definitions.mockReset().mockResolvedValue({ definitions: [] }); features.clear(); user = { steamId: 'a', steamVerifiedAt: new Date() }; });

test('enforces verified administration for capabilities and every operation', async () => {
  expect((await request(app).get('/server/b/capability')).status).toBe(403);
  expect((await request(app).post('/server/b/request').send({ action: 'list', kind: 'boss' })).status).toBe(403);
  user = { steamId: 'a' };
  expect((await request(app).post('/server/a/request').send({ action: 'list', kind: 'boss' })).status).toBe(403);
  expect(rpc).not.toHaveBeenCalled();
  user.steamVerifiedAt = new Date();
  expect((await request(app).post('/server/a/request').send({ action: 'list', kind: 'boss' })).body).toEqual({ revision: 'r1' });
  expect(rpc).toHaveBeenCalledTimes(1);
});

test('advertises name groups independently and routes each configuration kind to its feature', async () => {
  features.add('bossConfigurationV1');
  expect((await request(app).get('/server/a/capability')).body).toEqual({ available: true, nameGroups: false });
  features.add('bossNameGroupsV1');
  expect((await request(app).get('/server/a/capability')).body).toEqual({ available: true, nameGroups: true });
  const body = { action: 'list', kind: 'names' };
  expect((await request(app).post('/server/a/request').send(body)).status).toBe(200);
  expect(rpc).toHaveBeenLastCalledWith('a', 'bossNameGroupsV1', body);
  const oldBody = { action: 'list', kind: 'loot' };
  await request(app).post('/server/a/request').send(oldBody);
  expect(rpc).toHaveBeenLastCalledWith('a', 'bossConfigurationV1', oldBody);
});

test('validates categories and forwards definition refresh only for verified admins', async () => {
  expect((await request(app).get('/server/b/definitions/items')).status).toBe(403);
  expect((await request(app).get('/server/a/definitions/invalid')).status).toBe(400);
  expect(definitions).not.toHaveBeenCalled();
  expect((await request(app).get('/server/a/definitions/clothing?refresh=true')).body).toEqual({ definitions: [] });
  expect(definitions).toHaveBeenCalledWith('a', 'clothing', true);
  await request(app).get('/server/a/definitions/npcs');
  expect(definitions).toHaveBeenLastCalledWith('a', 'npcs', false);
});

test.each([
  ['outcome_uncertain', 504],
  ['request_too_large', 413],
  ['definitions_changed', 409],
  ['unavailable', 503],
] as const)('maps connector error %s to HTTP %i', async (code, status) => {
  rpc.mockRejectedValueOnce(new ConnectorError(code));
  expect((await request(app).post('/server/a/request').send({ action: 'list', kind: 'boss' })).status).toBe(status);
  definitions.mockRejectedValueOnce(new ConnectorError(code));
  expect((await request(app).get('/server/a/definitions/items')).status).toBe(status);
});

test('rejects malformed configuration requests and masks internal errors', async () => {
  for (const body of [[], { action: 'unknown', kind: 'boss' }, { action: 'list', kind: 'other' }]) {
    expect((await request(app).post('/server/a/request').send(body)).status).toBe(400);
  }
  rpc.mockRejectedValueOnce(new Error('private details'));
  const failure = await request(app).post('/server/a/request').send({ action: 'list', kind: 'boss' });
  expect(failure.status).toBe(500);
  expect(failure.body).toEqual({ error: 'internal_error' });
});
