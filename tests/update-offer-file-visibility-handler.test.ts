import { jest } from '@jest/globals';
import express from 'express';
import request from 'supertest';

const updateUser = jest.fn<(id: string, patch: { showSystemOfferFiles: boolean }) => Promise<unknown>>();
jest.unstable_mockModule('typia', () => ({ default: { assert: (value: unknown) => value } }));
jest.unstable_mockModule('../src/db/manager-store.js', () => ({
  updateUser,
  toPrivateUser: (user: unknown) => user,
}));
const { updateOfferFileVisibilityHandler } = await import('../src/handler/update-offer-file-visibility-handler.js');
const app = express();
app.use(express.json());
app.patch('/self/offer-files', (req, res, next) => {
  if (req.header('authorization')) Object.assign(req, { user: { id: 'account' } });
  next();
}, updateOfferFileVisibilityHandler);

function patch(body: object) {
  return request(app).patch('/self/offer-files').set('Authorization', 'Bearer token').send(body);
}

beforeEach(() => {
  updateUser.mockReset().mockImplementation(async (id, fields) => ({
    id, username: 'alice', email: 'alice@example.com', role: 'user', state: 'verified',
    pinnedServers: [], createdAt: new Date(), ...fields,
  }));
});

test('only accepts a boolean for the authenticated account', async () => {
  await request(app).patch('/self/offer-files').send({ showSystemOfferFiles: true }).expect(401);
  for (const body of [{}, { showSystemOfferFiles: 'true' }, { showSystemOfferFiles: 1 },
    { showSystemOfferFiles: null }, { showSystemOfferFiles: true, id: 'other' }]) {
    await patch(body).expect(400);
  }
  expect(updateUser).not.toHaveBeenCalled();
  for (const showSystemOfferFiles of [true, false]) {
    const response = await patch({ showSystemOfferFiles }).expect(200);
    expect(updateUser).toHaveBeenLastCalledWith('account', { showSystemOfferFiles });
    expect(response.body.user).toMatchObject({ id: 'account', showSystemOfferFiles });
  }
});

test('does not confirm a missing account or a failed write', async () => {
  updateUser.mockResolvedValueOnce(null).mockRejectedValueOnce(new Error('database unavailable'));
  await patch({ showSystemOfferFiles: true }).expect(404);
  await patch({ showSystemOfferFiles: true }).expect(500);
});
