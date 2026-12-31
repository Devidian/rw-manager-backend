import { randomBytes, scryptSync } from 'node:crypto';
import {
  createUser,
  findUserById,
  findUserBySteamId,
  findUserByUsername,
  setUserSteamId,
  toPrivateUser,
  updateUser,
  verifyUserPassword,
} from '../db/manager-store.js';
import { AppConfig } from '../utils/app-config.js';
import { normalizeSteamId } from '../utils/normalize-steam-id.js';
import { createAuthToken } from './auth-token-service.js';
import type { AuthUserTokenResponse } from '../dto/auth-user-token-response.js';
import type { LoginUserRequest } from '../dto/login-user-request.js';
import type { RegisterLocalUserRequest } from '../dto/register-local-user-request.js';
import type { SteamAuthRequest } from '../dto/steam-auth-request.js';
import type { PrivateUser } from '../interfaces/app-user.js';
import type { ValidateUserResponse } from '../dto/validate-user-response.js';
import { mapPrivateUserToDto } from '../mapper/user-mapper.js';
import { defaultLogger } from '../utils/logger.js';
import { getSteamPersonaName } from './steam-profile-service.js';
import { verifySteamOpenId } from './steam-openid-service.js';
import { managerAccess } from './manager-access-service.js';

async function nextSteamFallbackUsername(steamId: string): Promise<string> {
  const baseUsername = `steam_${steamId}`;
  let username = baseUsername;
  for (let i = 1; await findUserByUsername(username); i += 1) {
    username = `${baseUsername}_${i}`;
  }
  return username;
}

export async function registerLocalUser(
  input: RegisterLocalUserRequest,
): Promise<AuthUserTokenResponse> {
  const normalizedEmail =
    typeof input.email === 'string' ? input.email.trim().toLowerCase() : '';
  if (!normalizedEmail || !input.password) {
    throw new Error('EMAIL_PASSWORD_REQUIRED');
  }

  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(normalizedEmail)) {
    throw new Error('EMAIL_INVALID');
  }

  const resolvedUsername =
    typeof input.username === 'string' && input.username.trim()
      ? input.username.trim()
      : normalizedEmail;

  if (await findUserByUsername(resolvedUsername)) {
    throw new Error('USERNAME_EXISTS');
  }

  let normalizedSteamId: string | undefined;
  if (input.steamId !== undefined) {
    const parsedSteamId = normalizeSteamId(input.steamId);
    if (!parsedSteamId) {
      throw new Error('STEAM_ID_INVALID');
    }
    normalizedSteamId = parsedSteamId;
  }
  if (normalizedSteamId && await findUserBySteamId(normalizedSteamId)) {
    throw new Error('STEAM_ID_EXISTS');
  }

  const user = await createUser(
    resolvedUsername,
    normalizedEmail,
    input.password,
    normalizedSteamId,
  );

  const privateUser = await markUserPresent(user.id);
  const token = createAuthToken(privateUser.id);
  return { user: mapPrivateUserToDto(privateUser), token };
}

export async function loginUser(input: LoginUserRequest): Promise<AuthUserTokenResponse> {
  const user = await findUserByUsername(input.username);
  if (!user || !verifyUserPassword(user, input.password)) {
    throw new Error('INVALID_USERNAME_OR_PASSWORD');
  }

  const privateUser = await markUserPresent(user.id);
  const token = createAuthToken(privateUser.id);
  return { user: mapPrivateUserToDto(privateUser), token };
}

export async function connectSteam(
  userId: string,
  input: SteamAuthRequest,
): Promise<AuthUserTokenResponse> {
  const steamId = await verifySteamOpenId(input);

  const existingSteamUser = await findUserBySteamId(steamId);
  if (existingSteamUser) await updateUser(existingSteamUser.id, { steamVerifiedAt: new Date() });
  const privateUser = existingSteamUser
    ? (toPrivateUser(existingSteamUser) as PrivateUser)
    : ((await setUserSteamId(userId, steamId)) as PrivateUser | null);

  if (!privateUser) {
    throw new Error('USER_NOT_FOUND');
  }

  const presentUser = await markUserPresent(privateUser.id);
  const token = createAuthToken(presentUser.id);
  return { user: mapPrivateUserToDto(presentUser), token };
}

export async function disconnectSteam(
  userId: string,
): Promise<AuthUserTokenResponse> {
  const user = await setUserSteamId(userId, '');
  if (!user) {
    throw new Error('USER_NOT_FOUND');
  }

  const publicUser = await markUserPresent(user.id);
  const token = createAuthToken(publicUser.id);
  return { user: mapPrivateUserToDto(publicUser), token };
}

export async function steamSignIn(
  input: SteamAuthRequest,
): Promise<AuthUserTokenResponse> {
  const steamId = await verifySteamOpenId(input);
  const existingAccount = await findUserBySteamId(steamId);
  const access = steamId === AppConfig.superAdminId
    ? { serverIds: existingAccount?.managerServerIds ?? [], confirmedDenied: false, preserveExisting: true }
    : await managerAccess(steamId, existingAccount?.managerServerIds, true);
  if (steamId !== AppConfig.superAdminId && access.serverIds.length === 0 &&
      !(existingAccount && access.preserveExisting)) {
    throw new Error('MANAGER_ACCESS_DENIED');
  }
  const existingUser = await findUserBySteamId(steamId);
  const baseUsername = `steam_${steamId}`;
  const displayName = !existingUser || existingUser.username === baseUsername
    ? await getSteamPersonaName(steamId)
    : undefined;

  let user: PrivateUser;
  if (existingUser) {
    await updateUser(existingUser.id, { steamVerifiedAt: new Date() });
    user = toPrivateUser(existingUser) as PrivateUser;
    // Only migrate the legacy generated name. A name explicitly chosen by a
    // user must never be overwritten by a later Steam sign-in.
    if (displayName && user.username === baseUsername) {
      const usernameOwner = await findUserByUsername(displayName);
      if (!usernameOwner || usernameOwner.id === user.id) {
        user = (await updateUser(user.id, { username: displayName }) ?? user) as PrivateUser;
      }
    }
  } else {
    const username = displayName && !await findUserByUsername(displayName)
      ? displayName
      : await nextSteamFallbackUsername(steamId);
    user = (await createUser(
      username,
      `${`steam_${steamId}`}@steam.local`,
      randomBytes(24).toString('hex'),
      steamId,
      steamId === AppConfig.superAdminId
        ? 'admin'
        : AppConfig.defaultUserRole,
      steamId === AppConfig.superAdminId ? 'verified' : 'new',
    )) as PrivateUser;
    await updateUser(user.id, { steamVerifiedAt: new Date() });
  }
  const privateUser = await markUserPresent(user.id);
  if (access.serverIds.length) await updateUser(user.id, { managerServerIds: access.serverIds });
  const token = createAuthToken(privateUser.id);
  return { user: mapPrivateUserToDto(privateUser), token };
}

export async function validateUser(userId: string): Promise<ValidateUserResponse> {
  const user = await findUserById(userId);
  if (!user) {
    throw new Error('USER_NOT_FOUND');
  }
  if (user.steamId && user.steamId !== AppConfig.superAdminId &&
      (await managerAccess(user.steamId, user.managerServerIds)).confirmedDenied) {
    const { deleteUserOnly } = await import('../db/manager-store.js');
    await deleteUserOnly(user.id);
    throw new Error('USER_NOT_FOUND');
  }
  return { user: mapPrivateUserToDto(await markUserPresent(user.id)) };
}

export async function renameSelf(
  userId: string,
  name: string,
): Promise<ValidateUserResponse> {
  const nextName = name.trim();
  if (!nextName) {
    throw new Error('NAME_REQUIRED');
  }

  const user = await findUserById(userId);
  if (!user) {
    throw new Error('USER_NOT_FOUND');
  }

  const existing = await findUserByUsername(nextName);
  if (existing && existing.id !== user.id) {
    throw new Error('USERNAME_EXISTS');
  }

  const updated = await updateUser(user.id, { username: nextName });
  if (!updated) throw new Error('USER_NOT_FOUND');
  return { user: mapPrivateUserToDto(toPrivateUser(updated)) };
}

export async function deleteSelf(userId: string): Promise<void> {
  const { deleteUserOnly } = await import('../db/manager-store.js');
  if (!await deleteUserOnly(userId)) {
    throw new Error('USER_NOT_FOUND');
  }
}

function hashApiToken(token: string, salt: string): string {
  return scryptSync(token, salt, 64).toString('hex');
}

async function markUserPresent(userId: string): Promise<PrivateUser> {
  const lastSeenAt = new Date();
  const user = await updateUser(userId, { lastSeenAt });
  if (!user) throw new Error('USER_NOT_FOUND');
  return toPrivateUser(user) as PrivateUser;
}

export async function generateApiToken(userId: string): Promise<string> {
  const user = await findUserById(userId);
  if (!user) {
    throw new Error('USER_NOT_FOUND');
  }

  const token = randomBytes(32).toString('base64url');
  const salt = randomBytes(16).toString('hex');
  user.apiTokenSalt = salt;
  user.apiTokenHash = hashApiToken(token, salt);
  user.apiTokenCreatedAt = new Date();
  await updateUser(user.id, {
    apiTokenSalt: salt,
    apiTokenHash: user.apiTokenHash,
    apiTokenCreatedAt: user.apiTokenCreatedAt,
  });
  return token;
}
