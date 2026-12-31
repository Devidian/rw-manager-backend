import http from 'node:http';
import { jest } from '@jest/globals';
import { WebSocket, type RawData } from 'ws';
import { traderAvailability, subscribeTraderChanges } from '../src/service/trader-availability-service.js';

const servers: Array<Record<string, unknown>> = [{ id: 'server-a', ip: '203.0.113.7', port: 4255 }];
const listServers = jest.fn(async () => servers);
const saveMasterServer = jest.fn(async (server: Record<string, unknown>) => {
  servers.push(server);
  return server;
});
const claimServerConnectorCredential = jest.fn(async (id: string, credential: string) => {
  const server = servers.find((entry) => entry.id === id);
  if (!server || server.connectorCredential) return false;
  server.connectorCredential = credential;
  return true;
});
const replaceServerConnectorCredential = jest.fn(async (id: string, credential: string) => {
  const server = servers.find((entry) => entry.id === id);
  if (!server) return false;
  server.connectorCredential = credential;
  return true;
});
const replaceServerConnectorCredentialIfCurrent = jest.fn(async (
  id: string,
  expected: string,
  credential: string,
) => {
  const server = servers.find((entry) => entry.id === id);
  if (!server || server.connectorCredential !== expected) return false;
  server.connectorCredential = credential;
  return true;
});

jest.unstable_mockModule('../src/db/manager-store.js', () => ({
  listServers,
  findServerById: async (id: string) => servers.find(item => item.id === id),
  saveMasterServer,
  claimServerConnectorCredential,
  replaceServerConnectorCredential,
  replaceServerConnectorCredentialIfCurrent,
  resetServerConnectorCredential: jest.fn(),
}));
jest.unstable_mockModule('../src/utils/app-config.js', () => ({
  AppConfig: {
    gameConnectorCredentialKey: 'connector-test-key-with-at-least-32-characters',
    gameConnectorPreviousCredentialKeys: ['previous-connector-test-key-with-at-least-32-characters'],
    gameConnectorTrustedProxyIps: ['127.0.0.1'],
    mapNativePublicOrigin: 'https://manager.example',
    enableData: true,
    mapNativeEndpoints: { 'server-a': 'http://127.0.0.1:4254/plugins/oz---map-renderer/' },
  },
}));
jest.unstable_mockModule('../src/utils/logger.js', () => ({
  defaultLogger: { debug: jest.fn(), log: jest.fn(), warn: jest.fn(), error: jest.fn() },
}));

const {
  acknowledgePlayerErasure,
  attachGameConnectorWebSocketService,
  hasActiveGameConnectorFeature,
  registerGameConnectorEventHandler,
  registerGameConnectorFeatureHandler,
  requestGameConnectorCredentialReset,
  requestGameConnector,
} = await import('../src/service/game-connector-websocket-service.js');
const { encryptGameConnectorCredential } = await import('../src/service/game-connector-credential-service.js');

describe('game connector WebSocket', () => {
  let server: http.Server;
  let closeConnector: (() => void) | undefined;
  let baseUrl: string;

  beforeEach(async () => {
    servers.splice(0, servers.length, { id: 'server-a', ip: '203.0.113.7', port: 4255 });
    server = http.createServer((_request, response) => response.end('ok'));
    closeConnector = attachGameConnectorWebSocketService(server).close;
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const address = server.address();
    if (!address || typeof address === 'string') throw new Error('missing server address');
    baseUrl = `ws://127.0.0.1:${address.port}/ws`;
  });

  afterEach(async () => {
    closeConnector?.();
    await new Promise<void>((resolve) => server.close(() => resolve()));
    jest.clearAllMocks();
  });

  test('provisions the unique proxy-authenticated peer-IP and game-port match without accepting a client server id', async () => {
    const socket = await connect(baseUrl);
    const response = messages(socket, 1);
    socket.send(JSON.stringify({ type: 'connector.provision', schemaVersion: 1, gamePort: 4255, serverId: 'other-server' }));

    await expect(response.then(([message]) => message)).resolves.toMatchObject({
      type: 'connector.provisioned', schemaVersion: 1, credential: expect.any(String),
    });
    expect(claimServerConnectorCredential).toHaveBeenCalledWith('server-a', expect.stringMatching(/^v1:/));
  });

  test('rejects a claimed game port that is not in the proxy-authenticated server catalog', async () => {
    const socket = await connect(baseUrl);
    const response = messages(socket, 1);
    socket.send(JSON.stringify({ type: 'connector.provision', schemaVersion: 1, gamePort: 4256 }));

    await expect(response.then(([message]) => message)).resolves.toEqual({
      type: 'error', schemaVersion: 1, code: 'server_not_found',
    });
    expect(claimServerConnectorCredential).not.toHaveBeenCalled();
  });

  test('reprovisions a stale credential only for the uniquely proxy-authenticated server', async () => {
    servers[0].connectorCredential = 'stale-encrypted-record';
    const socket = await connect(baseUrl);
    const response = messages(socket, 1);
    socket.send(JSON.stringify({ type: 'connector.provision', schemaVersion: 1, gamePort: 4255 }));

    await expect(response.then(([message]) => message)).resolves.toMatchObject({
      type: 'connector.provisioned', schemaVersion: 1, credential: expect.any(String),
    });
    expect(replaceServerConnectorCredential).toHaveBeenCalledWith('server-a', expect.stringMatching(/^v1:/));
    expect(claimServerConnectorCredential).not.toHaveBeenCalled();
  });

  test('authenticates the provisioned credential and accepts a bounded feature list', async () => {
    const provision = await connect(baseUrl);
    const provisioned = messages(provision, 1);
    provision.send(JSON.stringify({ type: 'connector.provision', schemaVersion: 1, gamePort: 4255 }));
    const [{ credential }] = await provisioned;

    const socket = await connect(baseUrl);
    const authenticated = messages(socket, 1);
    socket.send(JSON.stringify({ type: 'connector.authenticate', schemaVersion: 1, credential }));
    await expect(authenticated.then(([message]) => message)).resolves.toMatchObject({
      type: 'connector.authenticated', serverId: 'server-a',
    });

    const accepted = messages(socket, 1);
    socket.send(JSON.stringify({ type: 'connector.features', schemaVersion: 1, events: ['playerStatus', 'playerStatus'] }));
    await expect(accepted.then(([message]) => message)).resolves.toEqual({
      type: 'connector.features.accepted', schemaVersion: 1, events: ['playerStatus'],
    });
    socket.close();
  });

  test('native maps follow the authenticated session, external approval, reconnect and withdrawal', async () => {
    const { registeredMap } = await import('../src/service/native-map-registration.js');
    const { AppConfig } = await import('../src/utils/app-config.js');
    const server = servers[0] as unknown as import('../src/interfaces/server-config.js').ServerConfig;
    const credential = 'fixture';
    Object.assign(server, { public: true, queryUrl: 'http://203.0.113.7:4254', mapUrl: 'https://previous.example/',
      connectorCredential: encryptGameConnectorCredential(credential, AppConfig.gameConnectorCredentialKey!) });
    const root = '/plugins/oz---map-renderer/';
    const bounds = { minX: -1, minZ: 0, maxX: 0, maxZ: 1 };
    const upstream = jest.spyOn(globalThis, 'fetch').mockImplementation(async url => {
      const target = new URL(String(url));
      expect(target.origin).toBe('http://127.0.0.1:4254');
      if (target.pathname === root + 'metadata.json') return Response.json({
        schemaVersion: 6, serverId: 'oz-map', displayName: 'Map', tileSize: 256, chunkSize: 32,
        pixelsPerBlock: 4, nativeTileSizeChunks: 2, nativeZoom: 8, minZoom: 0, generatedTileBounds: bounds,
        generatedChunkBounds: bounds, updatedAt: new Date().toISOString(), tileUrl: root + 'tile?path={z}/{x}/{y}.png',
      });
      expect(target.searchParams.get('path')).toBe('8/-1/0.png');
      return new Response(new Uint8Array([137,80,78,71,13,10,26,10]), { headers: { 'Content-Type': 'image/png' } });
    });
    let approval: unknown;
    try {
      for (let i = 0; i < 2; i++) {
        const socket = await connect(baseUrl);
        const send = async (frame: Record<string, unknown>) => {
          const response = messages(socket, 1);
          socket.send(JSON.stringify({ schemaVersion: 1, ...frame }));
          return (await response)[0];
        };
        await send({ type: 'connector.authenticate', credential });
        expect(await send({ type: 'connector.features', events: ['nativeMap'] })).toMatchObject({ nativeMapVersion: 1 });
        const event = { type: 'connector.event', event: 'nativeMap', serverId: 'other' };
        const data = { sample: '8/-1/0.png', url: 'https://ignored.example/' };
        if (!approval) {
          const offer = await send({ ...event, data, sequence: 1 });
          expect(offer.status).toBe('external');
          expect(upstream).not.toHaveBeenCalled();
          approval = offer.offer;
        }
        expect(await send({ ...event, data: { ...data, approval }, sequence: 2 })).toMatchObject({ status: 'available' });
        expect(registeredMap(server)?.publicTileBase).toBe('https://manager.example/api/data/server/server-a/map/');
        if (i === 1) {
          await send({ type: 'connector.features', events: [] });
          expect(registeredMap(server)).toBeUndefined();
        }
        // The client close event can precede the server's disconnect handler.
        await new Promise<void>(resolve => {
          const detach = registerGameConnectorFeatureHandler((id, change) => {
            if (id === server.id && change === 'disconnected') {
              detach();
              resolve();
            }
          });
          socket.close();
        });
        expect(registeredMap(server)).toBeUndefined();
      }
      expect(upstream).toHaveBeenCalledTimes(4);
      expect(server.mapUrl).toBe('https://previous.example/');
    } finally { upstream.mockRestore(); }
  });

  test('accepts a previous encryption key once and re-encrypts the stored credential with the current key', async () => {
    const credential = 'rotating-credential';
    const previousCiphertext = encryptGameConnectorCredential(
      credential,
      'previous-connector-test-key-with-at-least-32-characters',
    );
    servers[0].connectorCredential = previousCiphertext;
    const socket = await connect(baseUrl);
    const authenticated = messages(socket, 1);
    socket.send(JSON.stringify({ type: 'connector.authenticate', schemaVersion: 1, credential }));

    await expect(authenticated.then(([message]) => message)).resolves.toMatchObject({
      type: 'connector.authenticated', serverId: 'server-a',
    });
    expect(replaceServerConnectorCredentialIfCurrent).toHaveBeenCalledWith(
      'server-a', previousCiphertext, expect.stringMatching(/^v1:/),
    );
    expect(servers[0].connectorCredential).not.toBe(previousCiphertext);
    socket.close();
  });

  test('correlates requests and reports a disconnected mutation as uncertain', async () => {
    const provision = await connect(baseUrl);
    const provisioned = messages(provision, 1);
    provision.send(JSON.stringify({ type: 'connector.provision', schemaVersion: 1, gamePort: 4255 }));
    const [{ credential }] = await provisioned;
    const socket = await connect(baseUrl);
    const authenticated = messages(socket, 1);
    socket.send(JSON.stringify({ type: 'connector.authenticate', schemaVersion: 1, credential }));
    await authenticated;
    const accepted = messages(socket, 1);
    socket.send(JSON.stringify({ type: 'connector.features', schemaVersion: 1, events: ['bossConfigurationV1'] }));
    await accepted;
    const wire = messages(socket, 1);
    const reply = requestGameConnector('server-a', 'bossConfigurationV1', { action: 'list' });
    const [request] = await wire;
    expect(request).toMatchObject({ type: 'connector.request', feature: 'bossConfigurationV1', data: { action: 'list' } });
    socket.send(JSON.stringify({ type: 'connector.response', schemaVersion: 1, requestId: request.requestId, feature: 'bossConfigurationV1', data: { revision: 'r1' } }));
    await expect(reply).resolves.toEqual({ revision: 'r1' });
    const invalidWire = messages(socket, 1);
    const invalid = requestGameConnector('server-a', 'bossConfigurationV1', { action: 'get' });
    const [invalidRequest] = await invalidWire;
    socket.send(JSON.stringify({ type: 'connector.response', schemaVersion: 1, requestId: invalidRequest.requestId, feature: 'gameDefinitionsV1', data: {} }));
    await expect(invalid).rejects.toMatchObject({ code: 'invalid_response' });
    const wire2 = messages(socket, 1);
    const pending = requestGameConnector('server-a', 'bossConfigurationV1', { action: 'update' });
    await wire2;
    socket.close();
    await expect(pending).rejects.toMatchObject({ code: 'outcome_uncertain' });
    await expect(requestGameConnector('server-other', 'bossConfigurationV1', {})).rejects.toMatchObject({ code: 'unavailable' });
  });

  test('negotiates Shop status, limits document sizes and revokes access on disconnect', async () => {
    const { AppConfig } = await import('../src/utils/app-config.js');
    const credential = 'shop-fixture';
    servers[0].connectorCredential = encryptGameConnectorCredential(credential, AppConfig.gameConnectorCredentialKey!);
    const socket = await connect(baseUrl);
    const send = (payload: Record<string, unknown>) => {
      const received = messages(socket, 1);
      socket.send(JSON.stringify({ schemaVersion: 1, ...payload }));
      return received;
    };
    const feature = 'traderManagementV1';
    await send({ type: 'connector.authenticate', credential });
    await send({ type: 'connector.features', events: ['bossConfigurationV1'] });
    expect(traderAvailability('server-a').status).toBe('unsupported');
    await send({ type: 'connector.features', events: ['bossConfigurationV1', feature] });
    const enabled = new Promise<void>(resolve => {
      const stop = subscribeTraderChanges(id => {
        if (id === 'server-a' && traderAvailability(id).status === 'enabled') { stop(); resolve(); }
      });
    });
    socket.send(JSON.stringify({ type: 'connector.event', schemaVersion: 1, event: feature, sequence: 1,
      data: { status: 'enabled', version: 'v1' } }));
    await enabled;
    const content = 'x'.repeat(3 * 1024 * 1024);
    await expect(requestGameConnector('server-a', 'bossConfigurationV1', { content })).rejects.toMatchObject({ code: 'request_too_large' });
    await expect(requestGameConnector('server-a', feature, { operation: 'updateTraderName', content })).rejects.toMatchObject({ code: 'request_too_large' });
    await expect(requestGameConnector('server-a', feature, { operation: 'updateOfferFile', content: content + content })).rejects.toMatchObject({ code: 'request_too_large' });
    const wire = messages(socket, 1);
    const result = requestGameConnector('server-a', feature, { operation: 'updateOfferFile', content });
    const [frame] = await wire;
    expect((frame.data as { content: string }).content.length).toBe(content.length);
    socket.send(JSON.stringify({ type: 'connector.response', schemaVersion: 1, feature, requestId: frame.requestId, data: { content } }));
    expect(((await result) as { content: string }).content.length).toBe(content.length);
    // A large late result must not close the socket or resolve a later operation.
    socket.send(JSON.stringify({ type: 'connector.response', schemaVersion: 1, feature, requestId: frame.requestId, data: { content } }));
    const detailsWire = messages(socket, 1);
    const details = requestGameConnector('server-a', feature, { operation: 'getTraderDetails', id: 'one' });
    const [detailsRequest] = await detailsWire;
    socket.send(JSON.stringify({ type: 'connector.response', schemaVersion: 1, feature, requestId: detailsRequest.requestId, data: { offers: content } }));
    expect(((await details) as { offers: string }).offers.length).toBe(content.length);
    await send({ type: 'connector.features', events: [feature] });
    const disconnected = new Promise<void>(resolve => {
      const stop = subscribeTraderChanges(id => {
        if (id === 'server-a' && traderAvailability(id).status === 'unavailable') { stop(); resolve(); }
      });
    });
    socket.close();
    await disconnected;
  });

  test('sends a reset command only to the authenticated server session', async () => {
    expect(requestGameConnectorCredentialReset('server-a')).toBe(false);
    const provision = await connect(baseUrl);
    const provisioned = messages(provision, 1);
    provision.send(JSON.stringify({ type: 'connector.provision', schemaVersion: 1, gamePort: 4255 }));
    const [{ credential }] = await provisioned;

    const socket = await connect(baseUrl);
    const authenticated = messages(socket, 1);
    socket.send(JSON.stringify({ type: 'connector.authenticate', schemaVersion: 1, credential }));
    await authenticated;
    const reset = messages(socket, 1);
    expect(requestGameConnectorCredentialReset('server-a')).toBe(true);
    await expect(reset.then(([message]) => message)).resolves.toEqual({
      type: 'connector.reset', schemaVersion: 1, reason: 'native_route_unauthorized',
    });
    socket.close();
  });

  test.each(['control', 'traders'])('bounds the independent %s message rate', async kind => {
    const provision = await connect(baseUrl);
    const provisioned = messages(provision, 1);
    provision.send(JSON.stringify({ type: 'connector.provision', schemaVersion: 1, gamePort: 4255 }));
    const [{ credential }] = await provisioned;
    const socket = await connect(baseUrl);
    const authenticated = messages(socket, 1);
    socket.send(JSON.stringify({ type: 'connector.authenticate', schemaVersion: 1, credential }));
    await authenticated;

    if (kind === 'traders') {
      const feature = 'traderManagementV1';
      const accepted = messages(socket, 1);
      socket.send(JSON.stringify({ type: 'connector.features', schemaVersion: 1, events: [feature] }));
      await accepted;
      const error = messages(socket, 1);
      for (let sequence = 1; sequence <= 121; sequence++) {
        socket.send(JSON.stringify({ type: 'connector.event', schemaVersion: 1, event: feature, sequence,
          data: { status: 'enabled', version: 'v1', change: 'stock' } }));
      }
      await expect(error).resolves.toEqual([{ type: 'error', schemaVersion: 1, code: 'rate_limited' }]);
      return;
    }
    const responses = messages(socket, 121);
    for (let index = 0; index <= 120; index += 1) {
      socket.send(JSON.stringify({ type: 'connector.features', schemaVersion: 1, events: [] }));
    }
    await expect(responses.then((messages) => messages.at(-1))).resolves.toEqual({
      type: 'error', schemaVersion: 1, code: 'rate_limited',
    });
  });

  test('delivers a player-status snapshot only after that feature was negotiated', async () => {
    const received = new Promise<{ serverId: string; event: string; data: unknown }>((resolve) => {
      registerGameConnectorEventHandler((serverId, event, data) => resolve({ serverId, event, data }));
    });
    const provision = await connect(baseUrl);
    const provisioned = messages(provision, 1);
    provision.send(JSON.stringify({ type: 'connector.provision', schemaVersion: 1, gamePort: 4255 }));
    const [{ credential }] = await provisioned;

    const socket = await connect(baseUrl);
    const authenticated = messages(socket, 1);
    socket.send(JSON.stringify({ type: 'connector.authenticate', schemaVersion: 1, credential }));
    await authenticated;
    const accepted = messages(socket, 1);
    socket.send(JSON.stringify({ type: 'connector.features', schemaVersion: 1, events: ['playerStatus'] }));
    await accepted;
    const payload = { schemaVersion: 1, players: [{ uid: 'player-1', name: 'Alice', connected: true }] };
    socket.send(JSON.stringify({ type: 'connector.event', schemaVersion: 1, event: 'playerStatus', sequence: 1, data: payload }));

    await expect(received).resolves.toEqual({ serverId: 'server-a', event: 'playerStatus', data: payload });
    socket.close();
  });

  test('delivers the erasure receipt to the negotiated game connector', async () => {
    const provision = await connect(baseUrl);
    const provisioned = messages(provision, 1);
    provision.send(JSON.stringify({ type: 'connector.provision', schemaVersion: 1, gamePort: 4255 }));
    const [{ credential }] = await provisioned;
    const socket = await connect(baseUrl);
    const authenticated = messages(socket, 1);
    socket.send(JSON.stringify({ type: 'connector.authenticate', schemaVersion: 1, credential }));
    await authenticated;
    const accepted = messages(socket, 1);
    socket.send(JSON.stringify({ type: 'connector.features', schemaVersion: 1, events: ['playerErasure'] }));
    await accepted;
    const receipt = messages(socket, 1);
    acknowledgePlayerErasure('server-other', 'other-request');
    acknowledgePlayerErasure('server-a', 'request-1');
    await expect(receipt).resolves.toEqual([
      { type: 'connector.playerErasure.completed', schemaVersion: 1, requestId: 'request-1' },
    ]);
    socket.close();
  });

  test('rejects replayed or unsequenced feature events', async () => {
    const provision = await connect(baseUrl);
    const provisioned = messages(provision, 1);
    provision.send(JSON.stringify({ type: 'connector.provision', schemaVersion: 1, gamePort: 4255 }));
    const [{ credential }] = await provisioned;
    const socket = await connect(baseUrl);
    const authenticated = messages(socket, 1);
    socket.send(JSON.stringify({ type: 'connector.authenticate', schemaVersion: 1, credential }));
    await authenticated;
    const accepted = messages(socket, 1);
    socket.send(JSON.stringify({ type: 'connector.features', schemaVersion: 1, events: ['playerStatus'] }));
    await accepted;
    const error = messages(socket, 1);
    socket.send(JSON.stringify({ type: 'connector.event', schemaVersion: 1, event: 'playerStatus', sequence: 0, data: {} }));
    await expect(error).resolves.toEqual([{ type: 'error', schemaVersion: 1, code: 'invalid_message' }]);
  });

  test('removes a negotiated feature when the connector no longer advertises it', async () => {
    const provision = await connect(baseUrl);
    const provisioned = messages(provision, 1);
    provision.send(JSON.stringify({ type: 'connector.provision', schemaVersion: 1, gamePort: 4255 }));
    const [{ credential }] = await provisioned;
    const socket = await connect(baseUrl);
    const authenticated = messages(socket, 1);
    socket.send(JSON.stringify({ type: 'connector.authenticate', schemaVersion: 1, credential }));
    await authenticated;
    const accepted = messages(socket, 1);
    socket.send(JSON.stringify({ type: 'connector.features', schemaVersion: 1, events: ['playerStatus'] }));
    await accepted;
    expect(hasActiveGameConnectorFeature('server-a', 'playerStatus')).toBe(true);
    const removed = messages(socket, 1);
    socket.send(JSON.stringify({ type: 'connector.features', schemaVersion: 1, events: [] }));
    await removed;
    expect(hasActiveGameConnectorFeature('server-a', 'playerStatus')).toBe(false);
  });

  test('cleans up a disconnected session and rejects a failed reconnect', async () => {
    const provision = await connect(baseUrl);
    const provisioned = messages(provision, 1);
    provision.send(JSON.stringify({ type: 'connector.provision', schemaVersion: 1, gamePort: 4255 }));
    const [{ credential }] = await provisioned;
    const socket = await connect(baseUrl);
    const authenticated = messages(socket, 1);
    socket.send(JSON.stringify({ type: 'connector.authenticate', schemaVersion: 1, credential }));
    await authenticated;
    await new Promise<void>((resolve) => { socket.once('close', () => resolve()); socket.close(); });
    expect(requestGameConnectorCredentialReset('server-a')).toBe(false);

    const reconnect = await connect(baseUrl);
    const rejected = messages(reconnect, 1);
    reconnect.send(JSON.stringify({ type: 'connector.authenticate', schemaVersion: 1, credential: 'not-the-issued-credential' }));
    await expect(rejected).resolves.toEqual([{ type: 'error', schemaVersion: 1, code: 'unauthorized' }]);
  });
});

function connect(url: string): Promise<WebSocket> {
  return new Promise((resolve, reject) => {
    const socket = new WebSocket(url, { headers: { 'X-Real-IP': '203.0.113.7' } });
    socket.once('open', () => resolve(socket));
    socket.once('error', reject);
  });
}

function messages(socket: WebSocket, count: number): Promise<Array<Record<string, unknown>>> {
  return new Promise((resolve) => {
    const result: Array<Record<string, unknown>> = [];
    const listener = (data: RawData) => {
      result.push(JSON.parse(data.toString()) as Record<string, unknown>);
      if (result.length === count) {
        socket.off('message', listener);
        resolve(result);
      }
    };
    socket.on('message', listener);
  });
}
