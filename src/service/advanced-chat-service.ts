import type { Server as HttpServer } from 'node:http';
import { randomUUID } from 'node:crypto';
import { WebSocket, WebSocketServer } from 'ws';
import { getUserFromBearerToken } from './auth-token-service.js';
import {
  GameConnectorRequestError, hasActiveGameConnectorFeature, registerGameConnectorEventHandler,
  registerGameConnectorFeatureHandler, requestGameConnector,
} from './game-connector-websocket-service.js';
import { registerWebSocketEndpoint } from './websocket-upgrade-router.js';
import { startWebSocketHeartbeat } from './websocket-heartbeat-service.js';

const FEATURE = 'advancedChat';
const PATH = '/api/storage/advanced-chat';
const MAX_HISTORY = 50;
const OFFLINE_ACCESS_MS = 60_000;
const UUID = /^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/;
const DENIED = ['membership', 'manager_consent', 'chat_consent', 'unavailable'];
const REJECTED = [...DENIED, 'restricted', 'invalid', 'rate_limited'];

interface Identity {
  playerId: number;
  characterName: string;
  group: string;
  language: string;
}

interface Message extends Identity {
  id: string;
  timestamp: string;
  content: string;
  origin: 'game' | 'web';
  originIndicator?: string;
}

interface Grant { player: Identity; canSend: boolean }
interface ChatState {
  history: Message[];
  grants: Map<string, Grant>;
  gamePresence: Map<number, Identity>;
  expiresAt: number;
  presencePending: boolean;
  webSendAt: Map<number, number>;
}

interface Subscription {
  serverId: string;
  token: string;
  steamId?: string;
  grant?: Grant;
  state?: ChatState;
  connected?: boolean;
  verifiedUntil?: number;
  pending: boolean;
  sending: boolean;
  presence?: string;
  publicStatus?: string;
  nextRequestAt: number;
}

const eligible = (subscription: Subscription) =>
  !!subscription.grant && (subscription.verifiedUntil ?? 0) > Date.now();

function verifiedTokenExpiration(token: string): number {
  try {
    const payload = JSON.parse(Buffer.from(token.split('.')[1], 'base64url').toString('utf8'));
    return typeof payload.exp === 'number' ? 1000 * payload.exp : 0;
  } catch {
    return 0;
  }
}

const object = (value: unknown): Record<string, unknown> | undefined =>
  value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : undefined;

function parseIdentity(value: unknown): Identity | undefined {
  const data = object(value);
  if (!data || !Number.isSafeInteger(data.playerId) || Number(data.playerId) <= 0 ||
      typeof data.characterName !== 'string' || !data.characterName.trim() || data.characterName.length > 192 ||
      typeof data.group !== 'string' || data.group.length > 192 ||
      typeof data.language !== 'string' || !/^[a-zA-Z0-9-]{1,16}$/.test(data.language)) return undefined;
  return { playerId: Number(data.playerId), characterName: data.characterName, group: data.group, language: data.language };
}

function validContent(content: unknown): content is string {
  return typeof content === 'string' && content.length <= 400 && content.trim().length > 0 &&
    !/[\p{Cc}\p{Cs}\u202A-\u202E\u2066-\u2069]/u.test(content);
}

export function parseAdvancedChatMessage(value: unknown, origin: Message['origin']): Message | undefined {
  const player = parseIdentity(value);
  const data = object(value);
  if (!data || !player || typeof data.id !== 'string' || !UUID.test(data.id) ||
      typeof data.timestamp !== 'string' || data.timestamp.length > 35 || !Number.isFinite(Date.parse(data.timestamp)) ||
      !validContent(data.content) || data.origin !== origin) return undefined;
  const indicator = typeof data.originIndicator === 'string' && data.originIndicator.length <= 64 &&
    !/[\p{Cc}\p{Zl}\p{Zp}<>]/u.test(data.originIndicator) ? { originIndicator: data.originIndicator } : {};
  return { ...player, ...indicator, id: data.id, timestamp: data.timestamp, content: data.content, origin };
}

export function appendAdvancedChatMessage(history: Message[], message: Message): boolean {
  if (history.some((existing) => existing.id === message.id)) return false;
  history.push(message);
  if (history.length > MAX_HISTORY) history.shift();
  return true;
}

export function attachAdvancedChatService(server: HttpServer) {
  const endpoint = new WebSocketServer({ noServer: true, maxPayload: 8192 });
  const unregisterEndpoint = registerWebSocketEndpoint(server, PATH, endpoint);
  const stopHeartbeat = startWebSocketHeartbeat(endpoint);
  const chats = new Map<string, ChatState>();
  const subscriptions = new Map<WebSocket, Subscription>();

  const send = (socket: WebSocket, type: string, data: Record<string, unknown> = {}) => {
    if (socket.readyState !== WebSocket.OPEN) return;
    if (socket.bufferedAmount > 128 * 1024) { socket.terminate(); return; }
    socket.send(JSON.stringify({ type, schemaVersion: 1, ...data }));
  };

  function connected(serverId: string) {
    return hasActiveGameConnectorFeature(serverId, FEATURE);
  }

  function publishPresence(serverId: string) {
    const state = chats.get(serverId);
    if (!state) return;
    const players = new Map([...state.gamePresence].map(([id, player]) =>
      [id, { ...player, game: true, web: false }]));
    for (const [socket, subscription] of subscriptions) {
      if (subscription.state !== state || !eligible(subscription) || !subscription.grant || socket.readyState !== WebSocket.OPEN) continue;
      const player = subscription.grant.player;
      players.set(player.playerId, { ...players.get(player.playerId) ?? player,
        game: players.has(player.playerId) && players.get(player.playerId)!.game, web: true });
    }
    const list = [...players.values()];
    const fingerprint = JSON.stringify(list);
    for (const [socket, subscription] of subscriptions) {
      if (subscription.state !== state || !eligible(subscription) || subscription.presence === fingerprint) continue;
      subscription.presence = fingerprint;
      send(socket, 'chat.presence', { players: list });
    }
  }

  function deactivate(socket: WebSocket, subscription: Subscription, status: string, available: boolean) {
    subscription.state = undefined;
    subscription.steamId = undefined;
    subscription.grant = undefined;
    subscription.presence = undefined;
    subscription.connected = undefined;
    subscription.verifiedUntil = undefined;
    if (subscription.publicStatus !== status) send(socket, 'chat.state', { status, available });
    subscription.publicStatus = status;
  }

  async function refresh(socket: WebSocket, subscription: Subscription) {
    if (subscription.pending) return;
    subscription.pending = true;
    const { serverId, token } = subscription;
    const current = () => subscriptions.get(socket) === subscription && socket.readyState === WebSocket.OPEN;
    try {
      const state = chats.get(serverId);
      const isConnected = connected(serverId);
      const available = !!state && (isConnected || state.expiresAt > Date.now());
      if (!available) {
        deactivate(socket, subscription, 'unavailable', false);
        return;
      }
      const user = token ? await getUserFromBearerToken(`Bearer ${token}`) : null;
      if (!current() || chats.get(serverId) !== state) return;
      if (!user?.steamVerifiedAt || !user.steamId) {
        deactivate(socket, subscription, 'login', true);
        return;
      }
      let grant = state.grants.get(user.steamId);
      if (isConnected) {
        const response = object(await requestGameConnector(serverId, FEATURE, { action: 'access', steamId: user.steamId }));
        if (!current() || chats.get(serverId) !== state || !connected(serverId)) return;
        const player = parseIdentity(response?.player);
        if (response?.status !== 'authorized' || !player || typeof response.canSend !== 'boolean') {
          state.grants.delete(user.steamId);
          deactivate(socket, subscription,
            typeof response?.status === 'string' && DENIED.includes(response.status) ? response.status : 'unavailable', true);
          return;
        }
        purgeRenamedPlayer(serverId, state, player);
        grant = { player, canSend: response.canSend };
        state.grants.delete(user.steamId);
        state.grants.set(user.steamId, grant);
        if (state.grants.size > 256) state.grants.delete(state.grants.keys().next().value!);
      }
      if (!grant) {
        deactivate(socket, subscription, isConnected ? 'membership' : 'offline', true);
        return;
      }
      if (!current() || chats.get(serverId) !== state || connected(serverId) !== isConnected) return;
      const first = subscription.state !== state || !subscription.grant;
      const updated = first || JSON.stringify(subscription.grant) !== JSON.stringify(grant) ||
        subscription.connected !== isConnected;
      subscription.state = state;
      subscription.steamId = user.steamId;
      subscription.grant = grant;
      subscription.connected = isConnected;
      subscription.verifiedUntil = Math.min(verifiedTokenExpiration(token), Date.now() + 10_000);
      subscription.publicStatus = 'authorized';
      if (updated) send(socket, 'chat.state', { status: 'authorized', available: true, connected: isConnected,
        canSend: isConnected && grant.canSend, player: grant.player, ...(first ? { history: state.history } : {}) });
    } catch {
      if (current() && connected(serverId)) deactivate(socket, subscription, 'unavailable', true);
    } finally {
      subscription.pending = false;
      publishPresence(serverId);
    }
  }

  function addMessage(serverId: string, state: ChatState, message: Message) {
    if (!appendAdvancedChatMessage(state.history, message)) return;
    for (const [socket, subscription] of subscriptions) {
      if (subscription.serverId === serverId && subscription.state === state && eligible(subscription)) {
        send(socket, 'chat.message', { message });
      }
    }
  }

  function invalidate(serverId: string, state: ChatState, playerId: number) {
    state.history = state.history.filter((message) => message.playerId !== playerId);
    state.gamePresence.delete(playerId);
    state.webSendAt.delete(playerId);
    for (const [steamId, grant] of state.grants) if (grant.player.playerId === playerId) state.grants.delete(steamId);
    for (const [socket, subscription] of subscriptions) {
      if (subscription.state !== state || !subscription.grant) continue;
      if (subscription.grant.player.playerId === playerId) {
        deactivate(socket, subscription, 'refreshing', true);
        void refresh(socket, subscription);
      } else {
        send(socket, 'chat.remove', { playerId });
      }
    }
    publishPresence(serverId);
  }

  function purgeRenamedPlayer(serverId: string, state: ChatState, player: Identity) {
    if (state.history.some((entry) => entry.playerId === player.playerId && entry.characterName !== player.characterName)) {
      invalidate(serverId, state, player.playerId);
    }
  }

  const stopEvents = registerGameConnectorEventHandler((serverId, event, data) => {
    const state = event === FEATURE && connected(serverId) ? chats.get(serverId) : undefined;
    const payload = object(data);
    if (!state || !payload) return;
    if (payload.kind === 'message') {
      const message = parseAdvancedChatMessage(payload.message, 'game');
      if (message) {
        purgeRenamedPlayer(serverId, state, message);
        addMessage(serverId, state, message);
      }
    } else if (payload.kind === 'invalidate' && Number.isSafeInteger(payload.playerId) && Number(payload.playerId) > 0) {
      invalidate(serverId, state, Number(payload.playerId));
    }
  });

  function dropState(serverId: string) {
    chats.delete(serverId);
    for (const [socket, subscription] of subscriptions) {
      if (subscription.serverId === serverId && subscription.state) deactivate(socket, subscription, 'unavailable', false);
    }
  }

  const stopFeatures = registerGameConnectorFeatureHandler((serverId, change) => {
    if (change === 'connected' || change === 'removed') {
      dropState(serverId);
      return;
    }
    const state = chats.get(serverId);
    if (change === 'disconnected') {
      if (!state) return;
      state.gamePresence.clear();
      state.expiresAt = Date.now() + OFFLINE_ACCESS_MS;
    } else if (connected(serverId)) {
      if (!state) chats.set(serverId, { history: [], grants: new Map(), gamePresence: new Map(), expiresAt: 0,
        presencePending: false, webSendAt: new Map() });
    } else {
      dropState(serverId);
    }
    for (const [socket, subscription] of subscriptions) {
      if (subscription.serverId === serverId) void refresh(socket, subscription);
    }
  });

  async function submit(socket: WebSocket, subscription: Subscription, input: Record<string, unknown>) {
    const requestId = input.requestId;
    if (typeof requestId !== 'string' || !UUID.test(requestId)) return;
    const result = (status: string, id?: string) => send(socket, 'chat.result', { status, requestId, id });
    if (subscription.sending) {
      result('rate_limited');
      return;
    }
    if (!validContent(input.content)) {
      result('invalid');
      return;
    }
    const { serverId, state, grant, steamId } = subscription;
    if (!state || !grant || !steamId || !eligible(subscription) || !connected(serverId)) {
      result('unavailable');
      return;
    }

    subscription.sending = true;
    const authorized = () => subscriptions.get(socket) === subscription && subscription.state === state &&
      subscription.grant?.player.playerId === grant.player.playerId && chats.get(serverId) === state && connected(serverId) &&
      socket.readyState === WebSocket.OPEN && eligible(subscription);
    try {
      const user = await getUserFromBearerToken(`Bearer ${subscription.token}`);
      if (user?.steamId !== steamId || !user.steamVerifiedAt || !authorized()) {
        result('unavailable');
        return;
      }
      const now = Date.now();
      if ((state.webSendAt.get(grant.player.playerId) ?? 0) > now) {
        result('rate_limited');
        return;
      }
      state.webSendAt.set(grant.player.playerId, now + 1000);
      const id = randomUUID();
      const response = object(await requestGameConnector(serverId, FEATURE, { action: 'send', steamId, id, content: input.content }));
      if (!authorized()) {
        result('unconfirmed');
        return;
      }
      if (typeof response?.status === 'string' && REJECTED.includes(response.status)) {
        result(response.status);
        return;
      }
      const message = parseAdvancedChatMessage(response?.message, 'web');
      if (response?.status !== 'delivered' || !message || message.id !== id || message.playerId !== grant.player.playerId) {
        result('unconfirmed');
        return;
      }
      addMessage(serverId, state, message);
      result('delivered', id);
    } catch (error) {
      const status = error instanceof GameConnectorRequestError && error.code === 'unavailable' ? 'unavailable' : 'unconfirmed';
      result(status);
    } finally {
      subscription.sending = false;
    }
  }

  async function refreshGamePresence(serverId: string, state: ChatState) {
    if (state.presencePending || !connected(serverId)) return;
    state.presencePending = true;
    try {
      const result = object(await requestGameConnector(serverId, FEATURE, { action: 'presence' }));
      if (!Array.isArray(result?.players) || result.players.length > 2048 || chats.get(serverId) !== state || !connected(serverId)) return;
      state.gamePresence = new Map(result.players.flatMap((item) => {
        const player = parseIdentity(item);
        if (!player) return [];
        purgeRenamedPlayer(serverId, state, player);
        return [[player.playerId, player]];
      }));
      publishPresence(serverId);
    } catch {
      if (chats.get(serverId) === state) {
        state.gamePresence.clear();
        publishPresence(serverId);
      }
    } finally {
      state.presencePending = false;
    }
  }

  endpoint.on('connection', (socket) => {
    const timeout = setTimeout(() => socket.close(1008, 'subscribe_timeout'), 10_000);
    socket.on('error', () => socket.terminate());
    socket.on('close', () => {
      clearTimeout(timeout);
      const serverId = subscriptions.get(socket)?.serverId;
      subscriptions.delete(socket);
      if (serverId) publishPresence(serverId);
    });
    socket.on('message', (raw, binary) => {
      let input: Record<string, unknown> | undefined;
      try { if (!binary) input = object(JSON.parse(raw.toString())); } catch { /* Invalid frame. */ }
      if (!input || input.schemaVersion !== 1) { socket.close(1008, 'invalid_message'); return; }
      const subscription = subscriptions.get(socket);
      if (subscription) {
        if (input.type !== 'chat.send') { socket.close(1008, 'invalid_message'); return; }
        const now = Date.now();
        if (subscription.nextRequestAt > now) { send(socket, 'chat.result', { status: 'rate_limited', requestId: input.requestId }); return; }
        subscription.nextRequestAt = now + 500;
        void submit(socket, subscription, input);
        return;
      }
      if (input.type !== 'chat.subscribe' || typeof input.serverId !== 'string' || !input.serverId ||
          input.serverId.length > 200 || typeof input.token !== 'string' || input.token.length > 4096) {
        socket.close(1008, 'invalid_message');
        return;
      }
      clearTimeout(timeout);
      const next = { serverId: input.serverId, token: input.token, pending: false, sending: false, nextRequestAt: 0 };
      subscriptions.set(socket, next);
      void refresh(socket, next);
      const state = chats.get(input.serverId);
      if (state) void refreshGamePresence(input.serverId, state);
    });
  });

  const timer = setInterval(() => {
    const visibleServers = new Set<string>();
    for (const [socket, subscription] of subscriptions) {
      if (subscription.grant) {
        if (eligible(subscription)) visibleServers.add(subscription.serverId);
        else deactivate(socket, subscription, 'refreshing', true);
      }
      void refresh(socket, subscription);
    }
    const now = Date.now();
    for (const [serverId, state] of chats) {
      if (!connected(serverId) && state.expiresAt <= now) dropState(serverId);
      else {
        if (visibleServers.has(serverId)) void refreshGamePresence(serverId, state);
        for (const [playerId, deadline] of state.webSendAt) if (deadline <= now) state.webSendAt.delete(playerId);
      }
    }
  }, 3000);
  timer.unref();

  return { available: (serverId: string) => {
    const state = chats.get(serverId);
    return !!state && (connected(serverId) || state.expiresAt > Date.now());
  }, close: () => {
    clearInterval(timer);
    stopEvents();
    stopFeatures();
    stopHeartbeat();
    unregisterEndpoint();
    for (const socket of endpoint.clients) socket.close(1001, 'server_shutdown');
    subscriptions.clear();
    chats.clear();
    endpoint.close();
  } };
}
