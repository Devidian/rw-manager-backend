import { Format } from "typia/lib/tags/Format.js";

export type UserRole = 'guest' | 'user' | 'admin';
export type UserState = 'new' | 'verified' | 'closed';

// public user interface
export interface PublicUser {
  id: string;
  username: string;
  state: UserState;
  role: UserRole;
  steamId?: string;
  pinnedServers: string[];
  intercomChannels?: string[];
  createdAt: Date;
  lastSeenAt?: Date;
}

// private user interface (own profile, the user himself)
export interface PrivateUser extends PublicUser {
  showSystemOfferFiles?: boolean;
  email: string & Format<'email'>;
  /** Set only after a successful Steam OpenID verification. */
  steamVerifiedAt?: Date;
}

// internal user interface using josn db
export interface JsonDbUser extends PrivateUser {
  id: string & Format<'uuid'>;
  passwordHash: string;
  salt: string;
  apiTokenHash?: string;
  apiTokenSalt?: string;
  apiTokenCreatedAt?: Date;
  managerServerIds?: string[];
  createdAt: Date;
}
