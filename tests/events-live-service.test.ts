import { EventEmitter } from 'node:events';
import { jest } from '@jest/globals';
import { WebSocket, type WebSocketServer } from 'ws';
const features = new Set(['a', 'b']);
const permissions = new Map([['alice', 'a'], ['bob', 'b'], ['other', 'a']]);
let onEvent: (serverId: string, event: string, data: unknown) => void;
let onFeature: (serverId: string) => void;
let authDelay: Promise<void> | undefined;
jest.unstable_mockModule('../src/service/game-connector-websocket-service.js', () => ({
  hasActiveGameConnectorFeature: (id: string) => features.has(id),
  registerGameConnectorEventHandler: (handler: typeof onEvent) => { onEvent = handler; return () => {}; },
  registerGameConnectorFeatureHandler: (handler: typeof onFeature) => { onFeature = handler; return () => {}; },
}));
jest.unstable_mockModule('../src/db/manager-store.js', () => ({ findServerById: async (id: string) => ({ id }), listServers: async () => [{ id: 'a' }, { id: 'b' }] }));
jest.unstable_mockModule('../src/service/auth-token-service.js', () => ({
  getUserFromBearerToken: async (token: string) => {
    if (authDelay) await authDelay;
    const name = token.replace('Bearer ', '');
    return permissions.has(name) ? { steamVerifiedAt: new Date(), steamId: name } : null;
  },
}));
jest.unstable_mockModule('../src/service/player-projection-service.js', () => ({
  adminOf: (server: { id: string }, steamId: string) => permissions.get(steamId) === server.id,
}));
const { attachEventsLiveSubscriptions, parseLiveEvent } = await import('../src/service/events-live-service.js');
const event = { playerId: 1, playerName: 'Name', message: 'event', timestamp: '2026-11-27T12:00:00Z', code: 'TEST', plugin: 'plugin', channel: '' };
class FakeSocket extends EventEmitter {
  readyState = WebSocket.OPEN;
  bufferedAmount = 0;
  sent: Record<string, unknown>[] = [];
  send(message: string) { this.sent.push(JSON.parse(message)); }
}
const flush = () => new Promise((resolve) => setImmediate(resolve));

test('validates and minimizes event fields', () => {
  expect(parseLiveEvent({ ...event, extraIdentity: 'secret' })).toEqual({ ...event, channel: 'default' });
  expect(parseLiveEvent({ ...event, playerId: '1' })).toBeUndefined();
  expect(parseLiveEvent({ ...event, timestamp: 'invalid' })).toBeUndefined();
});
test('isolates servers and cancels subscriptions when access or capability changes', async () => {
  const server = new EventEmitter() as WebSocketServer;
  const service = attachEventsLiveSubscriptions(server);
  const a = new FakeSocket();
  const a2 = new FakeSocket();
  const b = new FakeSocket();
  const denied = new FakeSocket();
  const socket = (value: FakeSocket) => value as unknown as WebSocket;
  const subscribe = (value: FakeSocket, serverId: string, token: string) =>
    service.handle(socket(value), { type: 'events.subscribe', schemaVersion: 1, serverId, token });
  subscribe(a, 'a', 'alice'); subscribe(a2, 'a', 'other'); subscribe(b, 'b', 'bob'); subscribe(denied, 'b', 'alice');
  await flush();
  expect(denied.sent[0].type).toBe('events.denied');
  onEvent('a', 'ozEvent', event);
  await flush();
  expect(a.sent[1].type).toBe('events.event');
  expect(a2.sent[1].type).toBe('events.event');
  expect(b.sent).toHaveLength(1);
  permissions.delete('alice');
  onEvent('a', 'ozEvent', event);
  await flush();
  expect(a.sent[2].type).toBe('events.denied');
  features.delete('b'); onFeature('b');
  expect(b.sent[1].type).toBe('events.disabled');
  service.handle(socket(a2), { type: 'events.unsubscribe' });
  onEvent('a', 'ozEvent', event);
  await flush();
  expect(a2.sent).toHaveLength(3);
  service.close();
});


test('discards in-flight deliveries across a connector replacement', async () => {
  permissions.set('alice', 'a'); features.add('a');
  const service = attachEventsLiveSubscriptions(new EventEmitter() as WebSocketServer);
  const a = new FakeSocket();
  const socket = a as unknown as WebSocket;
  service.handle(socket, { type: 'events.watch', schemaVersion: 1 }, 'alice');
  await flush();
  expect(a.sent[0]).toMatchObject({ type: 'events.capabilities' });
  let resume!: () => void;
  authDelay = new Promise<void>((resolve) => { resume = resolve; });
  onEvent('a', 'ozEvent', event);
  features.delete('a'); onFeature('a');
  expect(a.sent).toContainEqual({ type: 'events.capability', schemaVersion: 1, serverId: 'a', available: false });
  features.add('a'); onFeature('a');
  resume(); authDelay = undefined;
  await flush(); await flush();
  expect(a.sent.some((item) => item.type === 'events.event')).toBe(false);
  service.close();
});

test('does not allow a guest status socket to start a watcher', async () => {
  const service = attachEventsLiveSubscriptions(new EventEmitter() as WebSocketServer);
  const socket = new FakeSocket();
  service.handle(socket as unknown as WebSocket, { type: 'events.watch', schemaVersion: 1, token: 'alice' });
  await flush();
  expect(socket.sent).toEqual([{ type: 'events.denied', schemaVersion: 1 }]);
  service.close();
});

test('watchers see only their own server and stop on authorization loss', async () => {
  permissions.set('alice', 'a'); permissions.set('bob', 'b'); features.add('a'); features.add('b');
  const service = attachEventsLiveSubscriptions(new EventEmitter() as WebSocketServer);
  const alice = new FakeSocket();
  const bob = new FakeSocket();
  service.handle(alice as unknown as WebSocket, { type: 'events.watch', schemaVersion: 1 }, 'alice');
  service.handle(bob as unknown as WebSocket, { type: 'events.watch', schemaVersion: 1 }, 'bob');
  await flush();
  expect(alice.sent[0]).toEqual({ type: 'events.capabilities', schemaVersion: 1, servers: [{ serverId: 'a', available: true }] });
  expect(bob.sent[0]).toEqual({ type: 'events.capabilities', schemaVersion: 1, servers: [{ serverId: 'b', available: true }] });
  onEvent('a', 'ozEvent', event);
  await flush();
  expect(alice.sent[1].type).toBe('events.event');
  expect(bob.sent).toHaveLength(1);
  permissions.delete('alice');
  onEvent('a', 'ozEvent', event);
  await flush(); await flush();
  expect(alice.sent[2]).toEqual({ type: 'events.capability', schemaVersion: 1, serverId: 'a', available: false, revoked: true });
  service.close();
});
