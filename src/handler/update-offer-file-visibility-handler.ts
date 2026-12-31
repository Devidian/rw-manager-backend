import type { Request, Response } from 'express';
import typia from 'typia';
import type { RequestWithUser } from '../interfaces/request-with-user.js';
import type { ValidateUserResponse } from '../dto/validate-user-response.js';
import { toPrivateUser, updateUser } from '../db/manager-store.js';
import { mapPrivateUserToDto } from '../mapper/user-mapper.js';

export async function updateOfferFileVisibilityHandler(req: Request, res: Response) {
  const userId = (req as RequestWithUser).user?.id;
  if (!userId) return res.status(401).json({ error: 'unauthorized' });
  const body = req.body as Record<string, unknown> | undefined;
  if (!body || Object.keys(body).length !== 1 || typeof body.showSystemOfferFiles !== 'boolean') {
    return res.status(400).json({ error: 'expected showSystemOfferFiles boolean' });
  }
  try {
    const updated = await updateUser(userId, { showSystemOfferFiles: body.showSystemOfferFiles });
    if (!updated) return res.status(404).json({ error: 'user not found' });
    const response: ValidateUserResponse = { user: mapPrivateUserToDto(toPrivateUser(updated)) };
    return res.json(typia.assert<ValidateUserResponse>(response));
  } catch {
    return res.status(500).json({ error: 'could not save offer file visibility' });
  }
}
