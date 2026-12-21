import { createClient } from '@/lib/supabase/server';
import { getVerifiedUser } from '@/lib/auth/resolve-session';
import { taxJson } from './response';

/**
 * Shared auth + ownership gate for self-file tax workspace routes.
 * Every route must prove: verified session, and the return belongs to
 * that user as a self_file return. Returns either the context or a
 * ready-to-send error response.
 */
export async function requireOwnedTaxReturn(returnId: unknown) {
  if (typeof returnId !== 'string' || !returnId.trim()) {
    return { error: taxJson({ error: 'returnId is required' }, { status: 400 }) } as const;
  }
  const supabase = await createClient();
  const verified = await getVerifiedUser(supabase);
  if (verified.status === 'verification_unavailable') {
    return {
      error: taxJson(
        {
          error: 'AUTH_PROVIDER_UNAVAILABLE',
          message: 'Authentication verification is temporarily unavailable. Retry shortly.',
        },
        { status: 503, headers: { 'Retry-After': '30' } },
      ),
    } as const;
  }
  const user = verified.user;
  if (!user) return { error: taxJson({ error: 'Unauthorized' }, { status: 401 }) } as const;
  const { data: taxReturn, error } = await supabase
    .from('tax_returns')
    .select('id,tax_year,filing_status,status,return_json,updated_at')
    .eq('id', returnId)
    .eq('created_by_user_id', user.id)
    .eq('service_type', 'self_file')
    .maybeSingle();
  if (error) {
    return { error: taxJson({ error: 'Unable to load return' }, { status: 500 }) } as const;
  }
  if (!taxReturn) {
    return { error: taxJson({ error: 'Return not found' }, { status: 404 }) } as const;
  }
  return { supabase, user, taxReturn } as const;
}

/** Append an audit event. Best-effort: never blocks the taxpayer action,
 * but failures are logged so a missing audit trail is visible. */
export async function recordTaxReturnEvent(
  supabase: Awaited<ReturnType<typeof createClient>>,
  event: {
    returnId: string;
    userId: string;
    eventType: string;
    detail?: Record<string, unknown>;
  },
) {
  const { error } = await supabase.from('tax_return_events').insert({
    tax_return_id: event.returnId,
    user_id: event.userId,
    event_type: event.eventType,
    detail: event.detail ?? {},
  });
  if (error) {
    console.error('[tax] audit event failed', { eventType: event.eventType, code: error.code });
  }
}
