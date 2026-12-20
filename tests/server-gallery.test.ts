import { jest } from '@jest/globals';
import type { Request, Response as ExpressResponse } from 'express';
import type { ServerConfig } from '../src/interfaces/server-config.js';

const findServerById = jest.fn<(id: string) => Promise<ServerConfig | undefined>>();
const fetchMock = jest.fn<typeof fetch>();
const nativeFetch = global.fetch;
const getCachedPluginData = jest.fn<(id: string) => { plugins: { name: string; valid: boolean }[] } | undefined>();
jest.unstable_mockModule('../src/service/plugin-data-cache-service.js', () => ({ getCachedPluginData }));
const listServers = jest.fn<() => Promise<ServerConfig[]>>();
jest.unstable_mockModule('../src/db/manager-store.js', () => ({
  listServers,
  findServerById, resetServerConnectorCredential: jest.fn(),
}));
jest.unstable_mockModule('../src/service/game-connector-websocket-service.js', () => ({
  requestGameConnectorCredentialReset: jest.fn(),
}));
jest.unstable_mockModule('../src/service/game-connector-credential-service.js', () => ({
  gameConnectorAuthorizationHeader: (server: ServerConfig) =>
    server.connectorCredential ? 'Bearer dev-secret' : undefined,
}));

const { randomGalleryHandler, getServerGalleryHandler, getServerGalleryImageHandler } = await import('../src/handler/get-server-gallery-handler.js');
const server: ServerConfig = {
  id: 'testing', label: 'Gallery test', queryUrl: 'https://query.example/world', createdAt: new Date(),
  connectorCredential: 'test-credential', public: true,
};
const imageId = '95dd00ef-73e1-46bd-9985-82dba5397c15';
const base = '/api/data/server/testing/gallery';
const metadata = { id: imageId, title: 'The cave', description: '<a>rocks</a>', capturedAtMs: 42, x: 1, y: 2, z: 3 };
const page = { version: 1, available: true, mapLayerAvailable: true, items: [metadata], nextOffset: null };

function req(params = {}, query = {}) {
  return { params: { id: server.id, ...params }, query } as unknown as Request;
}

function res() {
  const recorder = {
    setHeader: jest.fn().mockReturnThis(), json: jest.fn(), status: jest.fn().mockReturnThis(), end: jest.fn(),
  };
  return { recorder, response: recorder as unknown as ExpressResponse };
}

beforeEach(() => {
  listServers.mockReset().mockResolvedValue([server, { ...server, id: 'broken' }, { ...server, public: false }, { ...server, blocked: true }]);
  findServerById.mockReset().mockResolvedValue(server);
  getCachedPluginData.mockReset();
  fetchMock.mockReset();
  global.fetch = fetchMock;
});
afterEach(() => { global.fetch = nativeFetch; });

test('serves a guest page through the secured native route and allowlists each image field', async () => {
  fetchMock.mockResolvedValueOnce(Response.json({
    ...page, nextOffset: 10,
    items: [{ ...metadata, creatorId: 7, approvedBy: 'admin', file: '/secret/path', imageUrl: 'https://query.example' }],
  }));
  const { recorder, response } = res();
  await getServerGalleryHandler(req({}, { offset: '9', limit: '1' }), response);
  expect(fetchMock).toHaveBeenCalledWith(
    'https://query.example/world/plugins/oz---server-gallery/gallery?offset=9&limit=1',
    expect.objectContaining({ redirect: 'error', headers: { Authorization: 'Bearer dev-secret' } }),
  );
  expect(recorder.setHeader).toHaveBeenCalledWith('Cache-Control', 'no-store');
  expect(recorder.json).toHaveBeenCalledWith({
    available: true, mapLayerAvailable: true, nextOffset: 10,
    items: [{ ...metadata, imageUrl: `${base}/${imageId}/main`, thumbnailUrl: `${base}/${imageId}/thumbnail` }],
  });
});

test.each([
  { ...page, available: false },
  { ...page, version: 2 },
  { ...page, nextOffset: 0 },
])('closes guest metadata and map for disabled or incompatible responses', async (upstream) => {
  fetchMock.mockResolvedValueOnce(Response.json(upstream));
  const { recorder, response } = res();
  await getServerGalleryHandler(req(), response);
  expect(recorder.json).toHaveBeenCalledWith({
    available: false, mapLayerAvailable: false, nextOffset: null, items: [],
  });
});

test.each([
  { public: false }, { blocked: true }, { connectorCredential: undefined },
])('does not contact unpublished, blocked or unpaired servers', async (settings) => {
  findServerById.mockResolvedValue({ ...server, ...settings });
  const { recorder, response } = res();
  await getServerGalleryImageHandler(req({ imageId, variant: 'main' }), response);
  expect(recorder.status).toHaveBeenCalledWith(404);
  expect(fetchMock).not.toHaveBeenCalled();
});

test('refetches a known image URL after the upstream revokes approval', async () => {
  const jpeg = Uint8Array.of(0xff, 0xd8, 0x11, 0xff, 0xd9);
  fetchMock.mockResolvedValueOnce(new Response(jpeg, { headers: { 'Content-Type': 'image/jpeg' } }))
    .mockResolvedValueOnce(new Response('', { status: 404 }));
  const route = req({ imageId, variant: 'thumbnail' });
  const first = res();
  await getServerGalleryImageHandler(route, first.response);
  expect(first.recorder.setHeader).toHaveBeenCalledWith('Cache-Control', 'no-store');
  expect(first.recorder.end).toHaveBeenCalledWith(Buffer.from(jpeg));

  const revoked = res();
  await getServerGalleryImageHandler(route, revoked.response);
  expect(revoked.recorder.status).toHaveBeenCalledWith(404);
  expect(revoked.recorder.end).toHaveBeenCalledWith();
  expect(fetchMock).toHaveBeenCalledTimes(2);
});

test('rejects invalid client identifiers before resolving the game server', async () => {
  const { recorder, response } = res();
  await getServerGalleryImageHandler(req({ imageId: '../private', variant: 'thumbnail' }), response);
  expect(recorder.status).toHaveBeenCalledWith(404);
  expect(findServerById).not.toHaveBeenCalled();
});

test.each([
  { 'Content-Type': 'text/html' },
  { 'Content-Type': 'image/jpeg', 'Content-Length': '2097153' },
])('rejects non-image and oversized upstream thumbnail responses', async (headers) => {
  fetchMock.mockResolvedValueOnce(new Response('unexpected upstream content', { headers: new Headers(headers as Record<string, string>) }));
  const { recorder, response } = res();
  await getServerGalleryImageHandler(req({ imageId, variant: 'thumbnail' }), response);
  expect(recorder.status).toHaveBeenCalledWith(404);
  expect(recorder.end).toHaveBeenCalledWith();
});

test('samples once per paired public server and isolates a broken peer', async () => {
  findServerById.mockImplementation(async id => ({ ...server, id }));
  fetchMock.mockResolvedValueOnce(Response.json(page)).mockRejectedValueOnce(new Error('offline'));
  const { recorder, response } = res();
  await randomGalleryHandler(Object.assign(req(), { body: { previous: [{ serverId: server.id, imageId }] } }), response);
  expect(fetchMock).toHaveBeenCalledTimes(2);
  expect(String(fetchMock.mock.calls[0][0])).toContain('random=1&previous=' + imageId);
  expect(recorder.json).toHaveBeenCalledWith({ items: [
    { serverId: server.id, serverName: server.label, mapLayerAvailable: true, image: expect.objectContaining({ id: imageId }) },
  ] });
});

test('legacy paginated peers still rotate when the previous image is first', async () => {
  const other = { ...metadata, id: '95dd00ef-73e1-46bd-9985-82dba5397c16' };
  findServerById.mockImplementation(async id => id === server.id ? server : undefined);
  fetchMock.mockResolvedValueOnce(Response.json({ ...page, nextOffset: 1 }))
    .mockResolvedValueOnce(Response.json({ ...page, items: [other] }));
  const { recorder, response } = res();
  await randomGalleryHandler(Object.assign(req(), { body: { previous: [{ serverId: server.id, imageId }] } }), response);
  expect(recorder.json).toHaveBeenCalledWith({ items: [expect.objectContaining({ image: expect.objectContaining({ id: other.id }) })] });
});

test('uses fresh inventory to exclude non-gallery peers without caching publication decisions', async () => {
  listServers.mockResolvedValue([server, { ...server, id: 'tools-only' }]);
  getCachedPluginData.mockImplementation(id => ({
    plugins: [{ name: id === server.id ? 'OZ - Server Gallery' : 'OZ - Tools', valid: true }],
  }));
  findServerById.mockImplementation(async id => ({ ...server, id }));
  fetchMock.mockResolvedValueOnce(Response.json(page)).mockResolvedValueOnce(Response.json({ ...page, items: [] }));
  const { recorder, response } = res();
  const request = Object.assign(req(), { body: { previous: [] } });
  await randomGalleryHandler(request, response);
  await randomGalleryHandler(request, response);
  expect(findServerById.mock.calls).toEqual([[server.id], [server.id]]);
  expect(fetchMock).toHaveBeenCalledTimes(2);
  expect(recorder.json).toHaveBeenLastCalledWith({ items: [] });
});

test('cold cache probes time out, skip retries for a minute and recover', async () => {
  const id = 'slow-peer';
  listServers.mockResolvedValue([{ ...server, id }]);
  findServerById.mockResolvedValue({ ...server, id });
  fetchMock.mockImplementationOnce(async (_, options) => new Promise<Response>((_, reject) => {
    options!.signal!.addEventListener('abort', () => reject(new Error('timeout')), { once: true });
  })).mockResolvedValueOnce(Response.json(page));
  const { recorder, response } = res();
  const request = Object.assign(req(), { body: { previous: [] } });
  await randomGalleryHandler(request, response);
  await randomGalleryHandler(request, response);
  expect(fetchMock).toHaveBeenCalledTimes(1);
  const clock = jest.spyOn(Date, 'now').mockReturnValue(Date.now() + 61_000);
  try {
    await randomGalleryHandler(request, response);
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(recorder.json).toHaveBeenLastCalledWith({ items: [expect.objectContaining({ serverId: id })] });
  } finally {
    clock.mockRestore();
  }
});
