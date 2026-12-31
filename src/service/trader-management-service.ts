import { randomUUID } from 'node:crypto';
import { GameConnectorRequestError, requestGameConnector } from './game-connector-websocket-service.js';
import { getTraderDefinitions } from './game-definition-cache-service.js';
import { traderAvailability, traderFeature } from './trader-availability-service.js';
import { isTraderMutation, type TraderRequest } from '../validator/trader-request-validator.js';
import { defaultLogger } from '../utils/logger.js';

const active = new Map<string, number>();
const mutating = new Set<string>();

export async function manageTrader(serverId: string, adminId: string, request: TraderRequest) {
  const state = traderAvailability(serverId);
  if (state.status !== 'enabled') throw new GameConnectorRequestError(state.status);
  const mutation = isTraderMutation(request.operation);
  const count = active.get(serverId) ?? 0;
  if (count >= 8 || (mutation && mutating.has(serverId))) throw new GameConnectorRequestError('busy');
  active.set(serverId, count + 1);
  if (mutation) mutating.add(serverId);
  let outcome = 'outcome_uncertain';
  const call = async (data: TraderRequest) => {
    if (state !== traderAvailability(serverId)) throw new GameConnectorRequestError('unavailable');
    const result = await requestGameConnector(serverId, traderFeature, { ...data, adminId });
    if (state !== traderAvailability(serverId)) {
      throw new GameConnectorRequestError(mutation ? 'outcome_uncertain' : 'unavailable');
    }
    if (!result || typeof result !== 'object' || Array.isArray(result)) throw new GameConnectorRequestError('invalid_response');
    return result as Record<string, unknown>;
  };
  try {
    let result: Record<string, unknown>;
    if (request.operation === 'getAllItems' || request.operation === 'getAllRecipes') {
      // Check the plugin's current setting and version even when a cached page exists.
      const metadata = await call({ operation: 'getGameDataVersion', requestId: randomUUID() });
      if (metadata.error) return metadata;
      if (metadata.version !== state.version) throw new GameConnectorRequestError('definitions_changed');
      result = await getTraderDefinitions(serverId, request, () => call(request));
    } else {
      result = await call(request);
    }
    if (state !== traderAvailability(serverId)) throw new GameConnectorRequestError('unavailable');
    outcome = typeof result.error === 'string' ? result.error :
      Array.isArray(result.results) && result.results.some(row => row?.error) ? 'partial_failure' : 'confirmed';
    return result;
  } catch (error) {
    if (error instanceof GameConnectorRequestError) outcome = error.code;
    throw error;
  } finally {
    const remaining = active.get(serverId)! - 1;
    if (remaining) active.set(serverId, remaining);
    else active.delete(serverId);
    if (mutation) {
      mutating.delete(serverId);
      defaultLogger.log('Trader management', {
        timestamp: new Date().toISOString(), serverId, adminId, operation: request.operation,
        requestId: request.requestId, target: request.id ?? request.file ?? 'all', outcome,
      });
    }
  }
}
