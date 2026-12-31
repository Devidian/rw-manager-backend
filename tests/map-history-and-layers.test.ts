import { jest } from '@jest/globals';
import express from 'express';
import request from 'supertest';

const fetchPage = jest.fn<(...args: unknown[]) => Promise<unknown>>();
const markets = jest.fn<(...args: unknown[]) => Promise<unknown>>();
const offers = jest.fn<(...args: unknown[]) => Promise<unknown>>();
const server = { id: 'public', public: true, label: 'World', queryUrl: 'http://example.test/', createdAt: new Date() };
const sector = { sectorX: -1, sectorZ: 2, bitmap: 'abc', updatedAtMs: 42 };
const page = { schemaVersion: 1, sectors: [sector], hasMore: false };

jest.unstable_mockModule('typia', () => ({ default: { assert: (v: unknown) => v } }));
jest.unstable_mockModule('../src/service/native-plugin-request-service.js', () => ({ fetchNativePluginJson: fetchPage }));
jest.unstable_mockModule('../src/service/server-plugin-data-service.js', () => ({ getCachedServerPlayers: () => [{ uid: 'player' }] }));
jest.unstable_mockModule('../src/service/map-layer-service.js', () => ({
  getMapNpcMarkets: markets, getMapGlobalMarketplaceOffers: offers,
}));
jest.unstable_mockModule('../src/handler/map-layer-access.js', () => ({
  requestMapLayerAccess: (user?: { steamId: string }) => ({
    manager: user?.steamId === 'player' || user?.steamId === 'admin',
    history: user?.steamId === 'player',
  }),
}));
jest.unstable_mockModule('../src/handler/server-route-context.js', () => ({
  prepareServerRoute: (req: express.Request) => {
    if (req.query.invalid) throw new Error('unknown');
    return req.query.global ? undefined : server;
  },
  serverRouteError: () => ({ status: 404, error: 'unknown' }),
}));

const { getPlayerMapHistory } = await import('../src/service/player-map-history-service.js');
const { getPlayerMapHistoryHandler } = await import('../src/handler/get-player-map-history-handler.js');
const { getMapNpcMarketsHandler } = await import('../src/handler/get-map-npc-markets-handler.js');
const { getMapGlobalMarketplaceOffersHandler } = await import('../src/handler/get-map-global-marketplace-offers-handler.js');
const app = express();
app.use((req, _res, next) => {
  if (req.query.uid) Object.assign(req, { user: { steamId: req.query.uid } });
  next();
});
app.get('/history', getPlayerMapHistoryHandler);
app.get('/offers', getMapGlobalMarketplaceOffersHandler);
app.get('/npc/:kind', getMapNpcMarketsHandler);

beforeEach(() => { fetchPage.mockReset(); });

test('history checks server and consent before requesting any sectors', async () => {
  for (const suffix of ['', '?uid=other', '?uid=admin', '?uid=player&global=1']) await request(app).get('/history' + suffix).expect(403);
  expect(await getPlayerMapHistory(server, 'unknown')).toBeNull();
  expect(fetchPage).not.toHaveBeenCalled();
});

test('combines consecutive pages privately and reuses a complete result', async () => {
  fetchPage.mockResolvedValueOnce({ ok: true, data: { ...page, hasMore: true } })
    .mockResolvedValueOnce({ ok: true, data: page });
  for (let i = 0; i < 2; i++) {
    await request(app).get('/history?uid=player').expect('Cache-Control', 'private, max-age=60')
      .expect(200, { schemaVersion: 1, available: true, sectorSizeChunks: 256, items: [sector, sector] });
  }
  expect(fetchPage).toHaveBeenCalledTimes(2);
  expect(fetchPage).toHaveBeenLastCalledWith(server, 'http://example.test/plugins/oz---land-claim/player-map?uid=player&page=1&pageSize=100');
});

test('rejects malformed or incomplete histories without exposing partial data', async () => {
  const invalid = [null, 1, {}, { ...page, hasMore: 0 }, { ...page, sectors: null },
    ...[null, 2, {}, { ...sector, sectorX: 0.1 }, { ...sector, sectorZ: Infinity },
      { ...sector, bitmap: false }, { ...sector, updatedAtMs: null }].map(item => ({ ...page, sectors: [item] }))];
  for (const [i, data] of invalid.entries()) {
    fetchPage.mockResolvedValueOnce({ ok: true, data });
    expect(await getPlayerMapHistory({ ...server, id: 'bad-' + i }, 'player')).toBeNull();
  }
  fetchPage.mockResolvedValue({ ok: true, data: { ...page, hasMore: true } });
  expect(await getPlayerMapHistory({ ...server, id: 'loop' }, 'player')).toBeNull();
  expect(fetchPage).toHaveBeenCalledTimes(invalid.length + 100);
});

test('history marks failed plugin reads unavailable', async () => {
  jest.useFakeTimers({ doNotFake: ['nextTick', 'setImmediate'] });
  try {
    jest.advanceTimersByTime(61000);
    fetchPage.mockResolvedValue({ ok: false });
    await request(app).get('/history?uid=player').expect(200, { schemaVersion: 1, available: false, sectorSizeChunks: 256, items: [] });
  } finally { jest.useRealTimers(); }
});

test('maps scoped and global markets and rejects unknown layers or absent consent', async () => {
  await request(app).get('/npc/invalid').expect(404);
  await request(app).get('/npc/shop-traders').expect(403);
  expect(markets).not.toHaveBeenCalled();
  markets.mockResolvedValueOnce(null).mockResolvedValueOnce([]);
  offers.mockResolvedValueOnce([]).mockResolvedValueOnce(null);
  for (const [route, available] of [['/npc/shop-traders?uid=player', false], ['/npc/market-criers?uid=player', true],
    ['/offers', true], ['/offers?global=1', false]] as const) {
    await request(app).get(route).expect('Cache-Control', 'no-store').expect(200, { schemaVersion: 1, available, items: [] });
  }
  expect(markets.mock.calls).toEqual([['shopTraders', 'public'], ['marketCriers', 'public']]);
  expect(offers.mock.calls).toEqual([[undefined, 'public'], []]);
  for (const route of ['/history', '/offers', '/npc/shop-traders']) await request(app).get(route + '?invalid=1').expect(404);
});
