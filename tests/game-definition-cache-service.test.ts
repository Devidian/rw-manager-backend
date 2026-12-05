import { createHash } from 'node:crypto';
import { jest } from '@jest/globals';
const data = new Map<string, unknown>();
const findOne = jest.fn(async ({ _id }: { _id: string }) => data.has(_id) ? { value: data.get(_id) } : null);
const updateOne = jest.fn(async ({ _id }: { _id: string }, update: { $set: { value: unknown } }) => { data.set(_id, update.$set.value); });
const rpc = jest.fn<(...args: unknown[]) => Promise<unknown>>();
class ConnectorError extends Error { constructor(readonly code: string) { super(code); } }
jest.unstable_mockModule('../src/db/mongodb.js', () => ({ getMongoClient: () => ({ db: () => ({ collection: () => ({ findOne, updateOne }) }) }) }));
jest.unstable_mockModule('../src/utils/app-config.js', () => ({ AppConfig: { mongoDatabaseName: 'test' } }));
jest.unstable_mockModule('../src/service/game-connector-websocket-service.js', () => ({ requestGameConnector: rpc, GameConnectorRequestError: ConnectorError }));
const { getGameDefinitions } = await import('../src/service/game-definition-cache-service.js');
const expectedFingerprint = createHash('sha256').update(JSON.stringify([{ id: 'apple', name: 'Apple' }])).digest('hex');
const meta = { gameVersion: '0.9.4+build.1', formatVersion: 1, scope: 'global', category: 'items', fingerprint: expectedFingerprint };
const payload = { ...meta, definitions: [{ id: 'apple', name: 'Apple' }] };

beforeEach(() => { data.clear(); rpc.mockReset(); });

test('shares exact compatible definitions and refreshes on request', async () => {
  rpc.mockImplementation(async (_server, _feature, request) => (request as { action: string }).action === 'metadata' ? meta : payload);
  expect(await getGameDefinitions('a', 'items')).toEqual(payload);
  expect(await getGameDefinitions('b', 'items')).toEqual(payload);
  expect(rpc.mock.calls.filter((call) => (call[2] as { action: string }).action === 'get')).toHaveLength(1);
  await getGameDefinitions('b', 'items', true);
  expect(rpc.mock.calls.filter((call) => (call[2] as { action: string }).action === 'get')).toHaveLength(2);
});

test('does not share server-specific definitions and rejects changed metadata', async () => {
  const serverMeta = { ...meta, scope: 'server' };
  rpc.mockImplementation(async (_server, _feature, request) => (request as { action: string }).action === 'metadata' ? serverMeta : { ...payload, ...serverMeta });
  await getGameDefinitions('a', 'items');
  await getGameDefinitions('b', 'items');
  expect(data.size).toBe(0);
  rpc.mockImplementation(async (_server, _feature, request) => (request as { action: string }).action === 'metadata' ? meta : { ...payload, fingerprint: 'b'.repeat(64) });
  await expect(getGameDefinitions('a', 'items')).rejects.toMatchObject({ code: 'definitions_changed' });
});

test('isolates clothing from item definitions even when projections match', async () => {
  rpc.mockImplementation(async (_server, _feature, request) => {
    const category = (request as { category: string }).category;
    const categoryMeta = { ...meta, category };
    return (request as { action: string }).action === 'metadata' ? categoryMeta : { ...payload, category };
  });
  await getGameDefinitions('a', 'items');
  expect(await getGameDefinitions('a', 'clothing')).toEqual({ ...payload, category: 'clothing' });
  expect(data.size).toBe(2);
  expect(rpc.mock.calls.filter((call) => (call[2] as { action: string }).action === 'get')).toHaveLength(2);
});
