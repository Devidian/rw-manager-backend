import { randomBytes, scryptSync, timingSafeEqual } from 'node:crypto';
import { MongoServerError } from 'mongodb';
import { v4 } from 'uuid';
import { attachPlayerReferences } from '../service/player-identity-service.js';
import { nonStorageDb as db } from './non-storage-store.js';
import { getMongoCollections } from './mongodb.js';
import type {
  JsonDbUser,
  PrivateUser,
  PublicUser,
  UserRole,
  UserState,
} from '../interfaces/app-user.js';
import type { ServerConfig } from '../interfaces/server-config.js';

type ServerPatch = Partial<
  Pick<
    ServerConfig,
    | 'label'
    | 'queryUrl'
    | 'queryUrlExplicit'
    | 'backendUrl'
    | 'mapUrl'
    | 'public'
    | 'data'
    | 'info'
    | 'status'
    | 'onlinePlayers'
    | 'knownPlayers'
    | 'privacyPendingDeletes'
    | 'blocked'
    | 'blockedAt'
    | 'lastChecked'
    | 'errorMessage'
    | 'queryDataUpdatedAt'
    | 'steamId'
    | 'addr'
    | 'version'
    | 'name'
    | 'ip'
    | 'port'
    | 'region'
    | 'gm'
    | 'mods'
    | 'password'
    | 'whitelist'
    | 'adminUid'
    | 'firstSeen'
    | 'lastSeen'
  >
>;

function stripMongoId<T extends { _id?: unknown }>(value: T): Omit<T, '_id'> {
  const { _id, ...rest } = value;
  void _id;
  return rest;
}

function hashPassword(password: string, salt: string) {
  return scryptSync(password, salt, 64).toString('hex');
}

export function verifyUserPassword(user: JsonDbUser, password: string) {
  const inputHash = hashPassword(password, user.salt);
  const a = Buffer.from(user.passwordHash, 'hex');
  const b = Buffer.from(inputHash, 'hex');
  if (a.length !== b.length) return false;
  return timingSafeEqual(a, b);
}

export function toPrivateUser(user: JsonDbUser): PrivateUser {
  return {
    id: user.id,
    username: user.username,
    email: user.email,
    state: user.state,
    role: user.role,
    steamId: user.steamId,
    steamVerifiedAt: user.steamVerifiedAt,
    showSystemOfferFiles: user.showSystemOfferFiles === true,
    pinnedServers: Array.isArray(user.pinnedServers) ? user.pinnedServers : [],
    intercomChannels: Array.isArray(user.intercomChannels) ? user.intercomChannels : ['global', 'web'],
    createdAt: user.createdAt,
    lastSeenAt: user.lastSeenAt,
  };
}

export function toPublicUser(user: JsonDbUser): PublicUser {
  return {
    id: user.id,
    username: user.username,
    state: user.state,
    role: user.role,
    steamId: user.steamId,
    pinnedServers: Array.isArray(user.pinnedServers) ? user.pinnedServers : [],
    intercomChannels: Array.isArray(user.intercomChannels) ? user.intercomChannels : ['global', 'web'],
    createdAt: user.createdAt,
    lastSeenAt: user.lastSeenAt,
  };
}

export async function listServers(): Promise<ServerConfig[]> {
  const mongo = getMongoCollections();
  if (mongo) {
    const servers = await mongo.servers.find({}, { projection: { _id: 0 } }).toArray();
    return servers.map((server) => stripMongoId(server) as ServerConfig);
  }
  return db.data.servers;
}

export async function findServerById(id: string): Promise<ServerConfig | undefined> {
  const mongo = getMongoCollections();
  if (mongo) {
    const server = await mongo.servers.findOne({ $or: [{ id }, { alternateIds: id }] }, { projection: { _id: 0 } });
    return server ? stripMongoId(server) as ServerConfig : undefined;
  }
  return db.data.servers.find((server) => server.id === id || server.alternateIds?.includes(id));
}

export async function isReservedServerId(id: string): Promise<boolean> {
  return (await findServerById(id)) !== undefined;
}

export async function findServerByMasterEndpoint(
  ip: string,
  port: number,
): Promise<ServerConfig | undefined> {
  const mongo = getMongoCollections();
  if (mongo) {
    const server = await mongo.servers.findOne({ ip, port }, { projection: { _id: 0 } });
    return server ? stripMongoId(server) as ServerConfig : undefined;
  }
  return db.data.servers.find((candidate) => candidate.ip === ip && candidate.port === port);
}

export async function addServer(
  label: string,
  queryUrl: string,
  backendUrl?: string,
  userId?: string,
  isPublic = false,
): Promise<ServerConfig> {
  const server: ServerConfig = {
    id: v4(),
    label,
    queryUrl,
    queryUrlExplicit: true,
    backendUrl,
    public: isPublic,
    userId,
    createdAt: new Date(),
  };
  await saveServer(server, true);
  return server;
}

export async function saveServer(server: ServerConfig, allowCreate = false): Promise<ServerConfig> {
  const mongo = getMongoCollections();
  if (mongo) {
    const referenced = await attachPlayerReferences(server);
    const { connectorCredential: _credential, ...fields } = referenced;
    await mongo.servers.updateOne({ id: server.id }, { $set: fields }, { upsert: allowCreate });
    return server;
  }
  const index = db.data.servers.findIndex((entry) => entry.id === server.id);
  if (index >= 0) {
    const { connectorCredential: _credential, ...fields } = server;
    db.data.servers[index] = { ...db.data.servers[index], ...fields };
  } else if (allowCreate) {
    db.data.servers.push(server);
  } else {
    return server;
  }
  await db.write();
  return server;
}

export async function saveMasterServer(server: ServerConfig, allowCreate = true): Promise<ServerConfig> {
  if (!server.ip || !Number.isFinite(server.port)) return saveServer(server, allowCreate);

  const mongo = getMongoCollections();
  if (mongo) {
    const referenced = await attachPlayerReferences(server);
    const { connectorCredential: _credential, ...fields } = referenced;
    await mongo.servers.updateOne({ ip: server.ip, port: server.port }, { $set: fields }, { upsert: allowCreate });
    return server;
  }

  const index = db.data.servers.findIndex(
    (entry) => entry.ip === server.ip && entry.port === server.port,
  );
  if (index >= 0) {
    const { connectorCredential: _credential, ...fields } = server;
    db.data.servers[index] = { ...db.data.servers[index], ...fields };
  } else if (allowCreate) {
    db.data.servers.push(server);
  } else {
    return server;
  }
  await db.write();
  return server;
}

/** Approval must never replace an existing server or its connector data. */
export async function insertMasterServerIfAbsent(server: ServerConfig, ip: string, port: number): Promise<boolean> {
  const mongo = getMongoCollections();
  if (mongo) {
    const { connectorCredential: _credential, ...fields } = server;
    try {
      const result = await mongo.servers.updateOne({ ip, port }, { $setOnInsert: fields }, { upsert: true });
      return result.upsertedCount === 1;
    } catch (error) {
      if (error instanceof MongoServerError && error.code === 11000) return false;
      throw error;
    }
  }
  if (db.data.servers.some((item) => item.id === server.id || item.ip === ip && item.port === port)) return false;
  db.data.servers.push(server);
  await db.write();
  return true;
}

/** Only pairing may create credentials; stale catalog/status snapshots cannot replace them. */
export async function claimServerConnectorCredential(id: string, credential: string): Promise<boolean> {
  const mongo = getMongoCollections();
  if (mongo) {
    const result = await mongo.servers.updateOne(
      { id, connectorCredential: { $exists: false } },
      { $set: { connectorCredential: credential } },
    );
    return result.modifiedCount === 1;
  }
  const server = db.data.servers.find((entry) => entry.id === id);
  if (!server || server.connectorCredential) return false;
  server.connectorCredential = credential;
  try { await db.write(); } catch (error) { delete server.connectorCredential; throw error; }
  return true;
}

/**
 * Removes exactly the credential that caused a rejected protected request.
 * A newer pairing must never be erased by a delayed 401 response.
 */
export async function resetServerConnectorCredential(id: string, credential: string): Promise<boolean> {
  const mongo = getMongoCollections();
  if (mongo) {
    const result = await mongo.servers.updateOne(
      { id, connectorCredential: credential },
      { $unset: { connectorCredential: '' } },
    );
    return result.modifiedCount === 1;
  }
  const server = db.data.servers.find((entry) => entry.id === id);
  if (!server || server.connectorCredential !== credential) return false;
  delete server.connectorCredential;
  try { await db.write(); } catch (error) { server.connectorCredential = credential; throw error; }
  return true;
}

/**
 * Replaces a credential only after the connector's proxy-authenticated
 * peer-IP-and-game-port identity has been resolved by the caller.
 */
export async function replaceServerConnectorCredential(id: string, credential: string): Promise<boolean> {
  const mongo = getMongoCollections();
  if (mongo) {
    const result = await mongo.servers.updateOne({ id }, { $set: { connectorCredential: credential } });
    return result.matchedCount === 1;
  }
  const server = db.data.servers.find((entry) => entry.id === id);
  if (!server) return false;
  const previous = server.connectorCredential;
  server.connectorCredential = credential;
  try { await db.write(); } catch (error) { server.connectorCredential = previous; throw error; }
  return true;
}

/**
 * Re-encrypts a credential during key rotation without overwriting a newer
 * pairing record that may have arrived concurrently.
 */
export async function replaceServerConnectorCredentialIfCurrent(
  id: string,
  expectedCredential: string,
  credential: string,
): Promise<boolean> {
  const mongo = getMongoCollections();
  if (mongo) {
    const result = await mongo.servers.updateOne(
      { id, connectorCredential: expectedCredential },
      { $set: { connectorCredential: credential } },
    );
    return result.modifiedCount === 1;
  }
  const server = db.data.servers.find((entry) => entry.id === id);
  if (!server || server.connectorCredential !== expectedCredential) return false;
  server.connectorCredential = credential;
  try { await db.write(); } catch (error) { server.connectorCredential = expectedCredential; throw error; }
  return true;
}

export async function updateServer(
  id: string,
  input: ServerPatch,
): Promise<ServerConfig | null> {
  const server = await findServerById(id);
  if (!server) return null;
  Object.assign(server, Object.fromEntries(
    Object.entries(input).filter(([, value]) => value !== undefined),
  ));
  return saveServer(server);
}

export async function removeServer(id: string): Promise<void> {
  const mongo = getMongoCollections();
  if (mongo) {
    await mongo.servers.deleteOne({ id });
    return;
  }
  db.data.servers = db.data.servers.filter((server) => server.id !== id);
  await db.write();
}

export async function removeServerFromAllPins(serverId: string): Promise<void> {
  const mongo = getMongoCollections();
  if (mongo) {
    await mongo.users.updateMany({ pinnedServers: serverId },
      { $pull: { pinnedServers: serverId } } as unknown as Parameters<typeof mongo.users.updateMany>[1]);
    return;
  }
  for (const user of db.data.users) {
    user.pinnedServers = (user.pinnedServers ?? []).filter((id) => id !== serverId);
  }
  await db.write();
}

/**
 * Removes stale, unpinned master-list records. Pinned records stay available
 * for later reconciliation; historical statistics are retained.
 */
export async function removeStaleMasterServers(cutoff: Date): Promise<string[]> {
  // A pinned offline record must remain available for later admin reconciliation.
  const pinned = new Set((await listUsers()).flatMap((user) => user.pinnedServers ?? []));
  const isStaleMasterServer = (server: ServerConfig): boolean => {
    if (!server.public || server.userId || !server.ip || !Number.isFinite(server.port) || pinned.has(server.id)) return false;
    const lastSeen = new Date(server.lastSeen ?? server.createdAt).getTime();
    return Number.isFinite(lastSeen) && lastSeen < cutoff.getTime();
  };
  const staleIds = (await listServers()).filter(isStaleMasterServer).map((server) => server.id);
  if (staleIds.length === 0) return [];

  const mongo = getMongoCollections();
  if (mongo) {
    await Promise.all([
      mongo.servers.deleteMany({ id: { $in: staleIds } }),
      mongo.users.updateMany(
        { pinnedServers: { $in: staleIds } },
        { $pull: { pinnedServers: { $in: staleIds } } } as unknown as Parameters<typeof mongo.users.updateMany>[1],
      ),
    ]);
    return staleIds;
  }

  db.data.servers = db.data.servers.filter((server) => !staleIds.includes(server.id));
  for (const user of db.data.users) {
    if (Array.isArray(user.pinnedServers)) {
      user.pinnedServers = user.pinnedServers.filter((serverId) => !staleIds.includes(serverId));
    }
  }
  await db.write();
  return staleIds;
}

export async function replacePinnedServerId(previousId: string, nextId: string): Promise<void> {
  if (previousId === nextId) return;
  const users = await listUsers();
  for (const user of users) {
    if (!Array.isArray(user.pinnedServers)) continue;
    const pinned = new Set(user.pinnedServers.map((entry) => entry === previousId ? nextId : entry));
    await updateUser(user.id, { pinnedServers: [...pinned] });
  }
}

export async function createUser(
  username: string,
  email: string,
  password: string,
  steamId?: string,
  role: UserRole = 'user',
  state: UserState = 'new',
): Promise<PrivateUser> {
  const salt = randomBytes(16).toString('hex');
  const user: JsonDbUser = {
    id: v4(),
    username,
    email,
    state,
    role,
    steamId,
    pinnedServers: [],
    intercomChannels: ['global', 'web'],
    passwordHash: hashPassword(password, salt),
    salt,
    createdAt: new Date(),
  };
  await saveUser(user);
  return toPrivateUser(user);
}

export async function saveUser(user: JsonDbUser): Promise<JsonDbUser> {
  const mongo = getMongoCollections();
  if (mongo) {
    await mongo.users.replaceOne({ id: user.id }, user, { upsert: true });
    return user;
  }
  const index = db.data.users.findIndex((entry) => entry.id === user.id);
  if (index >= 0) {
    db.data.users[index] = user;
  } else {
    db.data.users.push(user);
  }
  await db.write();
  return user;
}

export async function findUserByUsername(username: string): Promise<JsonDbUser | undefined> {
  const mongo = getMongoCollections();
  if (mongo) {
    const user = await mongo.users.findOne({ username }, { projection: { _id: 0 } });
    return user ? stripMongoId(user) as JsonDbUser : undefined;
  }
  return db.data.users.find((user) => user.username === username);
}

export async function findUserById(id: string): Promise<JsonDbUser | undefined> {
  const mongo = getMongoCollections();
  if (mongo) {
    const user = await mongo.users.findOne({ id }, { projection: { _id: 0 } });
    return user ? stripMongoId(user) as JsonDbUser : undefined;
  }
  return db.data.users.find((user) => user.id === id);
}

export async function findUserBySteamId(steamId: string): Promise<JsonDbUser | undefined> {
  const mongo = getMongoCollections();
  if (mongo) {
    const user = await mongo.users.findOne({ steamId }, { projection: { _id: 0 } });
    return user ? stripMongoId(user) as JsonDbUser : undefined;
  }
  return db.data.users.find((user) => user.steamId === steamId);
}

export async function setUserSteamId(id: string, steamId: string): Promise<PrivateUser | null> {
  const user = await findUserById(id);
  if (!user) return null;
  user.steamId = steamId || undefined;
  user.steamVerifiedAt = steamId ? new Date() : undefined;
  await saveUser(user);
  return toPrivateUser(user);
}

export async function updateUser(
  id: string,
  patch: Partial<Pick<JsonDbUser, 'username' | 'state' | 'role' | 'pinnedServers' | 'intercomChannels' | 'showSystemOfferFiles' | 'lastSeenAt' | 'apiTokenHash' | 'apiTokenSalt' | 'apiTokenCreatedAt' | 'steamVerifiedAt' | 'managerServerIds'>>,
): Promise<JsonDbUser | null> {
  const changes = Object.fromEntries(
    Object.entries(patch).filter(([, value]) => value !== undefined),
  );
  const mongo = getMongoCollections();
  if (mongo) {
    // Login and session validation update lastSeenAt concurrently with profile edits.
    const updated = await mongo.users.findOneAndUpdate(
      { id }, { $set: changes }, { returnDocument: 'after', projection: { _id: 0 } },
    );
    return updated ? stripMongoId(updated) as JsonDbUser : null;
  }
  const user = await findUserById(id);
  if (!user) return null;
  Object.assign(user, changes);
  await saveUser(user);
  return user;
}

export async function removePinnedServer(id: string, serverId: string): Promise<JsonDbUser | null> {
  const mongo = getMongoCollections();
  if (mongo) {
    await mongo.users.updateOne(
      { id },
      { $pull: { pinnedServers: serverId } } as unknown as Parameters<typeof mongo.users.updateOne>[1],
    );
    return (await findUserById(id)) ?? null;
  }
  const user = db.data.users.find((entry) => entry.id === id);
  if (!user) return null;
  user.pinnedServers = Array.isArray(user.pinnedServers)
    ? user.pinnedServers.filter((entry) => entry !== serverId)
    : [];
  await saveUser(user);
  return user;
}

export async function listUsers(): Promise<JsonDbUser[]> {
  const mongo = getMongoCollections();
  if (mongo) {
    const users = await mongo.users.find({}, { projection: { _id: 0 } }).toArray();
    return users.map((user) => stripMongoId(user) as JsonDbUser);
  }
  return db.data.users;
}

export async function deleteUserAndOwnedServers(userId: string): Promise<boolean> {
  const user = await findUserById(userId);
  if (!user) return false;
  const mongo = getMongoCollections();
  if (mongo) {
    await Promise.all([
      mongo.users.deleteOne({ id: userId }),
      mongo.servers.deleteMany({ userId }),
    ]);
    return true;
  }
  db.data.users = db.data.users.filter((entry) => entry.id !== userId);
  db.data.servers = db.data.servers.filter((entry) => entry.userId !== userId);
  await db.write();
  return true;
}

/** Remove a Manager identity while retaining the public server catalog. */
export async function deleteUserOnly(userId: string): Promise<boolean> {
  if (!await findUserById(userId)) return false;
  const mongo = getMongoCollections();
  if (mongo) {
    await mongo.users.deleteOne({ id: userId });
    return true;
  }
  db.data.users = db.data.users.filter((entry) => entry.id !== userId);
  await db.write();
  return true;
}
