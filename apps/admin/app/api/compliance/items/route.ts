import { NextRequest, NextResponse } from 'next/server';
import { apiRequireAdmin } from '@/lib/admin/guards';
import { requireAdminClient } from '@/lib/supabase/admin';
import { applyRateLimit } from '@/lib/api/withRateLimit';
import { safeInternalError } from '@/lib/api/safe-error';
import { logger } from '@/lib/logger';
import { attachComplianceEvidence } from '@/lib/admin/compliance-items';
import { canResolveZoraCorrection } from '@/lib/ai/write-capabilities';
import { recordComplianceEvent } from '@/lib/ai/compliance-ledger';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(request: NextRequest) {
  const rateLimited = await applyRateLimit(request, 'api');
  if (rateLimited) return rateLimited;
  const auth = await apiRequireAdmin(request);
  if (auth.error) return auth.error;

  try {
    const db = await requireAdminClient();
    const { data: items, error: itemsError } = await db
      .from('compliance_items')
      .select('id,title,category,status,description,last_reviewed_at')
      .order('category', { ascending: true })
      .order('title', { ascending: true });

    if (itemsError) {
      logger.error('[admin/api/compliance/items] items query failed', itemsError);
      return safeInternalError(itemsError, 'Failed to load compliance items');
    }

    const itemIds = (items ?? []).map((item) => item.id);
    let evidence: { id: string; item_id: string; file_url: string; file_name: string; created_at: string }[] = [];

    if (itemIds.length > 0) {
      const { data, error: evidenceError } = await db
        .from('compliance_evidence')
        .select('id,item_id,file_url,file_name,created_at')
        .in('item_id', itemIds)
        .order('created_at', { ascending: false });
      if (evidenceError) {
        logger.error('[admin/api/compliance/items] evidence query failed', evidenceError);
        return safeInternalError(evidenceError, 'Failed to load compliance evidence');
      }
      evidence = data ?? [];
    }

    return NextResponse.json({ items: attachComplianceEvidence(items ?? [], evidence) });
  } catch (err) {
    logger.error('[admin/api/compliance/items] error', err);
    return safeInternalError(err, 'Failed to load compliance items');
  }
}

export async function POST(request: NextRequest) {
  const rateLimited = await applyRateLimit(request, 'api');
  if (rateLimited) return rateLimited;
  const auth = await apiRequireAdmin(request);
  if (auth.error) return auth.error;

  const kind = new URL(request.url).searchParams.get('kind');
  const categories: Record<string, string> = {
    finding: 'zora_finding',
    remediation: 'zora_remediation',
    release_hold: 'zora_release_hold',
  };
  if (!kind || !categories[kind] || request.headers.get('x-elevate-ai-agent') !== 'ZORA') {
    return NextResponse.json({ error: 'A registered ZORA compliance action is required.' }, { status: 403 });
  }

  const idempotencyKey = request.headers.get('idempotency-key');
  if (!idempotencyKey) {
    return NextResponse.json({ error: 'Idempotency-Key is required for compliance writes.' }, { status: 400 });
  }
  const parsedBody = await request.json().catch(() => ({}));
  const body = parsedBody && typeof parsedBody === 'object' && !Array.isArray(parsedBody)
    ? parsedBody as Record<string, unknown>
    : {};
  const title = typeof body.title === 'string' ? body.title.trim() : '';
  const description = typeof body.description === 'string' ? body.description.trim() : '';
  if (title.length < 3 || title.length > 200 || description.length < 10 || description.length > 5000) {
    return NextResponse.json({ error: 'A 3-200 character title and 10-5000 character description are required.' }, { status: 400 });
  }

  try {
    const db = await requireAdminClient();
    const operation = `ai-compliance-item-create:${kind}`;
    const { data: prior, error: lookupError } = await db
      .from('idempotency_keys')
      .select('result')
      .eq('user_id', auth.user.id)
      .eq('operation', operation)
      .eq('idempotency_key', idempotencyKey)
      .maybeSingle();
    if (lookupError) return safeInternalError(lookupError, 'Failed to check compliance write identity');
    if (prior) {
      if (prior.result) return NextResponse.json(prior.result, { status: 200 });
      return NextResponse.json({ error: 'Compliance write with this idempotency key is already in progress.' }, { status: 409 });
    }

    const { error: reserveError } = await db.from('idempotency_keys').insert({
      user_id: auth.user.id,
      operation,
      idempotency_key: idempotencyKey,
      result: null,
    });
    if (reserveError) {
      if (reserveError.code === '23505') {
        return NextResponse.json({ error: 'Compliance write with this idempotency key is already in progress.' }, { status: 409 });
      }
      return safeInternalError(reserveError, 'Failed to reserve compliance write identity');
    }

    const { data: item, error: insertError } = await db
      .from('compliance_items')
      .insert({
        title,
        description,
        category: categories[kind],
        status: kind === 'release_hold' ? 'non_compliant' : 'pending',
      })
      .select('id,title,category,status,description')
      .single();
    if (insertError) {
      await db.from('idempotency_keys').delete().eq('user_id', auth.user.id).eq('operation', operation).eq('idempotency_key', idempotencyKey);
      logger.error('[admin/api/compliance/items POST] insert failed', insertError);
      return safeInternalError(insertError, 'Failed to create compliance item');
    }

    // ZORA's verdict home: every ZORA compliance action is recorded
    // in the compliance ledger (compliance_events) with her
    // attribution. If the ledger write fails, the item creation is
    // compensated (item + idempotency reservation removed) so a
    // success response always means the ledger row exists.
    try {
      const ledgerActions: Record<string, { action: string; verdict: string; tool: string }> = {
        finding: { action: 'zora.finding_created', verdict: 'finding', tool: 'compliance.findings.create' },
        remediation: { action: 'zora.remediation_created', verdict: 'remediation', tool: 'compliance.remediation.create' },
        release_hold: { action: 'zora.release_hold_created', verdict: 'release_hold', tool: 'compliance.release-hold.create' },
      };
      const source = (body as Record<string, unknown>).source;
      await recordComplianceEvent(db, {
        agentType: 'ZORA',
        action: ledgerActions[kind].action,
        userId: auth.user.id,
        complianceItemId: item.id,
        verdict: ledgerActions[kind].verdict,
        details: {
          tool: ledgerActions[kind].tool,
          title,
          correlation_id: request.headers.get('x-correlation-id'),
          ...(source && typeof source === 'object' && !Array.isArray(source) ? { source } : {}),
        },
      });
    } catch (ledgerError) {
      await db.from('compliance_items').delete().eq('id', item.id);
      await db.from('idempotency_keys').delete().eq('user_id', auth.user.id).eq('operation', operation).eq('idempotency_key', idempotencyKey);
      logger.error('[admin/api/compliance/items POST] compliance ledger write failed; item creation compensated', ledgerError);
      return safeInternalError(ledgerError, 'Failed to record compliance action in the ledger');
    }

    const result = { success: true, item };
    const { error: resultError } = await db
      .from('idempotency_keys')
      .update({ result })
      .eq('user_id', auth.user.id)
      .eq('operation', operation)
      .eq('idempotency_key', idempotencyKey);
    if (resultError) logger.error('[admin/api/compliance/items POST] idempotency receipt update failed', resultError);
    return NextResponse.json(result, { status: 201 });
  } catch (err) {
    logger.error('[admin/api/compliance/items POST] error', err);
    return safeInternalError(err, 'Failed to create compliance item');
  }
}

export async function PATCH(request: NextRequest) {
  const rateLimited = await applyRateLimit(request, 'api');
  if (rateLimited) return rateLimited;
  const auth = await apiRequireAdmin(request);
  if (auth.error) return auth.error;

  try {
    const db = await requireAdminClient();
    const parsedBody = await request.json().catch(() => ({}));
    const body = parsedBody && typeof parsedBody === 'object' && !Array.isArray(parsedBody)
      ? parsedBody as Record<string, unknown>
      : {};
    const { id, status, verification } = body;
    const allowedStatuses = new Set(['compliant', 'non_compliant', 'pending', 'not_applicable']);
    if (typeof id !== 'string' || !id || typeof status !== 'string' || !allowedStatuses.has(status)) {
      return NextResponse.json({ error: 'id and status required' }, { status: 400 });
    }

    const { data: item, error: itemError } = await db
      .from('compliance_items')
      .select('id,category,status,last_reviewed_at')
      .eq('id', id)
      .maybeSingle();
    if (itemError) return safeInternalError(itemError, 'Failed to verify compliance item authorship');
    if (!item) return NextResponse.json({ error: 'Compliance item not found.' }, { status: 404 });

    if (status === 'compliant') {
      if (typeof item.category === 'string' && item.category.startsWith('zora_')) {
        const agent = request.headers.get('x-elevate-ai-agent') ?? 'HUMAN';
        const verificationRecord = verification && typeof verification === 'object' && !Array.isArray(verification)
          ? verification as { correctionId?: string; verifiedBy?: string; status?: string }
          : undefined;
        const expectedVerifier = agent === 'HUMAN' ? auth.user.id : agent;
        if (verificationRecord?.verifiedBy !== expectedVerifier) {
          return NextResponse.json({ error: 'The authenticated independent verifier must match the verification receipt.', code: 'ZORA_VERIFIER_IDENTITY_MISMATCH' }, { status: 403 });
        }
        const decision = canResolveZoraCorrection({
          agent,
          correction: { id: String(item.id), createdBy: 'ZORA' },
          verification: verificationRecord,
        });
        if (!decision.allowed) {
          return NextResponse.json({ error: decision.reason, code: decision.code }, { status: 403 });
        }
      }
    }

    const { error } = await db
      .from('compliance_items')
      .update({ status, last_reviewed_at: new Date().toISOString() })
      .eq('id', id);
    if (error) {
      logger.error('[admin/api/compliance/items PATCH] update failed', error);
      return safeInternalError(error, 'Failed to update compliance item');
    }

    // Ledger: corrections and status changes are recorded in
    // compliance_events with the acting agent's attribution. A ledger
    // failure reverts the item update, so the checklist never shows a
    // change the ledger cannot prove.
    try {
      const agentHeader = request.headers.get('x-elevate-ai-agent');
      const isZora = agentHeader === 'ZORA';
      await recordComplianceEvent(db, {
        agentType: isZora ? 'ZORA' : 'HUMAN',
        action: isZora ? 'zora.correction_applied' : 'compliance.item_updated',
        userId: auth.user.id,
        complianceItemId: id,
        verdict: isZora ? 'correction' : null,
        details: {
          tool: isZora ? 'compliance.items.correct' : null,
          from_status: item.status,
          to_status: status,
          correlation_id: request.headers.get('x-correlation-id'),
        },
      });
    } catch (ledgerError) {
      await db
        .from('compliance_items')
        .update({ status: item.status, last_reviewed_at: item.last_reviewed_at })
        .eq('id', id);
      logger.error('[admin/api/compliance/items PATCH] compliance ledger write failed; item update reverted', ledgerError);
      return safeInternalError(ledgerError, 'Failed to record compliance update in the ledger');
    }
    return NextResponse.json({ success: true });
  } catch (err) {
    logger.error('[admin/api/compliance/items PATCH] error', err);
    return safeInternalError(err, 'Failed to update compliance item');
  }
}
