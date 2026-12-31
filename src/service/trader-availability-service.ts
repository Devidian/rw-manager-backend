export const traderFeature = 'traderManagementV1';
export const maxTraderBytes = 4 * 1024 * 1024;
export function isTraderFileOperation(data: unknown): boolean {
  return !!data && typeof data === 'object' && 'operation' in data &&
    ['getOfferFileContent', 'createNewOfferFile', 'duplicateOfferFile', 'updateOfferFile', 'validateOfferFile'].includes(String(data.operation));
}
export type TraderStatus = 'enabled' | 'disabled' | 'unavailable' | 'unsupported';
export interface TraderAvailability {
  status: TraderStatus;
  version?: string;
}
export interface TraderChange {
  change: 'traders' | 'files' | 'stock' | 'cycle';
  traderId?: string;
}

const states = new Map<string, TraderAvailability>();
const listeners = new Set<(serverId: string, change?: TraderChange) => void>();
const unavailable: TraderAvailability = { status: 'unavailable' };

export function traderAvailability(serverId: string): TraderAvailability {
  return states.get(serverId) ?? unavailable;
}

export function subscribeTraderChanges(listener: (serverId: string, change?: TraderChange) => void) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

function publish(serverId: string, change?: TraderChange) {
  for (const listener of listeners) listener(serverId, change);
}

/** Reset on connection replacement, disconnection or feature withdrawal. */
export function resetTraderAvailability(serverId: string, unsupported = false) {
  if (unsupported && !states.get(serverId)?.version) states.set(serverId, { status: 'unsupported' });
  else if (unsupported) states.set(serverId, { status: 'unavailable', version: states.get(serverId)?.version });
  else states.delete(serverId);
  publish(serverId);
}

/** Only called after the connector authenticates the socket, feature and sequence. */
export function receiveTraderEvent(serverId: string, data: unknown) {
  if (!data || typeof data !== 'object' || Array.isArray(data)) {
    resetTraderAvailability(serverId);
    return;
  }
  const { status, version, change, traderId } = data as Record<string, unknown>;
  if ((status !== 'enabled' && status !== 'disabled' && status !== 'unavailable') ||
      typeof version !== 'string' || !version || version.length > 200) {
    resetTraderAvailability(serverId);
    return;
  }
  const previous = traderAvailability(serverId);
  if (previous.status !== status || previous.version !== version) {
    states.set(serverId, { status, version });
    publish(serverId);
  }
  if (status !== 'enabled' || (change !== 'traders' && change !== 'files' && change !== 'stock' && change !== 'cycle')) return;
  publish(serverId, { change, ...(typeof traderId === 'string' && traderId.length <= 200 ? { traderId } : {}) });
}
