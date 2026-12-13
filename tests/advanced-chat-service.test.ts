import { afterEach, expect, jest, test } from '@jest/globals';
import { createServer } from 'node:http';
import { once } from 'node:events';
import { randomUUID } from 'node:crypto';
import { WebSocket } from 'ws';
import type { AddressInfo } from 'node:net';
import type { GameConnectorFeatureChange } from '../src/service/game-connector-websocket-service.js';

const online = new Set<string>();
let featureChanged: (id: string, change: GameConnectorFeatureChange) => void;
let connectorEvent: (id: string, name: string, data: unknown) => void;
const player = { playerId: 7, characterName: 'Ada', group: 'Builders', language: 'de' };
const steamId = '76561198000000000';
const token = `header.${Buffer.from(JSON.stringify({ exp: Math.floor(Date.now() / 1000) + 3600 })).toString('base64url')}.signature`;
const makeMessage = (content: string, origin: 'game' | 'web' = 'game', id = randomUUID()) => ({
  ...player, id, timestamp: '2026-12-10T00:00:00Z', content, origin, steamId, accountName: 'private',
});
const request = jest.fn(async (_id: string, _feature: string, data: Record<string, unknown>) => {
  if (data.action === 'presence') return { players: [player] };
  if (data.action === 'access' && data.steamId === steamId) return { status: 'authorized', player, canSend: true };
  if (data.action === 'send' && data.steamId === steamId) return {
    status: 'delivered', message: makeMessage(String(data.content), 'web', data.id as ReturnType<typeof randomUUID>),
  };
  return { status: 'membership' };
});
jest.unstable_mockModule('../src/service/auth-token-service.js', () => ({
  getUserFromBearerToken: async (value: string) => value === `Bearer ${token}` ? { steamId, steamVerifiedAt: 1 } : null,
}));
jest.unstable_mockModule('../src/service/game-connector-websocket-service.js', () => ({
  hasActiveGameConnectorFeature: (id: string) => online.has(id),
  registerGameConnectorEventHandler: (handler: typeof connectorEvent) => { connectorEvent = handler; return () => {}; },
  registerGameConnectorFeatureHandler: (handler: typeof featureChanged) => { featureChanged = handler; return () => {}; },
  requestGameConnector: request,
  GameConnectorRequestError: Error,
}));
const { attachAdvancedChatService, appendAdvancedChatMessage, parseAdvancedChatMessage } =
  await import('../src/service/advanced-chat-service.js');

const sockets = new Set<WebSocket>();
let closeServer: (() => Promise<void>) | undefined;

afterEach(async () => {
  for (const ws of sockets) ws.terminate();
  sockets.clear();
  await closeServer?.();
  closeServer = undefined;
  online.clear();
  request.mockClear();
});

test('keeps the last 50 unique messages and projects only chat identity', () => {
  const history: NonNullable<ReturnType<typeof parseAdvancedChatMessage>>[] = [];
  for (let index = 0; index < 55; index++) {
    appendAdvancedChatMessage(history, parseAdvancedChatMessage(makeMessage(String(index)), 'game')!);
  }
  expect(history).toHaveLength(50);
  expect(history[0]).toMatchObject({ content: '5' });
  expect(history[0]).not.toHaveProperty('steamId');
  expect(history[0]).not.toHaveProperty('accountName');
  expect(appendAdvancedChatMessage(history, history[0])).toBe(false);
  expect(parseAdvancedChatMessage(makeMessage('bad\u0000'), 'game')).toBeUndefined();
  expect(parseAdvancedChatMessage(makeMessage('x'.repeat(401)), 'game')).toBeUndefined();
});

test('authorizes server-scoped subscriptions, deduplicates presence and confirms delivery through game', async () => {
  const server = createServer();
  const chat = attachAdvancedChatService(server);
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  closeServer = async () => { chat.close(); await new Promise<void>((resolve) => server.close(() => resolve())); };
  const address = server.address() as AddressInfo;

  async function connect(serverId: string, bearer: string) {
    const ws = new WebSocket(`ws://127.0.0.1:${address.port}/api/storage/advanced-chat`);
    sockets.add(ws);
    const frames: Record<string, unknown>[] = [];
    ws.on('message', (raw) => frames.push(JSON.parse(raw.toString())));
    await once(ws, 'open');
    ws.send(JSON.stringify({ type: 'chat.subscribe', schemaVersion: 1, serverId, token: bearer }));
    return { ws, frames };
  }

  async function until(frames: Record<string, unknown>[], predicate: (frame: Record<string, unknown>) => boolean) {
    for (let tick = 0; tick < 100; tick++) {
      const match = frames.find(predicate);
      if (match) return match;
      await new Promise((resolve) => setTimeout(resolve, 10));
    }
    throw new Error('Expected chat frame was not received');
  }

  online.add('a'); featureChanged('a', 'features');
  online.add('b'); featureChanged('b', 'features');
  connectorEvent('a', 'advancedChat', { kind: 'message', message: makeMessage('private history') });
  const guest = await connect('a', '');
  expect(await until(guest.frames, (frame) => frame.type === 'chat.state')).toMatchObject({ status: 'login' });
  guest.ws.send(JSON.stringify({ type: 'chat.send', schemaVersion: 1, requestId: randomUUID(), content: 'denied' }));
  expect(await until(guest.frames, (frame) => frame.type === 'chat.result')).toMatchObject({ status: 'unavailable' });

  const alice = await connect('a', token);
  const tab = await connect('a', token);
  const other = await connect('b', token);
  expect(await until(alice.frames, (frame) => frame.type === 'chat.state')).toMatchObject({
    status: 'authorized', history: [{ content: 'private history' }],
  });
  expect(await until(other.frames, (frame) => frame.type === 'chat.state')).toMatchObject({ history: [] });
  expect(await until(tab.frames, (frame) => frame.type === 'chat.presence')).toMatchObject({
    players: [{ ...player, game: true, web: true }],
  });
  alice.ws.send(JSON.stringify({ type: 'chat.send', schemaVersion: 1, requestId: randomUUID(), content: 'web 👋',
    steamId: '76561199999999999', playerId: 99, characterName: 'imposter' }));
  expect(await until(alice.frames, (frame) => frame.type === 'chat.result')).toMatchObject({ status: 'delivered' });
  expect(await until(tab.frames, (frame) => frame.type === 'chat.message')).toMatchObject({
    message: { ...player, origin: 'web', content: 'web 👋' },
  });
  expect(other.frames.some((frame) => frame.type === 'chat.message')).toBe(false);
  expect(guest.frames.some((frame) => frame.type === 'chat.message' || frame.type === 'chat.presence')).toBe(false);
  expect(request.mock.calls.find((parameters) => parameters[2].action === 'send')?.[2]).toMatchObject({ steamId });

  online.delete('a'); featureChanged('a', 'disconnected');
  expect(await until(alice.frames, (frame) => frame.type === 'chat.state' && frame.connected === false))
    .toMatchObject({ status: 'authorized', canSend: false });
  online.add('a'); featureChanged('a', 'connected'); featureChanged('a', 'features');
  expect(await until(alice.frames, (frame) => frame.type === 'chat.state' && Array.isArray(frame.history) && !frame.history.length))
    .toMatchObject({ status: 'authorized', history: [] });
  connectorEvent('a', 'advancedChat', { kind: 'invalidate', playerId: player.playerId });
  expect(await until(alice.frames, (frame) => frame.type === 'chat.state' && frame.status === 'refreshing')).toBeDefined();
});

test('projects only bounded plain origin indicators, including an explicit opt-out', () => {
  for (const originIndicator of ['', '🕹️']) {
    expect(parseAdvancedChatMessage({ ...makeMessage('hello'), originIndicator }, 'game')?.originIndicator).toBe(originIndicator);
  }
  expect(parseAdvancedChatMessage({ ...makeMessage('hello'), originIndicator: '<img>' }, 'game')).not.toHaveProperty('originIndicator');
});
