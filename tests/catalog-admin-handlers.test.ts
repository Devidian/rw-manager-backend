import { jest } from '@jest/globals';
import express from 'express';
import request from 'supertest';

const service = () => jest.fn<(...args: unknown[]) => Promise<unknown>>();
const listUsers = service();
const patchUser = service();
const deleteStorageUser = service();
const setServerBlocked = service();
const listDuplicateGroups = service();
const mergeServers = service();
const previewServerMerge = service();
const resolveServerId = service();
const getServerHeader = service();
const approveMasterServer = service();
class MasterServerApprovalError extends Error {
  constructor(readonly status: number, readonly code: string) { super(code); }
}
jest.unstable_mockModule('typia', () => ({ default: { assert: (v: unknown) => v } }));
jest.unstable_mockModule('../src/service/storage-service.js', () => ({
  listUsers, patchUser, deleteStorageUser, setServerBlocked,
}));
jest.unstable_mockModule('../src/service/server-duplicate-service.js', () => ({
  listDuplicateGroups, mergeServers, previewServerMerge, resolveServerId,
}));
jest.unstable_mockModule('../src/service/master-server-approval-service.js', () => ({
  approveMasterServer, MasterServerApprovalError,
}));
jest.unstable_mockModule('../src/service/server-header-service.js', () => ({ getServerHeader }));
jest.unstable_mockModule('../src/handler/server-route-context.js', () => ({
  serverIdFromRequest: (req: express.Request) => req.params.id,
}));

const app = express();
app.use(express.json());
app.use((req, _res, next) => {
  if (!req.query.guest) Object.assign(req, { user: { id: 'admin', steamId: 'owner', steamVerifiedAt: new Date() } });
  next();
});
app.get('/users', (await import('../src/handler/list-users-handler.js')).listUsersHandler);
app.patch('/users/:id', (await import('../src/handler/update-storage-user-handler.js')).updateStorageUserHandler);
app.delete('/users/:id', (await import('../src/handler/delete-storage-user-handler.js')).deleteStorageUserHandler);
app.post('/block/:id', (await import('../src/handler/set-server-blocked-handler.js')).setServerBlockedHandler);
app.post('/approve/:id', (await import('../src/handler/approve-master-server-handler.js')).approveMasterServerHandler);
app.get('/header/:id', (await import('../src/handler/get-server-header-handler.js')).getServerHeaderHandler);
const duplicates = await import('../src/handler/server-duplicate-handler.js');
app.get('/duplicates', duplicates.listServerDuplicatesHandler);
app.post('/preview', duplicates.previewServerMergeHandler);
app.post('/merge', duplicates.mergeServersHandler);
app.get('/resolve/:id', duplicates.resolveServerIdHandler);

test('forwards only permitted account fields and supplies the current identity for deletion', async () => {
  const user = { role: 'user' };
  listUsers.mockResolvedValueOnce([user]);
  await request(app).get('/users').expect(200, { users: [user] });
  await request(app).patch('/users/u').send({ steamId: 'other' }).expect(400);
  expect(patchUser).not.toHaveBeenCalled();
  patchUser.mockResolvedValueOnce(user);
  await request(app).patch('/users/u').send(user).expect(200, { user });
  expect(patchUser).toHaveBeenCalledWith('owner', 'u', user);
  await request(app).delete('/users/u?guest=1').expect(401);
  expect(deleteStorageUser).not.toHaveBeenCalled();
  await request(app).delete('/users/u').expect(200, { ok: true });
  expect(deleteStorageUser).toHaveBeenCalledWith('owner', 'admin', 'u');
});

test('enforces user management error contracts', async () => {
  for (const [message, status] of [['FORBIDDEN', 403], ['USER_NOT_FOUND', 404], ['UNKNOWN', 400]] as const) {
    deleteStorageUser.mockRejectedValueOnce(new Error(message));
    patchUser.mockRejectedValueOnce(new Error(message));
    await request(app).delete('/users/u').expect(status);
    await request(app).patch('/users/u').send({}).expect(status);
  }
  for (const message of ['STATE_INVALID', 'ROLE_INVALID']) {
    patchUser.mockRejectedValueOnce(new Error(message));
    await request(app).patch('/users/u').send({}).expect(400);
  }
  deleteStorageUser.mockRejectedValueOnce(new Error('CANNOT_DELETE_SELF'));
  await request(app).delete('/users/admin').expect(409);
  listUsers.mockRejectedValueOnce(new Error('FORBIDDEN')).mockRejectedValueOnce(null);
  await request(app).get('/users?guest=1').expect(403);
  await request(app).get('/users').expect(400, { error: 'UNKNOWN_ERROR' });
});

test('server approval requires a verified owner and preserves domain errors', async () => {
  await request(app).post('/approve/s?guest=1').expect(403);
  expect(approveMasterServer).not.toHaveBeenCalled();
  approveMasterServer.mockResolvedValueOnce({ id: 's' })
    .mockRejectedValueOnce(new MasterServerApprovalError(409, 'SERVER_ALREADY_APPROVED'))
    .mockRejectedValueOnce(new Error('private'));
  await request(app).post('/approve/s').expect(201, { server: { id: 's' } });
  expect(approveMasterServer).toHaveBeenCalledWith('s', 'owner');
  await request(app).post('/approve/s').expect(409, { error: 'SERVER_ALREADY_APPROVED' });
  await request(app).post('/approve/s').expect(500, { error: 'SERVER_APPROVAL_FAILED' });
});

test('server blocking passes the owner identity and maps catalog errors', async () => {
  setServerBlocked.mockResolvedValueOnce({ blocked: true });
  await request(app).post('/block/s').send({ blocked: true }).expect(200, { server: { blocked: true } });
  expect(setServerBlocked).toHaveBeenCalledWith('s', true, 'owner');
  for (const [code, status] of [['FORBIDDEN', 403], ['SERVER_NOT_FOUND', 404], ['UNKNOWN', 400]] as const) {
    setServerBlocked.mockRejectedValueOnce(new Error(code));
    await request(app).post('/block/s').send({ blocked: false }).expect(status);
  }
});

test('validates duplicate selections before preview or merge and resolves aliases', async () => {
  const selection = { targetId: 'a', sourceIds: ['b'] };
  listDuplicateGroups.mockResolvedValueOnce([selection]).mockRejectedValueOnce(new Error('FORBIDDEN'));
  await request(app).get('/duplicates').expect(200, { groups: [selection] });
  await request(app).get('/duplicates?guest=1').expect(403);
  for (const body of [undefined, {}, { targetId: ' ' }, { targetId: 'a' }, { ...selection, sourceIds: [1] }]) {
    await request(app).post('/merge').send(body).expect(400);
  }
  expect(mergeServers).not.toHaveBeenCalled();
  previewServerMerge.mockResolvedValueOnce(selection).mockRejectedValueOnce(new Error('FORBIDDEN'));
  await request(app).post('/preview').send(selection).expect(200, selection);
  await request(app).post('/preview').send(selection).expect(403);
  mergeServers.mockResolvedValueOnce({ ok: true }).mockRejectedValueOnce(new Error('MERGE_SELECTION_STALE'));
  await request(app).post('/merge').send(selection).expect(200, { ok: true });
  expect(mergeServers).toHaveBeenCalledWith(selection, 'owner');
  await request(app).post('/merge').send(selection).expect(409);
  resolveServerId.mockResolvedValueOnce('a');
  await request(app).get('/resolve/b').expect(200, { canonicalId: 'a' });
  await request(app).get('/resolve/missing').expect(404);
});

test('caches successful header images only', async () => {
  getServerHeader.mockResolvedValueOnce({ contentType: 'image/png', body: Buffer.from([1]) })
    .mockRejectedValueOnce(new Error('SERVER_NOT_FOUND')).mockRejectedValueOnce(new Error('timeout'));
  await request(app).get('/header/s').expect(200).expect('Cache-Control', 'public, max-age=300').expect('X-Content-Type-Options', 'nosniff');
  await request(app).get('/header/s').expect(404).expect('Cache-Control', 'no-store');
  await request(app).get('/header/s').expect(502).expect('Cache-Control', 'no-store');
});
