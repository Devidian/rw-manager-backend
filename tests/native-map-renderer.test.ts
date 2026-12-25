import { jest } from '@jest/globals';
import express from 'express';
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import request from 'supertest';
import { nonStorageDb } from '../src/db/non-storage-store.js';
import type { ServerConfig } from '../src/interfaces/server-config.js';

jest.unstable_mockModule('typia', () => ({
  default: { assert: (value: unknown) => value },
}));

const ROOT = '/plugins/oz---map-renderer/';
const PUBLIC_ORIGIN = 'https://manager.example';
const MAP_PATH = '/api/data/server/catalog-id/map';
const TILE_PATH = `${MAP_PATH}/tile`;
const TERRAIN = '8/-2/3.png';
const SATELLITE = 'satellite/0/0/-1.png';
const ETAG = '"' + 'a'.repeat(64) + '"';
const PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jR88AAAAASUVORK5CYII=',
  'base64',
);
const bounds = { minX: -4, minZ: 2, maxX: 6, maxZ: 9 };
const atlas = {
  schemaVersion: 6, serverId: 'oz-map', displayName: 'oz-map', tileSize: 256,
  chunkSize: 32, pixelsPerBlock: 4, nativeTileSizeChunks: 2, minZoom: 0, nativeZoom: 8,
  generatedChunkBounds: bounds, generatedTileBounds: bounds, updatedAt: '2026-12-24T00:00:00Z',
  tileUrl: ROOT + 'tile?path={z}/{x}/{y}.png',
  satelliteTileUrl: ROOT + 'tile?path=satellite/{z}/{x}/{y}.png',
};

const upstreamRequests: IncomingMessage[] = [];
let serveUpstream: (req: IncomingMessage, res: ServerResponse) => void;
const upstream = createServer((req, res) => {
  upstreamRequests.push(req);
  serveUpstream(req, res);
});
const app = express();
const originalEnv = { ...process.env };
let mapUrl: string;
let stored: ServerConfig;

beforeAll(async () => {
  await new Promise<void>((resolve, reject) => upstream.once('error', reject).listen(0, '127.0.0.1', resolve));
  mapUrl = `http://127.0.0.1:${(upstream.address() as AddressInfo).port}${ROOT}`;
  process.env.ENABLE_AUTH = 'false';
  process.env.ENABLE_DATA = 'true';
  process.env.ENABLE_STORAGE = 'true';
  const { default: api } = await import('../src/router/api-router.js');
  app.use('/api', api);
});

afterAll(async () => {
  nonStorageDb.data.servers = [];
  for (const key of Object.keys(process.env)) {
    if (!(key in originalEnv)) delete process.env[key];
  }
  Object.assign(process.env, originalEnv);
  if (upstream.listening) {
    await new Promise<void>((resolve, reject) => upstream.close(error => error ? reject(error) : resolve()));
  }
});

beforeEach(() => {
  upstreamRequests.length = 0;
  process.env.ENABLE_DATA = 'true';
  process.env.MAP_NATIVE_ENDPOINTS = JSON.stringify({ 'catalog-id': mapUrl });
  process.env.MAP_NATIVE_PUBLIC_ORIGIN = PUBLIC_ORIGIN;
  stored = {
    id: 'catalog-id', alternateIds: ['former-id'], mapSourceId: 'legacy-id',
    mapUrl, queryUrl: 'http://example.test/', public: true, label: 'World', createdAt: new Date(),
  };
  nonStorageDb.data.servers = [stored];
  serveUpstream = (req, res) => {
    if (req.url === ROOT + 'metadata.json') {
      res.setHeader('Content-Type', 'application/json; charset=utf-8');
      res.end(JSON.stringify(atlas));
    } else if ([TERRAIN, SATELLITE].some(path => req.url === ROOT + 'tile?path=' + path)) {
      res.setHeader('ETag', ETAG);
      if (req.headers['if-none-match'] === ETAG) {
        res.writeHead(304).end();
      } else {
        res.setHeader('Set-Cookie', 'upstream=secret');
        res.setHeader('Content-Type', 'image/png');
        res.end(PNG);
      }
    } else {
      res.writeHead(404).end();
    }
  };
});

test('projects Atlas metadata and serves both layers through HTTPS URLs using the canonical Manager ID', async () => {
  const guest = await request(app).get('/api/data/server/former-id/map').expect(200);
  const embedded = await request(app).get(MAP_PATH + '?allowSat=1').expect(200);
  const terrain = PUBLIC_ORIGIN + TILE_PATH + '?path={z}/{x}/{y}.png';
  const satellite = PUBLIC_ORIGIN + TILE_PATH + '?path=satellite/{z}/{x}/{y}.png';
  expect(guest.body.metadata).not.toHaveProperty('satelliteTileUrl');
  expect(embedded.body).toEqual({ available: true, metadata: {
    ...atlas, serverId: stored.id, worldKey: stored.id, worldName: atlas.displayName,
    tileUrl: terrain, satelliteTileUrl: satellite,
  } });
  expect(upstreamRequests.map(req => req.url)).toEqual([ROOT + 'metadata.json', ROOT + 'metadata.json']);

  const terrainUrl = new URL(terrain.replace('{z}/{x}/{y}.png', TERRAIN));
  const tile = await request(app).get(terrainUrl.pathname + terrainUrl.search)
    .set('Authorization', 'Bearer manager-session').set('Cookie', 'manager=session')
    .set('If-None-Match', '*').expect(200).expect('Content-Type', 'image/png').expect('ETag', ETAG);
  expect(tile.body).toEqual(PNG);
  expect(tile.headers['set-cookie']).toBeUndefined();
  const terrainRequest = upstreamRequests.at(-1)!;
  expect(terrainRequest.url).toBe(ROOT + 'tile?path=' + TERRAIN);
  expect(terrainRequest.headers.authorization).toBeUndefined();
  expect(terrainRequest.headers.cookie).toBeUndefined();
  expect(terrainRequest.headers['if-none-match']).toBeUndefined();

  const satelliteUrl = new URL(satellite.replace('satellite/{z}/{x}/{y}.png', SATELLITE));
  const satellitePath = satelliteUrl.pathname + satelliteUrl.search + '&rw-map-refresh=2';
  await request(app).get(satellitePath).expect(200).expect('Access-Control-Allow-Origin', '*');
  expect(upstreamRequests.at(-1)?.url).toBe(ROOT + 'tile?path=' + SATELLITE);
  await request(app).get(satellitePath).set('If-None-Match', ETAG)
    .expect(304).expect('ETag', ETAG).expect('Cache-Control', 'public, no-cache');
  await request(app).get(TILE_PATH + '?path=8/0/0.png').expect(404).expect('Cache-Control', 'no-store');
});

test('uses the storage tile route when the public data API is disabled', async () => {
  process.env.ENABLE_DATA = 'false';
  const path = '/api/storage/server/catalog-id/map';
  const map = await request(app).get(path).expect(200);
  expect(map.body.metadata.tileUrl).toBe(PUBLIC_ORIGIN + path + '/tile?path={z}/{x}/{y}.png');
  await request(app).get(path + '/tile?path=' + TERRAIN).expect(200);
});

test.each([
  ['MAP_NATIVE_ENDPOINTS', undefined],
  ['MAP_NATIVE_ENDPOINTS', '{broken'],
  ['MAP_NATIVE_PUBLIC_ORIGIN', 'http://manager.example'],
  ['MAP_NATIVE_PUBLIC_ORIGIN', 'https://manager.example/wrong-path'],
])('fails closed with %s=%s', async (key, value) => {
  if (value === undefined) delete process.env[key];
  else process.env[key] = value;
  await request(app).get(MAP_PATH).expect(200, { available: false });
  await request(app).get(TILE_PATH + '?path=' + TERRAIN).expect(404);
  expect(upstreamRequests).toHaveLength(0);
});

test('rejects native endpoint changes, private and blocked records, and unknown servers', async () => {
  for (const changes of [
    { mapUrl: mapUrl + '?extra=1' },
    { mapUrl: mapUrl.replace('127.0.0.1', 'localhost') },
    { mapUrl: mapUrl.replace(ROOT, '/extra' + ROOT) },
    { public: false },
    { blocked: true },
  ]) {
    nonStorageDb.data.servers = [{ ...stored, ...changes }];
    await request(app).get(MAP_PATH).expect(200, { available: false });
    await request(app).get(TILE_PATH + '?path=' + TERRAIN).expect(404);
  }
  await request(app).get('/api/data/server/unknown/map/tile?path=' + TERRAIN).expect(404);
  expect(upstreamRequests).toHaveLength(0);
});

test('rejects invalid tile keys and methods before accessing the upstream', async () => {
  for (const query of [
    '', '?path=metadata.json', '?path=8/../0.png', '?path=9/0/0.png',
    '?path=8/12345678901/0.png', '?path=8/0/0.png%0A', '?path=%2F8%2F0%2F0.png',
    '?path=' + TERRAIN + '&path=' + SATELLITE, '?path=https://example.test/8/0/0.png',
  ]) {
    await request(app).get(TILE_PATH + query).expect(400);
  }
  await request(app).head(TILE_PATH + '?path=' + TERRAIN).expect(405);
  expect(upstreamRequests).toHaveLength(0);
});

test('rejects altered Atlas templates and accepts terrain-only metadata', async () => {
  for (const overrides of [
    { tileUrl: '/oz-map/{z}/{x}/{y}.png' },
    { tileUrl: ROOT + 'tile?path={z}/{x}/{y}.png&extra=1' },
    { satelliteTileUrl: ROOT + 'tile?path={z}/{x}/{y}.png' },
  ]) {
    serveUpstream = (_req, res) => res.writeHead(200, { 'Content-Type': 'application/json' })
      .end(JSON.stringify({ ...atlas, ...overrides }));
    await request(app).get(MAP_PATH + '?allowSat=1').expect(200, { available: false });
  }
  serveUpstream = (_req, res) => res.writeHead(200, { 'Content-Type': 'application/json' })
    .end(JSON.stringify({ ...atlas, satelliteTileUrl: undefined }));
  const map = await request(app).get(MAP_PATH + '?allowSat=1').expect(200);
  expect(map.body.available).toBe(true);
  expect(map.body.metadata).not.toHaveProperty('satelliteTileUrl');
});

test('rejects upstream redirects, invalid PNGs and oversized bodies and recovers on the next request', async () => {
  const normalUpstream = serveUpstream;
  serveUpstream = (_req, res) => res.writeHead(302, { Location: '/unexpected' }).end();
  await request(app).get(MAP_PATH).expect(200, { available: false });
  await request(app).get(TILE_PATH + '?path=' + TERRAIN).expect(503);
  expect(upstreamRequests.map(req => req.url)).toEqual([ROOT + 'metadata.json', ROOT + 'tile?path=' + TERRAIN]);
  serveUpstream = (_req, res) => res.writeHead(200, { 'Content-Type': 'image/png' }).end('invalid image');
  await request(app).get(TILE_PATH + '?path=' + TERRAIN).expect(503);
  serveUpstream = (_req, res) => {
    res.writeHead(200, { 'Content-Type': 'image/png' });
    res.write(PNG);
    res.end(Buffer.alloc(512 * 1024));
  };
  await request(app).get(TILE_PATH + '?path=' + TERRAIN).expect(503);
  serveUpstream = normalUpstream;
  await request(app).get(TILE_PATH + '?path=' + TERRAIN).expect(200);
});

test('limits concurrent native requests and releases capacity when they finish', async () => {
  const normalUpstream = serveUpstream;
  const held: ServerResponse[] = [];
  let arrived!: () => void;
  const ready = new Promise<void>(resolve => { arrived = resolve; });
  serveUpstream = (_req, res) => {
    held.push(res);
    if (held.length === 4) arrived();
  };
  const tilePath = TILE_PATH + '?path=' + TERRAIN;
  const pending = Array.from({ length: 4 }, () => request(app).get(tilePath).expect(200).then(() => undefined));
  try {
    await ready;
    await request(app).get(tilePath).expect(503);
    await request(app).get(MAP_PATH).expect(200, { available: false });
    expect(upstreamRequests).toHaveLength(4);
  } finally {
    for (const res of held) res.writeHead(200, { 'Content-Type': 'image/png' }).end(PNG);
    serveUpstream = normalUpstream;
    await Promise.all(pending);
  }
  await request(app).get(tilePath).expect(200);
});
