import { createHash } from 'node:crypto';

export function parisExchangeKey(actorId, sessionId, exchangeId) {
  return createHash('sha256')
    .update(JSON.stringify([actorId, sessionId, exchangeId]))
    .digest('hex');
}

export function parisExchangeRowId(key, index) {
  return (
    key.slice(0, 8) +
    '-' +
    key.slice(8, 12) +
    '-8' +
    key.slice(13, 16) +
    '-a' +
    key.slice(17, 20) +
    '-' +
    key.slice(20, 28) +
    index.toString(16).padStart(4, '0')
  );
}

export function parisDocumentFolder(actorId, sessionId) {
  const digest = createHash('sha256')
    .update(JSON.stringify([actorId, sessionId]))
    .digest('hex');
  return 'paris-chat-documents/' + digest;
}
