import { readFile } from 'node:fs/promises';
import { writePrivateQaState } from './write-private-state.mjs';

// Record an attempt before starting its child. An absent child checkpoint
// is never proof of cleanup for an attempted shop.
export function crossShopCleanupOrder(journal, runId) {
  if (!runId || journal?.runId !== runId ||
      !Array.isArray(journal.started) || journal.started.length > 2 ||
      !journal.started.every((index, position) => index === position)) {
    throw new Error('Invalid exact-run cross-shop provisioning journal');
  }
  return [...journal.started].reverse();
}

export async function initializeCrossShopJournal(path, runId) {
  try {
    await readFile(path, 'utf8');
    throw new Error('Existing cross-shop provisioning journal requires reconciliation');
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
  }
  const journal = { runId, started: [] };
  crossShopCleanupOrder(journal, runId);
  await writePrivateQaState(path, journal);
  return journal;
}

export async function markCrossShopStarted(path, journal, runId, index) {
  crossShopCleanupOrder(journal, runId);
  if (index !== journal.started.length || index > 1) {
    throw new Error('Unexpected cross-shop provisioning sequence');
  }
  const next = { runId, started: [...journal.started, index] };
  await writePrivateQaState(path, next);
  return next;
}

export async function readCrossShopCleanupOrder(path, runId) {
  const journal = JSON.parse(await readFile(path, 'utf8'));
  return crossShopCleanupOrder(journal, runId);
}
