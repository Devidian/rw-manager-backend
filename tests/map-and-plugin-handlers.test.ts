import { jest } from '@jest/globals';
import express from 'express';
import type { AddressInfo } from 'node:net';
import { createServer } from 'node:http';
import type { Request, Response } from 'express';
import type { GetServerMapResponse } from '../src/dto/get-server-map-response.js';
import type { MapMetadata } from '../src/interfaces/map-metadata.js';
import type { PluginInfo } from '../src/interfaces/plugin-info.js';

const getFirstCachedPluginDataMock =
  jest.fn<() => { plugins: PluginInfo[] } | undefined>();
const getCachedPluginDataMock =
  jest.fn<() => { plugins: PluginInfo[] } | undefined>();
const getServerMapMock = jest.fn<() => Promise<GetServerMapResponse>>();
const getStoredServerMapMock = jest.fn<(id: string) => Promise<GetServerMapResponse>>();
const getUserFromBearerTokenMock = jest.fn(async (_authorization?: string) => null as { id: string } | null);

jest.unstable_mockModule('typia', () => ({
  default: { assert: (value: unknown) => value },
}));
jest.unstable_mockModule('../src/service/plugin-data-cache-service.js', () => ({
  getCachedPluginData: getCachedPluginDataMock,
  getFirstCachedPluginData: getFirstCachedPluginDataMock,
}));
jest.unstable_mockModule('../src/service/map-service.js', () => ({
  getServerMap: getServerMapMock,
  getNativeRendererMap: jest.fn(),
}));
jest.unstable_mockModule('../src/service/server-map-service.js', () => ({
  getStoredServerMap: getStoredServerMapMock,
  getStoredNativeMapTile: jest.fn(),
}));
jest.unstable_mockModule('../src/service/auth-token-service.js', () => ({
  getUserFromBearerToken: getUserFromBearerTokenMock,
}));
// Keep the real data router and auth middleware while isolating unrelated handlers.
jest.unstable_mockModule('../src/handler/get-server-header-handler.js', () => ({
  getServerHeaderHandler: jest.fn(),
}));
jest.unstable_mockModule('../src/handler/get-map-global-marketplace-offers-handler.js', () => ({
  getMapGlobalMarketplaceOffersHandler: jest.fn(),
}));
jest.unstable_mockModule('../src/handler/get-map-npc-markets-handler.js', () => ({
  getMapNpcMarketsHandler: jest.fn(),
}));
jest.unstable_mockModule('../src/handler/get-player-map-history-handler.js', () => ({
  getPlayerMapHistoryHandler: (_req: Request, res: Response) => res.sendStatus(204),
}));

const { listServerPluginsHandler } = await import(
  '../src/handler/list-server-plugins-handler.js'
);
const { getServerMapHandler } = await import(
  '../src/handler/get-server-map-handler.js'
);
const { default: dataServerRouter } = await import('../src/router/data-server-router.js');
describe('map and plugin handlers', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  test('plugin handler returns inventory and handles service errors', async () => {
    const response = createResponse();
    getFirstCachedPluginDataMock.mockReturnValue({
      plugins: [{ name: 'OZ - Admin Utils', valid: true }],
    });

    await listServerPluginsHandler({} as Request, response.res);

    expect(response.setHeader).toHaveBeenCalledWith('Cache-Control', 'no-store');
    expect(response.json).toHaveBeenCalledWith({
      available: true,
      nativeAccess: 'available',
      items: [{ name: 'OZ - Admin Utils', valid: true }],
      latestVersions: {},
    });

    getFirstCachedPluginDataMock.mockImplementationOnce(() => {
      throw new Error('inventory failed');
    });
    await listServerPluginsHandler({} as Request, response.res);
    expect(response.status).toHaveBeenCalledWith(500);
    expect(response.json).toHaveBeenCalledWith({ error: 'inventory failed' });

    getFirstCachedPluginDataMock.mockImplementationOnce(() => {
      throw 'unknown';
    });
    await listServerPluginsHandler({} as Request, response.res);
    expect(response.json).toHaveBeenCalledWith({ error: 'UNKNOWN_ERROR' });
  });

  test('map handler returns availability and handles service errors', async () => {
    const response = createResponse();
    getServerMapMock.mockResolvedValue({ available: false });

    await getServerMapHandler({} as Request, response.res);

    expect(response.setHeader).toHaveBeenCalledWith('Cache-Control', 'no-store');
    expect(response.json).toHaveBeenCalledWith({ available: false });

    getServerMapMock.mockRejectedValue(new Error('map failed'));
    await getServerMapHandler({} as Request, response.res);
    expect(response.status).toHaveBeenCalledWith(500);
    expect(response.json).toHaveBeenCalledWith({ error: 'map failed' });

    getServerMapMock.mockRejectedValue('unknown');
    await getServerMapHandler({} as Request, response.res);
    expect(response.json).toHaveBeenCalledWith({ error: 'UNKNOWN_ERROR' });
  });

});

describe('satellite map metadata routes', () => {
  const app = express();
  app.use('/api/data', dataServerRouter);
  app.get('/api/storage/server/:id/map', getServerMapHandler);
  const bounds = { minX: 0, minZ: 0, maxX: 1, maxZ: 1 };
  const metadata: MapMetadata = {
    schemaVersion: 6, worldKey: 'server-1', worldName: 'World', tileSize: 256,
    chunkSize: 32, pixelsPerBlock: 4, nativeTileSizeChunks: 2, minZoom: 0, nativeZoom: 8,
    generatedChunkBounds: bounds, generatedTileBounds: bounds, updatedAt: '2026-12-09T00:00:00Z',
    tileUrl: '/server-1/{z}/{x}/{y}.png', satelliteTileUrl: '/server-1/satellite/{z}/{x}/{y}.png',
  };
  const publicMapPath = '/api/data/server/server-1/map';
  const server = createServer(app);
  let baseUrl: string;

  beforeAll(async () => {
    await new Promise<void>((resolve, reject) => {
      server.once('error', reject).listen(0, '127.0.0.1', resolve);
    });
    baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });

  afterAll(async () => {
    if (!server.listening) return;
    await new Promise<void>((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
  });

  beforeEach(() => {
    getServerMapMock.mockResolvedValue({ available: true, metadata });
    getStoredServerMapMock.mockResolvedValue({ available: true, metadata });
    getUserFromBearerTokenMock.mockResolvedValue(null);
  });

  test.each([
    publicMapPath,
    `${publicMapPath}?allowSat=0`,
    `${publicMapPath}?allowSat=true`,
    `${publicMapPath}?allowSat=1&allowSat=1`,
    '/api/data/server/map?allowSat=1',
    '/api/data/server/%20/map?allowSat=1',
    '/api/storage/server/server-1/map?allowSat=1',
  ])('keeps the guest projection for %s', async (path) => {
    const response = await fetch(`${baseUrl}${path}`);
    expect(response.status).toBe(200);
    expect(response.headers.get('Cache-Control')).toBe('no-store');
    const payload = await response.json();
    expect(payload).toMatchObject({ available: true, metadata: { tileUrl: metadata.tileUrl } });
    expect(payload.metadata).not.toHaveProperty('satelliteTileUrl');
  });

  test('exposes the published imagery for an opted-in guest', async () => {
    const response = await fetch(`${baseUrl}${publicMapPath}?allowSat=1`);
    expect(response.headers.get('Cache-Control')).toBe('no-store');
    expect(await response.json()).toMatchObject({
      available: true,
      metadata: { satelliteTileUrl: '/server-1/satellite/{z}/{x}/{y}.png' },
    });
    expect(getStoredServerMapMock).toHaveBeenLastCalledWith('server-1');
  });

  test('keeps the satellite URL for authenticated regular maps', async () => {
    getUserFromBearerTokenMock.mockResolvedValueOnce({ id: 'user-1' });
    const response = await fetch(`${baseUrl}/api/storage/server/server-1/map`, {
      headers: { Authorization: 'Bearer session' },
    });
    expect(await response.json()).toMatchObject({
      available: true,
      metadata: { satelliteTileUrl: '/server-1/satellite/{z}/{x}/{y}.png' },
    });
  });

  test('preserves map availability and private-layer authorization', async () => {
    getStoredServerMapMock.mockResolvedValueOnce({ available: false });
    const unavailable = await fetch(`${baseUrl}${publicMapPath}?allowSat=1`);
    expect(await unavailable.json()).toEqual({ available: false });

    getStoredServerMapMock.mockRejectedValueOnce(new Error('SERVER_NOT_FOUND'));
    const unknown = await fetch(`${baseUrl}/api/data/server/unknown/map?allowSat=1`);
    expect(unknown.status).toBe(404);

    const privateLayer = await fetch(`${baseUrl}${publicMapPath}/layers/player-history?allowSat=1`);
    expect(privateLayer.status).toBe(401);
  });
});

function createResponse() {
  const response = {
    setHeader: jest.fn(),
    json: jest.fn(),
    status: jest.fn(),
  };
  for (const method of Object.values(response)) {
    method.mockReturnValue(response);
  }
  return { ...response, res: response as unknown as Response };
}
