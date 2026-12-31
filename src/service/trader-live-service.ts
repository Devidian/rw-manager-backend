import { WebSocket, type WebSocketServer } from 'ws';
import { mayViewEvents } from './events-live-service.js';
import { subscribeTraderChanges, traderAvailability, type TraderChange } from './trader-availability-service.js';

interface Subscription {
  serverId: string;
  token: string;
  checking: boolean;
  statusPending: boolean;
  changes: Map<string, TraderChange>;
  timer?: ReturnType<typeof setTimeout>;
}

/** Reuse the status socket's verified token and recheck administration before every delivery. */
export function attachTraderSubscriptions(wss: WebSocketServer) {
  const subscriptions = new Map<WebSocket, Map<string, Subscription>>();
  const send = (socket: WebSocket, data: Record<string, unknown>) => {
    if (socket.readyState !== WebSocket.OPEN) return;
    if (socket.bufferedAmount > 65536) return socket.terminate();
    socket.send(JSON.stringify({ schemaVersion: 1, ...data }));
  };
  const remove = (socket: WebSocket, serverId?: string) => {
    const states = subscriptions.get(socket);
    if (!states) return;
    for (const [id, state] of states) {
      if (serverId && serverId !== id) continue;
      clearTimeout(state.timer);
      states.delete(id);
    }
    if (!states.size) subscriptions.delete(socket);
  };
  const check = async (socket: WebSocket, state: Subscription) => {
    if (state.checking || subscriptions.get(socket)?.get(state.serverId) !== state) return;
    state.checking = true;
    let allowed = false;
    try { allowed = await mayViewEvents(state.serverId, state.token); }
    catch { /* Deny access while the authorization provider is unavailable. */ }
    state.checking = false;
    if (subscriptions.get(socket)?.get(state.serverId) !== state) return;
    const { serverId } = state;
    if (!allowed) {
      remove(socket, serverId);
      send(socket, { type: 'traders.denied', serverId });
      return;
    }
    const { status } = traderAvailability(serverId);
    if (state.statusPending) {
      send(socket, { type: 'traders.status', serverId, status });
      state.statusPending = false;
    }
    if (status === 'enabled') {
      for (const change of state.changes.values()) send(socket, { type: 'traders.changed', serverId, ...change });
    }
    state.changes.clear();
  };
  const stop = subscribeTraderChanges((serverId, change) => {
    for (const [socket, states] of subscriptions) {
      const state = states.get(serverId);
      if (!state) continue;
      if (!change) {
        state.changes.clear();
        state.statusPending = true;
        void check(socket, state);
        continue;
      }
      if (state.changes.size >= 32) {
        state.changes.clear();
        state.changes.set('traders', { change: 'traders' });
        state.changes.set('files', { change: 'files' });
      } else {
        state.changes.set(JSON.stringify([change.change, change.traderId]), change);
      }
      if (!state.timer) {
        state.timer = setTimeout(() => {
          state.timer = undefined;
          void check(socket, state);
        }, 500);
      }
    }
  });
  const timer = setInterval(() => {
    for (const [socket, states] of subscriptions) {
      for (const state of states.values()) void check(socket, state);
    }
  }, 5000);
  const handle = (socket: WebSocket, item: Record<string, unknown>, token?: string) => {
    const serverId = typeof item.serverId === 'string' ? item.serverId : '';
    if (item.type === 'traders.unsubscribe') {
      remove(socket, serverId);
      return;
    }
    remove(socket, serverId);
    if (!token || item.schemaVersion !== 1 || !serverId || serverId.length > 200 ||
        (item.token !== undefined && item.token !== token)) {
      send(socket, { type: 'traders.denied', serverId });
      return;
    }
    const states = subscriptions.get(socket) ?? new Map<string, Subscription>();
    if (states.size >= 16) {
      send(socket, { type: 'traders.denied', serverId });
      return;
    }
    const state: Subscription = { token, serverId, checking: false, statusPending: true, changes: new Map() };
    states.set(serverId, state);
    subscriptions.set(socket, states);
    void check(socket, state);
  };
  wss.on('connection', socket => socket.on('close', () => remove(socket)));
  return { handle, close: () => {
    stop();
    clearInterval(timer);
    for (const socket of subscriptions.keys()) remove(socket);
  } };
}
