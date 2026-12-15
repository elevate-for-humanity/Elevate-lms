/**
 * Expert (preparer) dashboard overview for professional returns.
 *
 * Pure derivation from the preparation worklist: every professional return is
 * placed in exactly one stage, and returns or clients that need the expert's
 * attention are surfaced with a plain-language reason. No return is ever
 * described as filed, transmitted, or accepted here — those are separate
 * verified events outside preparation.
 */

export type ExpertReturnStage =
  | 'intake'
  | 'collecting_documents'
  | 'in_preparation'
  | 'in_review'
  | 'completed'
  | 'other';

export const EXPERT_STAGE_LABELS: Record<ExpertReturnStage, string> = {
  intake: 'Intake',
  collecting_documents: 'Collecting documents',
  in_preparation: 'In preparation',
  in_review: 'In review',
  completed: 'Completed',
  other: 'Other status',
};

export type ExpertOverviewReturn = {
  id: string;
  client_id: string;
  status: string;
  updated_at: string;
  /** Number of W-2 worksheets saved on the return; 0 means no W-2 entered yet. */
  w2Count: number;
};

export type ExpertOverviewClient = {
  id: string;
};

export type ExpertAttentionReason =
  | 'no_documents_yet'
  | 'waiting_review'
  | 'stale'
  | 'no_return_started';

export type ExpertAttentionItem = {
  returnId: string | null;
  clientId: string;
  reason: ExpertAttentionReason;
  detail: string;
};

export type ExpertOverview = {
  stageCounts: Record<ExpertReturnStage, number>;
  attention: ExpertAttentionItem[];
  totals: { clients: number; returns: number; needsAttention: number };
};

/** A non-completed return with no saved activity for this many days is stale. */
export const EXPERT_STALE_DAYS = 7;

const DAY_MS = 24 * 60 * 60 * 1000;

export function expertReturnStage(r: Pick<ExpertOverviewReturn, 'status' | 'w2Count'>): ExpertReturnStage {
  switch (r.status) {
    case 'draft':
      return 'intake';
    case 'in_progress':
      return r.w2Count > 0 ? 'in_preparation' : 'collecting_documents';
    case 'in_review':
      return 'in_review';
    case 'completed':
      return 'completed';
    default:
      return 'other';
  }
}

export function w2CountFromReturnJson(returnJson: unknown): number {
  if (!returnJson || typeof returnJson !== 'object') return 0;
  const worksheet = (returnJson as { officeWorksheet?: unknown }).officeWorksheet;
  if (!worksheet || typeof worksheet !== 'object') return 0;
  const w2 = (worksheet as { w2?: unknown }).w2;
  return Array.isArray(w2) ? w2.length : 0;
}

export function buildExpertOverview(
  returns: ExpertOverviewReturn[],
  clients: ExpertOverviewClient[],
  now: Date,
): ExpertOverview {
  const stageCounts: Record<ExpertReturnStage, number> = {
    intake: 0,
    collecting_documents: 0,
    in_preparation: 0,
    in_review: 0,
    completed: 0,
    other: 0,
  };
  const attention: ExpertAttentionItem[] = [];
  const clientsWithReturns = new Set<string>();

  for (const r of returns) {
    clientsWithReturns.add(r.client_id);
    const stage = expertReturnStage(r);
    stageCounts[stage] += 1;

    if (stage === 'collecting_documents') {
      attention.push({
        returnId: r.id,
        clientId: r.client_id,
        reason: 'no_documents_yet',
        detail: 'No W-2 entered yet — waiting on the client’s documents.',
      });
    }
    if (stage === 'in_review') {
      attention.push({
        returnId: r.id,
        clientId: r.client_id,
        reason: 'waiting_review',
        detail: 'Saved to the review queue — ready for a reviewer to check it.',
      });
    }
    if (stage !== 'completed') {
      const updated = Date.parse(r.updated_at);
      if (Number.isFinite(updated)) {
        const idleDays = Math.floor((now.getTime() - updated) / DAY_MS);
        if (idleDays >= EXPERT_STALE_DAYS) {
          attention.push({
            returnId: r.id,
            clientId: r.client_id,
            reason: 'stale',
            detail: `No saved activity in ${idleDays} days.`,
          });
        }
      }
    }
  }

  for (const c of clients) {
    if (!clientsWithReturns.has(c.id)) {
      attention.push({
        returnId: null,
        clientId: c.id,
        reason: 'no_return_started',
        detail: 'Client is in the directory but no return has been started.',
      });
    }
  }

  return {
    stageCounts,
    attention,
    totals: { clients: clients.length, returns: returns.length, needsAttention: attention.length },
  };
}
