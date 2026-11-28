import http from 'node:http';
import { jest } from '@jest/globals';
import { WebSocket } from 'ws';
let handler: (serverId: string, name: string, data: unknown) => void;
let featureChanged: (serverId: string) => void;
let authorized = true;
const enabled = new Set(['server-a']);
jest.unstable_mockModule('../src/service/game-connector-websocket-service.js', () => ({
  hasActiveGameConnectorFeature: (id: string) => enabled.has(id),
  registerGameConnectorEventHandler: (fn: typeof handler) => { handler = fn; return () => {}; },
  registerGameConnectorFeatureHandler: (fn: typeof featureChanged) => { featureChanged = fn; return () => {}; },
}));
jest.unstable_mockModule('../src/db/manager-store.js', () => ({ findServerById: async (id: string) => ({ id }), listServers: async () => [{ id: 'server-a' }, { id: 'server-b' }] }));
jest.unstable_mockModule('../src/service/auth-token-service.js', () => ({
  getUserFromBearerToken: async (token: string) => token === 'Bearer admin' && authorized ? { steamVerifiedAt: new Date(), steamId: 'admin' } : null,
}));
jest.unstable_mockModule('../src/service/player-projection-service.js', () => ({
  adminOf: (server: { id: string }, id: string) => ['server-a', 'server-b'].includes(server.id) && id === 'admin',
  projectPlayerData: async (value: unknown) => value,
}));
jest.unstable_mockModule('../src/service/server-live-status-service.js', () => ({
  getStoredServerLiveStatus: async () => ({ status: 'online', lastChecked: '2026-11-27T12:00:00Z' }),
}));
const { attachServerStatusLiveService } = await import('../src/service/server-status-live-service.js');
function message(socket: WebSocket): Promise<Record<string, unknown>> {
  return new Promise((resolve) => socket.once('message', (value) => resolve(JSON.parse(value.toString()))));
}
test('multiplexes private events on an existing status subscription', async () => {
  const server = http.createServer();
  const service = attachServerStatusLiveService(server);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  try {
    const address = server.address();
    if (!address || typeof address === 'string') throw new Error('missing address');
    const socket = new WebSocket(`ws://127.0.0.1:${address.port}/api/storage/server-live`);
    await new Promise<void>((resolve) => socket.once('open', resolve));
    const incoming: Record<string, unknown>[] = [];
    socket.on('message', (value) => incoming.push(JSON.parse(value.toString())));
    socket.send(JSON.stringify({ type: 'server.status.subscribe', schemaVersion: 1, serverIds: [], token: 'admin' }));
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(incoming.map((item) => item.type)).toContain('server.status.subscribed');
    const subscribed = message(socket);
    socket.send(JSON.stringify({ type: 'events.subscribe', schemaVersion: 1, serverId: 'server-a', token: 'admin' }));
    expect((await subscribed).type).toBe('events.subscribed');
    const delivered = message(socket);
    handler('server-a', 'ozEvent', { playerId: null, playerName: null, message: 'hello', timestamp: '2026-11-27T12:00:00Z', code: 'TEST', plugin: 'p', channel: 'default' });
    expect(await delivered).toMatchObject({ type: 'events.event', serverId: 'server-a', event: { message: 'hello' } });
    socket.send(JSON.stringify({ type: 'events.unsubscribe', schemaVersion: 1 }));
    await new Promise((resolve) => setTimeout(resolve, 20));
    const count = incoming.length;
    handler('server-a', 'ozEvent', { playerId: null, playerName: null, message: 'after', timestamp: '2026-11-27T12:00:00Z', code: 'TEST', plugin: 'p', channel: 'default' });
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(incoming).toHaveLength(count);
    socket.close();
  } finally {
    service.close();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});


test('watch streams session-wide, updates capability, and revokes delivery', async () => {
  authorized = true;
  enabled.add('server-a');
  enabled.delete('server-b');
  const server = http.createServer();
  const service = attachServerStatusLiveService(server);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  try {
    const address = server.address();
    if (!address || typeof address === 'string') throw new Error('missing address');
    const socket = new WebSocket(`ws://127.0.0.1:${address.port}/api/storage/server-live`);
    await new Promise<void>((resolve) => socket.once('open', resolve));
    const received: Record<string, unknown>[] = [];
    socket.on('message', (value) => received.push(JSON.parse(value.toString())));
    socket.send(JSON.stringify({ type: 'server.status.subscribe', schemaVersion: 1, serverIds: [], token: 'admin' }));
    await new Promise((resolve) => setTimeout(resolve, 50));
    socket.send(JSON.stringify({ type: 'events.watch', schemaVersion: 1 }));
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(received).toContainEqual({ type: 'events.capabilities', schemaVersion: 1, servers: [
      { serverId: 'server-a', available: true }, { serverId: 'server-b', available: false },
    ] });
    enabled.add('server-b'); featureChanged('server-b');
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(received).toContainEqual({ type: 'events.capability', schemaVersion: 1, serverId: 'server-b', available: true });
    handler('server-b', 'ozEvent', { playerId: null, playerName: null, message: 'watched', timestamp: '2026-11-27T12:00:00Z', code: 'TEST', plugin: 'p', channel: 'default' });
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(received).toContainEqual(expect.objectContaining({ type: 'events.event', serverId: 'server-b', event: expect.objectContaining({ message: 'watched' }) }));
    authorized = false;
    handler('server-a', 'ozEvent', { playerId: null, playerName: null, message: 'secret', timestamp: '2026-11-27T12:00:00Z', code: 'TEST', plugin: 'p', channel: 'default' });
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(received).toContainEqual({ type: 'events.capability', schemaVersion: 1, serverId: 'server-a', available: false, revoked: true });
    expect(received.some((item) => JSON.stringify(item).includes('secret'))).toBe(false);
    socket.close();
  } finally {
    authorized = true; service.close();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});
