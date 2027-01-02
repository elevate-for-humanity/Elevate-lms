import 'server-only';

import type { SupabaseClient } from '@supabase/supabase-js';
import { aiChat } from './ai-service';
import { formatWebResults, searchWebForParis, type ParisWebResult } from './paris-web-search';
import {
  INTERNAL_USAGE_UNATTACHED_NOTICE,
  checkInternalUsage,
  recordInternalUsageEvent,
  validateInternalWorkObject,
  type InternalWorkObject,
} from './internal-usage';
import { usageFromChatResult } from './paid-inference-gateway';

/**
 * The virtual-assistant lookup door (owner addition, Dec 29, 2026,
 * 12:03 AM ET): the one sanctioned way an internal person reaches
 * OUTSIDE information for system work. It mirrors the product's
 * Browser-tier discipline — scoped, metered, recorded — instead of
 * inventing a second system:
 *
 * 1. The person files the lookup against a work object, with the
 *    purpose stated (what they need and what it is for). No work
 *    object, no purpose, no lookup — the refusal is recorded.
 * 2. The assistant performs the lookup as a bounded task: search,
 *    fetch, summarize. The person never holds a raw browsing
 *    session and never writes a raw model prompt.
 * 3. The query, the sources, and the result are logged on the
 *    internal-usage ledger, attached to the work object — the
 *    result lands in the system record, not in a scratch space.
 * 4. The lookup counts against the person's internal quota
 *    (lib/ai/internal-usage.ts), enforced before any search runs.
 *
 * The summarization call is part of this same bound task: it runs
 * on the owned engine with the lookup's own work object and is
 * metered into the same event — it is not a separate, unbound
 * model call. When the owned engine is unavailable the door still
 * answers honestly with the sourced results themselves.
 */

export const INTERNAL_LOOKUP_PURPOSE_REQUIRED_NOTICE =
  'State what you need and what it is for, attached to the record you are working on. The virtual assistant runs the lookup for that work — it is not available for unattached browsing.';

export type InternalLookupResult =
  | {
      ok: true;
      answer: string;
      sources: { title: string; url: string }[];
      summarized: boolean;
    }
  | { ok: false; reason: 'refused_unattached' | 'quota_exceeded'; notice: string };

export async function performInternalLookup(
  db: SupabaseClient<any>,
  input: {
    actorId: string;
    workObject?: unknown;
    purpose?: string | null;
    query?: string | null;
  },
): Promise<InternalLookupResult> {
  const workObject: InternalWorkObject | null = validateInternalWorkObject(input.workObject);
  const purpose = (input.purpose ?? '').trim();
  const query = (input.query ?? '').trim();

  if (!workObject || !purpose || !query) {
    await recordInternalUsageEvent(db, {
      actorId: input.actorId,
      workObject,
      operation: 'internal_lookup',
      decision: 'lookup_refused',
      detail: {
        purpose: purpose || null,
        query: query || null,
        missing: {
          workObject: !workObject,
          purpose: !purpose,
          query: !query,
        },
      },
    });
    return {
      ok: false,
      reason: 'refused_unattached',
      notice: !workObject ? INTERNAL_USAGE_UNATTACHED_NOTICE : INTERNAL_LOOKUP_PURPOSE_REQUIRED_NOTICE,
    };
  }

  // Quota + binding enforcement (binding already proven above; the
  // check applies the person's daily allowance and records a hit).
  const gate = await checkInternalUsage(db, {
    actorId: input.actorId,
    workObject,
    operation: 'internal_lookup',
  });
  if (gate.allowed === false) {
    return { ok: false, reason: gate.reason, notice: gate.notice };
  }

  const results: ParisWebResult[] = await searchWebForParis(query);
  const sources = results.map((result) => ({ title: result.title, url: result.url }));
  const formatted = formatWebResults(results);

  let answer = formatted
    ? `Sources found for "${query}":\n\n${formatted}`
    : `No sources were found for "${query}".`;
  let summarized = false;
  let usage = null;
  try {
    const result = await aiChat({
      providerPolicy: 'owned-only',
      actorId: input.actorId,
      messages: [
        {
          role: 'system',
          content:
            'You are the platform\'s internal virtual assistant performing one bounded lookup for a staff member\'s system work. Answer only from the sources provided, state plainly what they do and do not establish, and cite source numbers. Do not invent facts beyond the sources.',
        },
        {
          role: 'user',
          content: `Purpose: ${purpose}\n\nLookup: ${query}\n\nSources:\n${formatted || '(no sources found)'}`,
        },
      ],
      temperature: 0.2,
      maxTokens: 900,
    });
    if (result.content?.trim()) {
      answer = result.content.trim();
      summarized = true;
      usage = usageFromChatResult(result);
    }
  } catch {
    // The owned engine is unavailable: the sourced results are the
    // answer, honestly labeled unsummarized.
  }

  // The result lands attached to the work object in the system
  // record — this event row is that record, readable in the
  // owner's per-person usage view.
  await recordInternalUsageEvent(db, {
    actorId: input.actorId,
    workObject,
    operation: 'internal_lookup',
    decision: 'lookup_completed',
    usage,
    detail: { purpose, query, sources, result: answer, summarized },
  });

  return { ok: true, answer, sources, summarized };
}
