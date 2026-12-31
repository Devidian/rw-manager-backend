import { mapIdentity, registerMap, revokeMap } from './native-map-registration.js';
import { isTraderFileOperation, maxTraderBytes, receiveTraderEvent, resetTraderAvailability, traderFeature } from './trader-availability-service.js';
import { resetNativePluginAccess } from './native-plugin-request-service.js';
import { randomUUID, timingSafeEqual } from 'node:crypto';
import type { IncomingMessage, Server as HttpServer } from 'node:http';
import { isIP } from 'node:net';
import { WebSocket, WebSocketServer, type RawData } from 'ws';
import {
  listServers,
  findServerById,
  claimServerConnectorCredential,
  replaceServerConnectorCredential,
  replaceServerConnectorCredentialIfCurrent,
  saveMasterServer,
} from '../db/manager-store.js';
import { AppConfig } from '../utils/app-config.js';
import { defaultLogger } from '../utils/logger.js';
import { cachedMasterEndpoint, removeCachedMasterEndpoint } from './master-only-cache-service.js';
import { isServerSuppressed } from './server-suppression-service.js';
import {
  createGameConnectorCredential,
  decryptGameConnectorCredentialWithKeyRing,
  encryptGameConnectorCredential,
} from './game-connector-credential-service.js';
import { startWebSocketHeartbeat } from './websocket-heartbeat-service.js';
import { registerWebSocketEndpoint } from './websocket-upgrade-router.js';
import type {
  ConnectorAuthenticateRequest,
  ConnectorEventRequest,
  ConnectorFeaturesRequest,
  ConnectorProvisionRequest,
} from '../dto/game-connector-message.js';

const CONNECTOR_PATH = '/ws';
const MAX_MESSAGE_BYTES = 1024 * 1024;
const MAX_CONTROL_BYTES = 4096;
const MAX_PENDING_REQUESTS = 32;
const REQUEST_TIMEOUT_MS = 15000;
const PROVISION_TIMEOUT_MS = 10000;
const MAX_MESSAGES_PER_MINUTE = 120;

interface ConnectorSession {
  peer?: string;
  identity?: string;
  mapAttempt?: symbol;
  socket: WebSocket;
  events: string[];
  rateWindowStartedAt: number;
  messagesInRateWindow: number;
  lastEventSequence: number;
  auditWindowStartedAt: number;
  auditMessagesInRateWindow: number;
  traderWindow?: { start: number; count: number };
  chatWindowStartedAt: number;
  chatMessagesInRateWindow: number;
}

export type GameConnectorEventHandler = (serverId: string, event: string, data: unknown) => Promise<void> | void;
const eventHandlers = new Set<GameConnectorEventHandler>();
export type GameConnectorFeatureChange = 'connected' | 'features' | 'disconnected' | 'removed';
type GameConnectorFeatureHandler = (serverId: string, change: GameConnectorFeatureChange) => void;
const featureHandlers = new Set<GameConnectorFeatureHandler>();

export function registerGameConnectorFeatureHandler(handler: GameConnectorFeatureHandler): () => void {
  featureHandlers.add(handler);
  return () => featureHandlers.delete(handler);
}

function notifyFeatureChange(serverId: string, change: GameConnectorFeatureChange): void {
  if (change !== 'features' || !hasActiveGameConnectorFeature(serverId, traderFeature)) {
    resetTraderAvailability(serverId, change === 'features');
  }
  for (const handler of featureHandlers) handler(serverId, change);
}

export function registerGameConnectorEventHandler(handler: GameConnectorEventHandler): () => void {
  eventHandlers.add(handler);
  return () => eventHandlers.delete(handler);
}

export function hasActiveGameConnectorFeature(serverId: string, event: string): boolean {
  return activeSessions?.get(serverId)?.events.includes(event) ?? false;
}

export function acknowledgePlayerErasure(serverId: string, requestId: string): void {
  const session = activeSessions?.get(serverId);
  if (session?.socket.readyState === WebSocket.OPEN && session.events.includes('playerErasure')) {
    send(session.socket, { type: 'connector.playerErasure.completed', schemaVersion: 1, requestId });
  }
}

/** Requests a credential reset only over the server's already authenticated connector session. */
export function requestGameConnectorCredentialReset(serverId: string): boolean {
  const session = activeSessions?.get(serverId);
  if (!session || session.socket.readyState !== WebSocket.OPEN) return false;
  send(session.socket, { type: 'connector.reset', schemaVersion: 1, reason: 'native_route_unauthorized' });
  return true;
}

/** Closes a session whose backing master-list catalog record was pruned. */
export function closeGameConnectorSession(serverId: string): void {
  const session = activeSessions?.get(serverId);
  if (!session) return;
  revokeMap(serverId);
  activeSessions?.delete(serverId);
  notifyFeatureChange(serverId, 'removed');
  if (session.socket.readyState === WebSocket.OPEN) session.socket.close(1001, 'server_pruned');
}

interface PendingRequest {
  socket: WebSocket;
  feature: string;
  resolve: (value: unknown) => void;
  reject: (error: Error) => void;
  timer: ReturnType<typeof setTimeout>;
}
const pendingRequests = new Map<string, PendingRequest>();

export class GameConnectorRequestError extends Error {
  constructor(readonly code: string) { super(code); }
}

/** A timeout or disconnect can leave a mutation outcome uncertain. */
export function requestGameConnector(serverId: string, feature: string, data: unknown): Promise<unknown> {
  const session = activeSessions?.get(serverId);
  if (!session || session.socket.readyState !== WebSocket.OPEN || !session.events.includes(feature)) {
    return Promise.reject(new GameConnectorRequestError('unavailable'));
  }
  if (pendingRequests.size >= MAX_PENDING_REQUESTS) return Promise.reject(new GameConnectorRequestError('busy'));
  const requestId = randomUUID();
  const payload = JSON.stringify({ type: 'connector.request', schemaVersion: 1, requestId, feature, data });
  const largeFile = feature === traderFeature && isTraderFileOperation(data);
  if (Buffer.byteLength(payload) > (largeFile ? maxTraderBytes : 128 * 1024)) {
    return Promise.reject(new GameConnectorRequestError('request_too_large'));
  }
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      pendingRequests.delete(requestId);
      reject(new GameConnectorRequestError('outcome_uncertain'));
    }, REQUEST_TIMEOUT_MS);
    pendingRequests.set(requestId, { socket: session.socket, feature, resolve, reject, timer });
    session.socket.send(payload, (error) => {
      if (!error) return;
      const pending = pendingRequests.get(requestId);
      if (!pending) return;
      pendingRequests.delete(requestId);
      clearTimeout(pending.timer);
      reject(new GameConnectorRequestError('outcome_uncertain'));
    });
  });
}

function rejectSocketRequests(socket: WebSocket): void {
  for (const [id, pending] of pendingRequests) {
    if (pending.socket !== socket) continue;
    pendingRequests.delete(id);
    clearTimeout(pending.timer);
    pending.reject(new GameConnectorRequestError('outcome_uncertain'));
  }
}

let activeSessions: Map<string, ConnectorSession> | undefined;

export interface GameConnectorWebSocketService {
  close: () => void;
}

/** Accepts provisioning and authenticated game connector sessions. */
export function attachGameConnectorWebSocketService(server: HttpServer): GameConnectorWebSocketService {
  const webSocketServer = new WebSocketServer({ noServer: true, maxPayload: maxTraderBytes });
  const unregisterEndpoint = registerWebSocketEndpoint(server, CONNECTOR_PATH, webSocketServer);
  const stopHeartbeat = startWebSocketHeartbeat(webSocketServer);
  const sessions = new Map<string, ConnectorSession>();
  activeSessions = sessions;

  webSocketServer.on('connection', (socket, request) => {
    const timeout = setTimeout(() => closeWithError(socket, 'provision_timeout'), PROVISION_TIMEOUT_MS);
    socket.once('message', (data) => {
      void handleFirstMessage(request, data)
        .then(({ provisioned, serverId, identity }) => {
          clearTimeout(timeout);
          if (provisioned) {
            sendThenClose(socket, { type: 'connector.provisioned', schemaVersion: 1, credential: provisioned }, 'provisioned');
            return;
          }
          const previous = sessions.get(serverId!);
          if (previous) { rejectSocketRequests(previous.socket); previous.socket.close(1000, 'replaced'); }
          revokeMap(serverId!);
          sessions.set(serverId!, { socket, identity, peer: mapPeer(request), events: [], rateWindowStartedAt: Date.now(), messagesInRateWindow: 0, lastEventSequence: 0, auditWindowStartedAt: Date.now(), auditMessagesInRateWindow: 0, chatWindowStartedAt: Date.now(), chatMessagesInRateWindow: 0 });
          notifyFeatureChange(serverId!, 'connected');
          resetNativePluginAccess(serverId!);
          send(socket, { type: 'connector.authenticated', schemaVersion: 1, serverId });
          socket.on('message', (message) => {
            void handleAuthenticatedMessage(socket, serverId!, sessions, message);
          });
        })
        .catch((error) => {
          clearTimeout(timeout);
          closeWithError(socket, error instanceof ConnectorProtocolError ? error.code : 'provision_failed');
        });
    });
    socket.on('close', () => {
      clearTimeout(timeout);
      rejectSocketRequests(socket);
      for (const [serverId, session] of sessions) {
        if (session.socket === socket) { revokeMap(serverId); sessions.delete(serverId); notifyFeatureChange(serverId, 'disconnected'); }
      }
    });
    socket.on('error', (error) => defaultLogger.debug('Game connector WebSocket error:', error.message));
  });

  return {
    close: () => {
      unregisterEndpoint();
      stopHeartbeat();
      for (const socket of webSocketServer.clients) socket.close(1001, 'server_shutdown');
      const serverIds = [...sessions.keys()];
      serverIds.forEach(revokeMap);
      sessions.clear();
      for (const serverId of serverIds) notifyFeatureChange(serverId, 'removed');
      if (activeSessions === sessions) activeSessions = undefined;
      webSocketServer.close();
    },
  };
}

async function handleFirstMessage(request: IncomingMessage, data: RawData): Promise<{ provisioned?: string; serverId?: string; identity?: string }> {
  if (Buffer.byteLength(rawText(data)) > MAX_CONTROL_BYTES) throw new ConnectorProtocolError('invalid_message');
  const message = parseMessage(data);
  if (isConnectorProvisionRequest(message)
      && Number.isInteger(message.gamePort)
      && message.gamePort >= 1 && message.gamePort <= 65535) {
    return { provisioned: await provision(request, message.gamePort) };
  }
  if (isConnectorAuthenticateRequest(message) && message.credential.length <= 256) {
    return authenticate(message.credential);
  }
  throw new ConnectorProtocolError('invalid_message');
}

async function provision(request: IncomingMessage, gamePort: number): Promise<string> {
  if (!AppConfig.gameConnectorCredentialKey) throw new ConnectorProtocolError('connector_not_configured');
  const peerIp = peerIpFromRequest(request);
  if (await isServerSuppressed(peerIp, gamePort, `http://${peerIp}:${gamePort - 1}`)) {
    throw new ConnectorProtocolError('server_suppressed');
  }
  // The client-provided port is accepted only as a discriminator for the
  // proxy-authenticated peer IP; identity still comes from the fresh catalog.
  const candidates = (await listServers()).filter(
    (server) => server.ip === peerIp && server.port === gamePort,
  );
  const cached = cachedMasterEndpoint(peerIp, gamePort);
  if (candidates.length > 1) throw new ConnectorProtocolError('pairing_ambiguous');
  if (candidates.length === 0 && !cached) throw new ConnectorProtocolError('server_not_found');
  // A connected OZ Tools instance independently authorizes persistence.
  const server = candidates[0] ?? cached!;
  const credential = createGameConnectorCredential();
  const encrypted = encryptGameConnectorCredential(credential, AppConfig.gameConnectorCredentialKey);
  if (!candidates.length) await saveMasterServer(server, true);
  const stored = server.connectorCredential
    ? await replaceServerConnectorCredential(server.id, encrypted)
    : await claimServerConnectorCredential(server.id, encrypted);
  if (!stored) throw new ConnectorProtocolError('provision_failed');
  if (!candidates.length) removeCachedMasterEndpoint(peerIp, gamePort);
  defaultLogger.log(`Game connector ${server.connectorCredential ? 'reprovisioned' : 'provisioned'} for server ${server.id}`);
  return credential;
}

async function authenticate(credential: string): Promise<{ serverId: string; identity: string }> {
  if (!AppConfig.gameConnectorCredentialKey || credential.length > 256) throw new ConnectorProtocolError('unauthorized');
  for (const server of await listServers()) {
    if (!server.connectorCredential) continue;
    const decrypted = decryptGameConnectorCredentialWithKeyRing(
      server.connectorCredential,
      [AppConfig.gameConnectorCredentialKey, ...AppConfig.gameConnectorPreviousCredentialKeys],
    );
    if (decrypted && constantTimeEquals(decrypted.credential, credential)) {
      if (decrypted.keyIndex > 0) {
        const reencrypted = encryptGameConnectorCredential(credential, AppConfig.gameConnectorCredentialKey);
        if (!await replaceServerConnectorCredentialIfCurrent(server.id, server.connectorCredential, reencrypted)) {
          throw new ConnectorProtocolError('unauthorized');
        }
        return { serverId: server.id, identity: mapIdentity({ ...server, connectorCredential: reencrypted }) };
      }
      return { serverId: server.id, identity: mapIdentity(server) };
    }
  }
  throw new ConnectorProtocolError('unauthorized');
}

async function handleAuthenticatedMessage(socket: WebSocket, serverId: string, sessions: Map<string, ConnectorSession>, data: RawData): Promise<void> {
  try {
    const message = parseMessage(data);
    const session = sessions.get(serverId);
    if (!session || session.socket !== socket) throw new ConnectorProtocolError('unauthorized');
    if (message.type === 'connector.response') {
      if (message.schemaVersion !== 1 || typeof message.requestId !== 'string') throw new ConnectorProtocolError('invalid_message');
      const pending = pendingRequests.get(message.requestId);
      // Late responses can arrive after a timeout and must not close a healthy connector.
      if (!pending || pending.socket !== socket) return;
      if (pending.feature !== traderFeature && Buffer.byteLength(rawText(data)) > MAX_MESSAGE_BYTES) {
        throw new ConnectorProtocolError('invalid_message');
      }
      pendingRequests.delete(message.requestId);
      clearTimeout(pending.timer);
      if (message.feature !== pending.feature) pending.reject(new GameConnectorRequestError('invalid_response'));
      else if (typeof message.error === 'string') pending.reject(new GameConnectorRequestError(message.error));
      else if ('data' in message) pending.resolve(message.data);
      else pending.reject(new GameConnectorRequestError('invalid_response'));
      return;
    }
    if (Buffer.byteLength(rawText(data)) > MAX_CONTROL_BYTES) throw new ConnectorProtocolError('invalid_message');
    if (message.type === 'connector.event' && message.event === 'ozEvent') {
      if (!consumeAuditAllowance(session)) return;
    } else if (message.type === 'connector.event' && message.event === 'advancedChat') {
      if (!consumeChatAllowance(session, message.data)) return;
    } else if (message.type === 'connector.event' && message.event === traderFeature) {
      // A trader burst must not exhaust the shared feature and consent control budget.
      const now = Date.now();
      if (!session.traderWindow || now - session.traderWindow.start >= 60_000) {
        session.traderWindow = { start: now, count: 0 };
      }
      if (++session.traderWindow.count > MAX_MESSAGES_PER_MINUTE) throw new ConnectorProtocolError('rate_limited');
    } else if (!consumeMessageAllowance(session)) {
      throw new ConnectorProtocolError('rate_limited');
    }
    if (isConnectorFeaturesRequest(message)
        && message.events.length <= 64 && message.events.every((event) => typeof event === 'string' && /^[a-z][A-Za-z0-9]{0,63}$/.test(event))) {
      session.events = [...new Set(message.events)];
      if (!session.events.includes('nativeMap')) {
        revokeMap(serverId);
        session.mapAttempt = undefined;
      }
      notifyFeatureChange(serverId, 'features');
      send(socket, { type: 'connector.features.accepted', schemaVersion: 1, events: session.events,
        ...(session.events.includes('nativeMap') ? { nativeMapVersion: 1 } : {}),
        ...(session.events.includes('playerErasure') ? { playerErasure: true } : {}),
        ...(session.events.includes('ozEvent') ? { ozEventsLive: true } : {}),
        ...(AppConfig.enableAuth && session.events.includes('advancedChat') ? { advancedChatVersion: 1 } : {}),
      });
      return;
    }
    if (isConnectorEventRequest(message) && /^[a-z][A-Za-z0-9]{0,63}$/.test(message.event)
        && Number.isSafeInteger(message.sequence) && message.sequence > session.lastEventSequence
        && session.events.includes(message.event)) {
      session.lastEventSequence = message.sequence;
      if (message.event === traderFeature) {
        receiveTraderEvent(serverId, message.data);
        return;
      }
      if (message.event === 'nativeMap' && session.identity) {
        const attempt = Symbol();
        session.mapAttempt = attempt;
        const current = () => sessions.get(serverId) === session && session.mapAttempt === attempt &&
          socket.readyState === WebSocket.OPEN;
        const data = message.data;
        const sample = data && typeof data === 'object' && 'sample' in data ? data.sample : undefined;
        const approval = data && typeof data === 'object' && 'approval' in data && typeof data.approval === 'string'
          ? data.approval : undefined;
        const server = await findServerById(serverId);
        if (!current()) return;
        const result = server?.id === serverId ? await registerMap(server, session.identity, approval, current, sample, session.peer)
          : { status: 'rejected' };
        if (!current()) return;
        if (result.status !== 'available') revokeMap(serverId);
        send(socket, { type: 'connector.nativeMap.status', schemaVersion: 1, status: result.status,
          ...(result.status === 'external' ? { offer: result.binding } : {}) });
        return;
      }
      for (const handler of eventHandlers) await handler(serverId, message.event, message.data);
      return;
    }
    throw new ConnectorProtocolError('invalid_message');
  } catch (error) {
    closeWithError(socket, error instanceof ConnectorProtocolError ? error.code : 'invalid_message');
  }
}

function consumeAuditAllowance(session: ConnectorSession): boolean {
  const now = Date.now();
  if (now - session.auditWindowStartedAt >= 60_000) {
    session.auditWindowStartedAt = now;
    session.auditMessagesInRateWindow = 0;
  }
  session.auditMessagesInRateWindow += 1;
  return session.auditMessagesInRateWindow <= MAX_MESSAGES_PER_MINUTE;
}

function consumeChatAllowance(session: ConnectorSession, data: unknown): boolean {
  // A chat burst must not suppress a consent invalidation or other connector traffic.
  if (data && typeof data === 'object' && 'kind' in data && data.kind === 'invalidate') return true;
  const now = Date.now();
  if (now - session.chatWindowStartedAt >= 60_000) {
    session.chatWindowStartedAt = now;
    session.chatMessagesInRateWindow = 0;
  }
  return ++session.chatMessagesInRateWindow <= 600;
}

function consumeMessageAllowance(session: ConnectorSession): boolean {
  const now = Date.now();
  if (now - session.rateWindowStartedAt >= 60_000) {
    session.rateWindowStartedAt = now;
    session.messagesInRateWindow = 0;
  }
  session.messagesInRateWindow += 1;
  return session.messagesInRateWindow <= MAX_MESSAGES_PER_MINUTE;
}

function parseMessage(data: RawData): Record<string, unknown> {
  let value: unknown;
  try {
    value = JSON.parse(rawText(data));
  } catch {
    throw new ConnectorProtocolError('invalid_message');
  }
  if (!value || typeof value !== 'object') {
    throw new ConnectorProtocolError('invalid_message');
  }
  return value as Record<string, unknown>;
}

function isConnectorProvisionRequest(value: Record<string, unknown>): value is ConnectorProvisionRequest & Record<string, unknown> {
  return value.type === 'connector.provision' && value.schemaVersion === 1 && typeof value.gamePort === 'number';
}

function isConnectorAuthenticateRequest(value: Record<string, unknown>): value is ConnectorAuthenticateRequest & Record<string, unknown> {
  return value.type === 'connector.authenticate' && value.schemaVersion === 1 && typeof value.credential === 'string';
}

function isConnectorFeaturesRequest(value: Record<string, unknown>): value is ConnectorFeaturesRequest & Record<string, unknown> {
  return value.type === 'connector.features' && value.schemaVersion === 1 && Array.isArray(value.events)
    && value.events.every((event) => typeof event === 'string');
}

function isConnectorEventRequest(value: Record<string, unknown>): value is ConnectorEventRequest & Record<string, unknown> {
  return value.type === 'connector.event' && value.schemaVersion === 1 && typeof value.event === 'string'
    && typeof value.sequence === 'number' && 'data' in value;
}

function rawText(data: RawData): string {
  if (typeof data === 'string') return data;
  if (Array.isArray(data)) return Buffer.concat(data).toString('utf8');
  if (data instanceof ArrayBuffer) return Buffer.from(data).toString('utf8');
  return data.toString('utf8');
}

function peerIpFromRequest(request: IncomingMessage): string {
  const remoteAddress = normalizeIp(request.socket.remoteAddress);
  const trustedProxies = AppConfig.gameConnectorTrustedProxyIps.map(normalizeIp);
  if (!remoteAddress || !trustedProxies.includes(remoteAddress)) {
    throw new ConnectorProtocolError('untrusted_proxy');
  }
  const header = request.headers['x-real-ip'];
  const peerIp = typeof header === 'string' ? normalizeIp(header) : undefined;
  if (!peerIp) throw new ConnectorProtocolError('peer_ip_unavailable');
  return peerIp;
}

function normalizeIp(value: string | undefined): string | undefined {
  if (!value) return undefined;
  const normalized = value.startsWith('::ffff:') ? value.slice(7) : value;
  return isIP(normalized) === 0 ? undefined : normalized;
}

function constantTimeEquals(expected: string, actual: string): boolean {
  const left = Buffer.from(expected);
  const right = Buffer.from(actual);
  return left.length === right.length && timingSafeEqual(left, right);
}

function send(socket: WebSocket, value: unknown): void {
  if (socket.readyState === WebSocket.OPEN) socket.send(JSON.stringify(value));
}

/** Wait for the provisioning frame to flush before closing the one-shot socket. */
function sendThenClose(socket: WebSocket, value: unknown, reason: string): void {
  if (socket.readyState !== WebSocket.OPEN) return;
  socket.send(JSON.stringify(value), (error) => {
    if (error) {
      socket.terminate();
      return;
    }
    socket.close(1000, reason);
  });
}

function closeWithError(socket: WebSocket, code: string): void {
  send(socket, { type: 'error', schemaVersion: 1, code });
  socket.close(1008, code);
}

class ConnectorProtocolError extends Error {
  constructor(readonly code: string) {
    super(code);
  }
}

function mapPeer(request: IncomingMessage): string | undefined {
  try { return peerIpFromRequest(request); } catch { return undefined; }
}
