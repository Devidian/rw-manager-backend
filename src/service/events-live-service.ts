import { WebSocket, WebSocketServer } from 'ws';
import { findServerById, listServers } from '../db/manager-store.js';
import { getUserFromBearerToken } from './auth-token-service.js';
import { adminOf } from './player-projection-service.js';
import { hasActiveGameConnectorFeature, registerGameConnectorEventHandler, registerGameConnectorFeatureHandler } from './game-connector-websocket-service.js';

interface Subscriber { serverId: string; token: string }
interface Watcher {
  token: string;
  capabilities: Map<string, boolean>;
  refreshing: boolean;
  dirty: boolean;
  inFlight: number;
  initialized: boolean;
}

export async function mayViewEvents(serverId: string, token: string): Promise<boolean> {
  const user = await getUserFromBearerToken(`Bearer ${token}`);
  if (!user?.steamVerifiedAt || !user.steamId) return false;
  const server = await findServerById(serverId);
  return !!server && adminOf(server, user.steamId);
}

export function parseLiveEvent(value: unknown) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return undefined;
  const event = value as Record<string, unknown>;
  if (!(event.playerId === null || (Number.isSafeInteger(event.playerId) && Number(event.playerId) > 0)) ||
      !(event.playerName === null || (typeof event.playerName === 'string' && event.playerName.length <= 200)) ||
      typeof event.message !== 'string' || event.message.length > 3000 ||
      typeof event.timestamp !== 'string' || Number.isNaN(Date.parse(event.timestamp)) ||
      typeof event.code !== 'string' || !event.code || event.code.length > 200 ||
      typeof event.plugin !== 'string' || !event.plugin || event.plugin.length > 200 ||
      typeof event.channel !== 'string' || event.channel.length > 200) return undefined;
  return { playerId: event.playerId, playerName: event.playerName, message: event.message,
    timestamp: event.timestamp, code: event.code, plugin: event.plugin, channel: event.channel.trim() || 'default' };
}

export function attachEventsLiveSubscriptions(wss: WebSocketServer) {
  const subscribers = new Map<WebSocket, Subscriber>();
  const watchers = new Map<WebSocket, Watcher>();
  const featureEpochs = new Map<string, number>();
  const featureStates = new Map<string, boolean>();
  const generations = new WeakMap<WebSocket, number>();
  const send = (socket: WebSocket, value: unknown): void => {
    if (socket.readyState !== WebSocket.OPEN) return;
    if (socket.bufferedAmount > 65536) { socket.terminate(); return; }
    socket.send(JSON.stringify(value));
  };
  const refreshWatcher = (socket: WebSocket, watcher: Watcher): void => {
    if (watcher.refreshing) { watcher.dirty = true; return; }
    watcher.refreshing = true;
    void (async () => {
      const user = await getUserFromBearerToken(`Bearer ${watcher.token}`);
      const servers = user?.steamVerifiedAt && user.steamId ? await listServers() : [];
      if (watchers.get(socket) !== watcher || socket.readyState !== WebSocket.OPEN) return;
      const next = new Map<string, boolean>();
      for (const server of servers) {
        if (!adminOf(server, user!.steamId!)) continue;
        const available = hasActiveGameConnectorFeature(server.id, 'ozEvent');
        next.set(server.id, available);
        if (watcher.initialized && watcher.capabilities.get(server.id) !== available) {
          send(socket, { type: 'events.capability', schemaVersion: 1, serverId: server.id, available });
        }
      }
      for (const serverId of watcher.capabilities.keys()) {
        if (!next.has(serverId)) send(socket, { type: 'events.capability', schemaVersion: 1, serverId, available: false, revoked: true });
      }
      if (!watcher.initialized) {
        send(socket, { type: 'events.capabilities', schemaVersion: 1,
          servers: [...next].map(([serverId, available]) => ({ serverId, available })) });
        watcher.initialized = true;
      }
      watcher.capabilities = next;
    })().catch(() => {
      if (watchers.get(socket) !== watcher) return;
      if (!watcher.initialized) {
        send(socket, { type: 'events.capabilities', schemaVersion: 1, servers: [] });
        watcher.initialized = true;
      }
      for (const serverId of watcher.capabilities.keys()) {
        send(socket, { type: 'events.capability', schemaVersion: 1, serverId, available: false, revoked: true });
      }
      watcher.capabilities.clear();
    }).finally(() => {
      watcher.refreshing = false;
      if (watcher.dirty && watchers.get(socket) === watcher) {
        watcher.dirty = false;
        refreshWatcher(socket, watcher);
      }
    });
  };
  const check = async (socket: WebSocket, state: Subscriber): Promise<boolean> => {
    const allowed = hasActiveGameConnectorFeature(state.serverId, 'ozEvent') && await mayViewEvents(state.serverId, state.token);
    if (!allowed && subscribers.get(socket) === state) {
      subscribers.delete(socket);
      if (socket.readyState === WebSocket.OPEN) socket.send(JSON.stringify({ type: 'events.denied', schemaVersion: 1 }));
    }
    return allowed && subscribers.get(socket) === state && socket.readyState === WebSocket.OPEN;
  };
  const stopEvents = registerGameConnectorEventHandler((serverId, name, data) => {
    if (name !== 'ozEvent') return;
    if (!hasActiveGameConnectorFeature(serverId, 'ozEvent')) return;
    const epoch = featureEpochs.get(serverId) ?? 0;
    const event = parseLiveEvent(data);
    if (!event) return;
    for (const [socket, watcher] of watchers) {
      if (!watcher.capabilities.get(serverId) || watcher.inFlight >= 16) continue;
      watcher.inFlight++;
      void mayViewEvents(serverId, watcher.token).then((allowed) => {
        if (watchers.get(socket) !== watcher) return;
        if (!allowed) { refreshWatcher(socket, watcher); return; }
        if (watcher.capabilities.get(serverId) && (featureEpochs.get(serverId) ?? 0) === epoch && hasActiveGameConnectorFeature(serverId, 'ozEvent')) {
          send(socket, { type: 'events.event', schemaVersion: 1, serverId, event });
        }
      }).catch(() => refreshWatcher(socket, watcher)).finally(() => { watcher.inFlight--; });
    }
    for (const [socket, state] of subscribers) {
      if (state.serverId !== serverId) continue;
      void check(socket, state).then((allowed) => {
        if (!allowed || (featureEpochs.get(serverId) ?? 0) !== epoch) return;
        if (socket.bufferedAmount > 65536) { socket.terminate(); return; }
        socket.send(JSON.stringify({ type: 'events.event', schemaVersion: 1, serverId, event }));
      }).catch(() => { if (subscribers.get(socket) === state) { subscribers.delete(socket); if (socket.readyState === WebSocket.OPEN) socket.send(JSON.stringify({ type: 'events.denied', schemaVersion: 1 })); } });
    }
  });
  const stopFeatures = registerGameConnectorFeatureHandler((serverId) => {
    const enabled = hasActiveGameConnectorFeature(serverId, 'ozEvent');
    if (featureStates.get(serverId) !== enabled) {
      featureStates.set(serverId, enabled);
      featureEpochs.set(serverId, (featureEpochs.get(serverId) ?? 0) + 1);
    }
    for (const [socket, watcher] of watchers) {
      if (!enabled && watcher.capabilities.get(serverId)) {
        watcher.capabilities.set(serverId, false);
        send(socket, { type: 'events.capability', schemaVersion: 1, serverId, available: false });
      }
      refreshWatcher(socket, watcher);
    }
    if (enabled) return;
    for (const [socket, state] of subscribers) if (state.serverId === serverId) {
      subscribers.delete(socket); if (socket.readyState === WebSocket.OPEN) socket.send(JSON.stringify({ type: 'events.disabled', schemaVersion: 1, serverId }));
    }
  });
  const timer = setInterval(() => {
    for (const [socket, watcher] of watchers) refreshWatcher(socket, watcher);
    for (const [socket, state] of subscribers) void check(socket, state).catch(() => {
      if (subscribers.get(socket) === state) { subscribers.delete(socket); if (socket.readyState === WebSocket.OPEN) socket.send(JSON.stringify({ type: 'events.denied', schemaVersion: 1 })); }
    });
  }, 5000);
  const handle = (socket: WebSocket, item: Record<string, unknown>, statusToken?: string): void => {
    const generation = (generations.get(socket) ?? 0) + 1;
    generations.set(socket, generation);
    subscribers.delete(socket);
    watchers.delete(socket);
    if (item.type === 'events.unsubscribe') return;
    if (item.type === 'events.watch') {
      if (item.schemaVersion !== 1 || !statusToken || (item.token !== undefined && item.token !== statusToken)) {
        send(socket, { type: 'events.denied', schemaVersion: 1 });
        return;
      }
      const watcher: Watcher = { token: statusToken, capabilities: new Map(), refreshing: false, dirty: false, inFlight: 0, initialized: false };
      watchers.set(socket, watcher);
      refreshWatcher(socket, watcher);
      return;
    }
    void (async () => {
      if (item.type !== 'events.subscribe' || item.schemaVersion !== 1 ||
          typeof item.serverId !== 'string' || !item.serverId || item.serverId.length > 200 ||
          typeof item.token !== 'string' || item.token.length > 4096) throw new Error('invalid');
      if (!hasActiveGameConnectorFeature(item.serverId, 'ozEvent') || !await mayViewEvents(item.serverId, item.token)) throw new Error('denied');
      if (generations.get(socket) !== generation || socket.readyState !== WebSocket.OPEN || !hasActiveGameConnectorFeature(item.serverId, 'ozEvent')) return;
      subscribers.set(socket, { serverId: item.serverId, token: item.token });
      socket.send(JSON.stringify({ type: 'events.subscribed', schemaVersion: 1, serverId: item.serverId }));
    })().catch(() => { if (generations.get(socket) === generation && socket.readyState === WebSocket.OPEN) socket.send(JSON.stringify({ type: 'events.denied', schemaVersion: 1 })); });
  };
  wss.on('connection', (socket) => socket.on('close', () => { subscribers.delete(socket); watchers.delete(socket); }));
  return { close: () => {
    clearInterval(timer); stopEvents(); stopFeatures(); subscribers.clear(); watchers.clear();
  }, handle };
}
