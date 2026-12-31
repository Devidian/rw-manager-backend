const operations = {
  getTraderList: [],
  getTraderDetails: ['id'],
  updateTraderName: ['id', 'revision', 'name'],
  updateTraderFile: ['id', 'revision', 'file'],
  updateTraderOffer: ['id', 'revision', 'offerId', 'stock'],
  updateTraderClothing: ['id', 'revision', 'complete', 'clothing'],
  triggerTraderCycle: ['id'],
  triggerAllTraderCycle: [],
  getOfferFileList: [],
  getIngredientPrices: ['items', 'includeSystem'],
  getOfferFileContent: ['file'],
  createNewOfferFile: ['file', 'content'],
  duplicateOfferFile: ['file', 'source'],
  updateOfferFile: ['file', 'revision', 'content'],
  validateOfferFile: ['content'],
  previewTraderOffer: ['content', 'file'],
  getGameDataVersion: [],
  getAllItems: ['language', 'offset', 'itemType'],
  getAllRecipes: ['language', 'offset'],
} as const;

type Operation = keyof typeof operations;
export interface TraderRequest extends Record<string, unknown> {
  operation: Operation;
  requestId: string;
}

export function isTraderMutation(operation: Operation): boolean {
  return /^(update|trigger|create|duplicate)/.test(operation);
}

function validField(field: string, value: unknown): boolean {
  if (field === 'offset') return Number.isSafeInteger(value) && Number(value) >= 0 && Number(value) <= 99_999_999;
  if (field === 'stock') return Number.isSafeInteger(value) && Number(value) >= 0;
  if (field === 'itemType') return typeof value === 'string' && value.trim().length > 0 && value.length <= 80;
  if (field === 'file' || field === 'source') {
    return typeof value === 'string' && /^[A-Za-z0-9][A-Za-z0-9 ._-]{0,119}\.json$/.test(value) && !value.includes('..');
  }
  if (field === 'items') return Array.isArray(value) && value.length > 0 && value.length <= 256 &&
    value.every(item => typeof item === 'string' && item.length <= 128 && item.trim().length > 0 && !/[\x00-\x1f\x7f-\x9f]/.test(item));
  if (field === 'complete' || field === 'includeSystem') return typeof value === 'boolean';
  if (field === 'language') return value === 'en' || value === 'de';
  if (field === 'clothing') {
    return Array.isArray(value) && value.length <= 64 && value.every(entry =>
      entry && typeof entry === 'object' && !Array.isArray(entry) &&
      Object.keys(entry).every(key => ['slot', 'itemName', 'color'].includes(key)) &&
      typeof entry.slot === 'string' && entry.slot.length <= 100 &&
      (entry.itemName === null || (typeof entry.itemName === 'string' && entry.itemName.length <= 200)) &&
      (entry.color === undefined || Number.isSafeInteger(entry.color)));
  }
  if (field === 'content') return typeof value === 'string';
  return typeof value === 'string' && value.trim().length > 0 && value.length <= 128 && !/[\x00-\x1f\x7f-\x9f]/.test(value);
}

/** Project only explicit operation arguments. The administrator comes from the authenticated session. */
export function validateTraderRequest(body: unknown): TraderRequest | undefined {
  if (!body || typeof body !== 'object' || Array.isArray(body)) return;
  const data = body as Record<string, unknown>;
  if (typeof data.operation !== 'string' || !Object.hasOwn(operations, data.operation) ||
      typeof data.requestId !== 'string' || !/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(data.requestId)) return;
  const operation = data.operation as Operation;
  const fields: readonly string[] = operations[operation];
  if (Object.keys(data).some(key => key !== 'operation' && key !== 'requestId' && !fields.includes(key))) return;
  const result: TraderRequest = { operation, requestId: data.requestId.toLowerCase() };
  for (const field of fields) {
    if (!Object.hasOwn(data, field)) {
      if (field === 'file' && operation === 'previewTraderOffer') continue;
      if (field === 'language') result.language = 'en';
      else if (field === 'offset') result.offset = 0;
      else if (field !== 'itemType' && !(field === 'content' && operation === 'createNewOfferFile')) return;
    } else {
      if (!validField(field, data[field])) return;
      if (operation === 'previewTraderOffer' && field === 'content' &&
          Buffer.byteLength(data[field] as string) > 16 * 1024) return;
      result[field] = data[field];
    }
  }
  return result;
}
