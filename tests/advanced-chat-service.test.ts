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
const otherSteamId = '76561198000000001';
const otherToken = token.replace(/signature$/, 'another');
const otherPlayer = { playerId: 8, characterName: 'Ben', group: '', language: 'en' };
const defaultRequest = async (_id: string, _feature: string, data: Record<string, unknown>): Promise<unknown> => {
  if (data.action === 'presence') return { players: [player, null] };
  const sender = data.steamId === steamId ? player : data.steamId === otherSteamId ? otherPlayer : undefined;
  if (data.action === 'access' && sender) return { status: 'authorized', player: sender, canSend: true };
  if (data.action === 'send' && sender) return {
    status: 'delivered', message: { ...makeMessage(String(data.content), 'web', data.id as ReturnType<typeof randomUUID>), ...sender },
  };
  return { status: 'membership' };
};
const request = jest.fn(defaultRequest);
const defaultAuth = async (value: string): Promise<{ steamId: string; steamVerifiedAt: number } | null> => {
  if (value === `Bearer ${token}`) return { steamId, steamVerifiedAt: 1 };
  if (value === `Bearer ${otherToken}`) return { steamId: otherSteamId, steamVerifiedAt: 1 };
  return null;
};
const authenticate = jest.fn(defaultAuth);
class GameConnectorRequestError extends Error {
  constructor(readonly code: string) { super(code); }
}
jest.unstable_mockModule('../src/service/auth-token-service.js', () => ({
  getUserFromBearerToken: authenticate,
}));
jest.unstable_mockModule('../src/service/game-connector-websocket-service.js', () => ({
  hasActiveGameConnectorFeature: (id: string) => online.has(id),
  registerGameConnectorEventHandler: (handler: typeof connectorEvent) => { connectorEvent = handler; return () => {}; },
  registerGameConnectorFeatureHandler: (handler: typeof featureChanged) => { featureChanged = handler; return () => {}; },
  requestGameConnector: request,
  GameConnectorRequestError,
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
  request.mockReset().mockImplementation(defaultRequest);
  authenticate.mockReset().mockImplementation(defaultAuth);
  jest.restoreAllMocks();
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

async function browserFixture() {
  const server = createServer();
  const chat = attachAdvancedChatService(server);
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  closeServer = async () => { chat.close(); await new Promise<void>((resolve) => server.close(() => resolve())); };
  const address = server.address() as AddressInfo;

  async function connect(serverId?: string, bearer?: string) {
    const ws = new WebSocket(`ws://127.0.0.1:${address.port}/api/storage/advanced-chat`);
    sockets.add(ws);
    const frames: Record<string, unknown>[] = [];
    ws.on('message', (raw) => frames.push(JSON.parse(raw.toString())));
    await once(ws, 'open');
    if (serverId !== undefined) ws.send(JSON.stringify({ type: 'chat.subscribe', schemaVersion: 1, serverId, token: bearer }));
    return { ws, frames };
  }

  return { chat, connect };
}
async function until(frames: Record<string, unknown>[], predicate: (frame: Record<string, unknown>) => boolean) {
  for (let tick = 0; tick < 100; tick++) {
    const match = frames.find(predicate);
    if (match) return match;
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
  throw new Error('Expected chat frame was not received');
}


test('authorizes server-scoped subscriptions, deduplicates presence and confirms delivery through game', async () => {
  const { connect } = await browserFixture();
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


test.each([
  null, { playerId: 0 }, { ...player, group: null }, { ...player, characterName: '' },
  { ...player, language: '<html>' }, { ...makeMessage('message'), id: 'bad' },
  { ...makeMessage('message'), timestamp: 'invalid' }, { ...makeMessage('message'), origin: 'web' },
  { ...makeMessage('message'), content: '   ' },
])('rejects malformed or mislabeled game data', (value) => {
  expect(parseAdvancedChatMessage(value, 'game')).toBeUndefined();
});

test('rejects malformed browser frames and gates offline history on a previously verified grant', async () => {
  const { chat, connect } = await browserFixture();
  const invalid = await connect();
  const invalidClosed = once(invalid.ws, 'close');
  invalid.ws.send('not JSON');
  await expect(invalidClosed).resolves.toEqual([1008, expect.any(Buffer)]);

  const invalidSubscription = await connect();
  const invalidSubscriptionClosed = once(invalidSubscription.ws, 'close');
  invalidSubscription.ws.send(JSON.stringify({ type: 'chat.subscribe', schemaVersion: 1, serverId: '', token }));
  await expect(invalidSubscriptionClosed).resolves.toEqual([1008, expect.any(Buffer)]);

  const unavailable = await connect('missing', token);
  expect(await until(unavailable.frames, (frame) => frame.type === 'chat.state')).toMatchObject({ status: 'unavailable' });
  expect(chat.available('missing')).toBe(false);

  online.add('a'); featureChanged('a', 'features');
  const authorized = await connect('a', token);
  await until(authorized.frames, (frame) => frame.status === 'authorized');
  const duplicateSubscriptionClosed = once(authorized.ws, 'close');
  authorized.ws.send(JSON.stringify({ type: 'chat.subscribe', schemaVersion: 1, serverId: 'b', token }));
  await expect(duplicateSubscriptionClosed).resolves.toEqual([1008, expect.any(Buffer)]);
  online.delete('a'); featureChanged('a', 'disconnected');
  expect(chat.available('a')).toBe(true);
  const unknown = await connect('a', otherToken);
  expect(await until(unknown.frames, (frame) => frame.type === 'chat.state')).toMatchObject({ status: 'offline' });
  expect(unknown.frames.every((frame) => !('history' in frame))).toBe(true);
  const known = await connect('a', token);
  expect(await until(known.frames, (frame) => frame.type === 'chat.state')).toMatchObject({
    status: 'authorized', connected: false, canSend: false,
  });
  featureChanged('a', 'removed');
  expect(await until(known.frames, (frame) => frame.status === 'unavailable')).toBeDefined();
  expect(chat.available('a')).toBe(false);
});

test('invalidates cached names and stops fanout after game-side consent revocation', async () => {
  const { connect } = await browserFixture();
  online.add('a'); featureChanged('a', 'features');
  const owner = await connect('a', token);
  const reader = await connect('a', otherToken);
  await until(owner.frames, (frame) => frame.status === 'authorized');
  await until(reader.frames, (frame) => frame.status === 'authorized');
  const original = makeMessage('before name change');
  connectorEvent('a', 'advancedChat', { kind: 'message', message: original });
  connectorEvent('a', 'advancedChat', { kind: 'message', message: original });
  await until(reader.frames, (frame) => frame.type === 'chat.message');
  expect(reader.frames.filter((frame) => frame.type === 'chat.message')).toHaveLength(1);
  request.mockImplementation(async (id, feature, data) => {
    if (data.action === 'access' && data.steamId === steamId) return { status: 'chat_consent' };
    if (data.action === 'presence') return { players: [otherPlayer] };
    return defaultRequest(id, feature, data);
  });
  connectorEvent('a', 'advancedChat', { kind: 'message', message: { ...makeMessage('renamed'), characterName: 'Ada II' } });
  expect(await until(reader.frames, (frame) => frame.type === 'chat.remove')).toMatchObject({ playerId: player.playerId });
  expect(await until(owner.frames, (frame) => frame.status === 'chat_consent')).not.toHaveProperty('history');
  const lateReader = await connect('a', otherToken);
  expect(await until(lateReader.frames, (frame) => frame.status === 'authorized')).toMatchObject({
    history: [{ characterName: 'Ada II', content: 'renamed' }],
  });
  connectorEvent('a', 'advancedChat', { kind: 'invalidate', playerId: player.playerId });
  expect((await until(lateReader.frames, (frame) => frame.type === 'chat.remove')).playerId).toBe(player.playerId);
});

test('rejects expired authentication, invalid submissions and failed or unconfirmed game delivery', async () => {
  const { connect } = await browserFixture();
  online.add('a'); featureChanged('a', 'features');
  const owner = await connect('a', token);
  await until(owner.frames, (frame) => frame.status === 'authorized');
  let now = Date.now();
  jest.spyOn(Date, 'now').mockImplementation(() => now);
  async function send(content: string, advance = 1100) {
    now += advance;
    const requestId = randomUUID();
    owner.ws.send(JSON.stringify({ type: 'chat.send', schemaVersion: 1, requestId, content }));
    return until(owner.frames, (frame) => frame.requestId === requestId);
  }
  expect(await send('x'.repeat(401))).toMatchObject({ status: 'invalid' });
  expect(await send('too soon', 0)).toMatchObject({ status: 'rate_limited' });

  authenticate.mockResolvedValueOnce(null);
  expect(await send('expired')).toMatchObject({ status: 'unavailable' });

  request.mockResolvedValueOnce({ status: 'restricted' });
  expect(await send('restricted')).toMatchObject({ status: 'restricted' });
  expect(await send('shared rate window', 600)).toMatchObject({ status: 'rate_limited' });

  request.mockResolvedValueOnce({ status: 'delivered', message: makeMessage('wrong id', 'web') });
  expect(await send('wrong id')).toMatchObject({ status: 'unconfirmed' });

  request.mockRejectedValueOnce(new GameConnectorRequestError('unavailable'));
  expect(await send('disconnected')).toMatchObject({ status: 'unavailable' });
  request.mockRejectedValueOnce(new GameConnectorRequestError('outcome_uncertain'));
  expect(await send('timed out')).toMatchObject({ status: 'unconfirmed' });
  expect(owner.frames.some((frame) => frame.type === 'chat.message')).toBe(false);
});

test('refreshes presence, expires offline grants and removes stale subscription access on its timer', async () => {
  const timers = jest.spyOn(globalThis, 'setInterval');
  const { chat, connect } = await browserFixture();
  const refresh = timers.mock.calls.find((args) => args[1] === 3000)?.[0];
  if (!refresh) throw new Error('Refresh timer missing');

  online.add('a'); featureChanged('a', 'features');
  const participant = await connect('a', token);
  await until(participant.frames, (frame) => frame.status === 'authorized');
  await until(participant.frames, (frame) => frame.type === 'chat.presence');
  request.mockImplementation(async (id, feature, input) => {
    if (input.action === 'presence') throw new Error('Presence unavailable');
    return defaultRequest(id, feature, input);
  });
  refresh();
  expect(await until(participant.frames, (frame) => frame.type === 'chat.presence' &&
      Array.isArray(frame.players) && frame.players[0]?.game === false))
    .toMatchObject({ players: [{ playerId: player.playerId, game: false, web: true }] });

  online.delete('a');
  featureChanged('a', 'disconnected');
  expect(await until(participant.frames, (frame) => frame.status === 'authorized' && frame.connected === false))
    .toMatchObject({ canSend: false });
  const now = Date.now();
  jest.spyOn(Date, 'now').mockReturnValue(now + 61_000);
  refresh();
  expect(await until(participant.frames, (frame) => frame.status === 'unavailable')).not.toHaveProperty('history');
  expect(chat.available('a')).toBe(false);
});

test('projects only bounded plain origin indicators, including an explicit opt-out', () => {
  for (const originIndicator of ['', '🕹️']) {
    expect(parseAdvancedChatMessage({ ...makeMessage('hello'), originIndicator }, 'game')?.originIndicator).toBe(originIndicator);
  }
  expect(parseAdvancedChatMessage({ ...makeMessage('hello'), originIndicator: '<img>' }, 'game')).not.toHaveProperty('originIndicator');
});
