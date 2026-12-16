import { NextRequest, NextResponse } from 'next/server';
import { apiRequireDevStudio } from '@/lib/devstudio/api-auth';
import { applyRateLimit } from '@/lib/api/withRateLimit';
import { requireAdminClient } from '@/lib/supabase/admin';
import { reconcileDeployments } from '@/lib/devstudio/deployment-lifecycle';
import { requireTypedConfirmation } from '@/lib/security/require-confirmation';
import { getGitHubToken } from '@/lib/devstudio/github-token';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(request: NextRequest) {
  const rateLimited = await applyRateLimit(request, 'api');
  if (rateLimited) return rateLimited;

  const auth = await apiRequireDevStudio(request);
  if (auth.error) return auth.error;

  try {
    const db = await requireAdminClient();
    const { data, error } = await db
      .from('ai_deployments')
      .select(
        'id,service,service_name,environment,status,commit_sha,git_sha,build_id,health_check,health_status,health_url,log_summary,started_at,completed_at,created_at,metadata,workflow_run_id,target_sha,verified_at,verification',
      )
      .order('created_at', { ascending: false })
      .limit(100);

    if (error) {
      console.error('[dev-studio/deployments] query failed', error);
      return NextResponse.json(
        { deployments: [], total: 0, status: 'unavailable', warnings: ['Deployment history is temporarily unavailable.'] },
        { status: 503, headers: { 'Cache-Control': 'no-store' } },
      );
    }

    await reconcileDeployments(db, (data ?? []) as any[]);
    const deployments = (data ?? []).map((row) => ({
      ...row,
      service: row.service_name ?? row.service ?? 'unknown',
      commit_sha: row.git_sha ?? row.commit_sha ?? null,
      started_at: row.started_at ?? row.created_at,
    }));

    return NextResponse.json(
      { deployments, total: deployments.length, status: 'healthy', warnings: [] },
      { headers: { 'Cache-Control': 'no-store' } },
    );
  } catch (error) {
    console.error('[dev-studio/deployments] initialization failed', error);
    return NextResponse.json(
      { deployments: [], total: 0, status: 'unavailable', warnings: ['Deployment storage is temporarily unavailable.'] },
      { status: 503, headers: { 'Cache-Control': 'no-store' } },
    );
  }
}



/**
 * POST {action:'verify'} reconciles open rows against workflow runs and the
 * live /api/version. POST {action:'rollback', service, confirmation}
 * redeploys the previous verified SHA's image through the same Google
 * deployment workflow the Services panel uses, recorded as a new row whose
 * lifecycle must verify live before it counts as rolled back.
 */
export async function POST(request: NextRequest) {
  const rateLimited = await applyRateLimit(request, 'strict');
  if (rateLimited) return rateLimited;
  const auth = await apiRequireDevStudio(request);
  if (auth.error) return auth.error;
  const body = await request.json().catch(() => ({}));
  const db = await requireAdminClient();

  if (body.action === 'verify') {
    const { data, error } = await db
      .from('ai_deployments')
      .select('*')
      .in('status', ['pending', 'building', 'deploying'])
      .order('started_at', { ascending: false })
      .limit(20);
    if (error) return NextResponse.json({ error: 'Deployment storage unavailable' }, { status: 503 });
    const rows = await reconcileDeployments(db, data ?? []);
    return NextResponse.json({
      verified: rows.map((row: any) => ({ id: row.id, service: row.service, status: row.status })),
    });
  }

  if (body.action === 'rollback') {
    const confirmation = requireTypedConfirmation(body.confirmation, 'deploy_autopilot');
    if (!confirmation.ok)
      return NextResponse.json(
        { error: 'Rollback requires typed confirmation.', requiredConfirmation: confirmation.required },
        { status: 409 },
      );
    const service = String(body.service ?? '');
    if (!['admin', 'lms', 'marketing', 'store'].includes(service))
      return NextResponse.json({ error: 'Unsupported service' }, { status: 400 });
    const { data: previous } = await db
      .from('ai_deployments')
      .select('id,commit_sha,target_sha,completed_at')
      .eq('service', service)
      .eq('status', 'success')
      .not('commit_sha', 'is', null)
      .order('completed_at', { ascending: false })
      .limit(2);
    // Roll back to the verified SHA before the current one when known.
    const target = previous?.[1] ?? previous?.[0];
    const imageSha = target?.commit_sha;
    if (!imageSha || !/^[a-f0-9]{40}$/.test(imageSha))
      return NextResponse.json(
        { error: 'No previous verified deployment exists to roll back to.' },
        { status: 409 },
      );
    const token = await getGitHubToken();
    if (!token)
      return NextResponse.json({ error: 'GitHub deployment credentials are not configured' }, { status: 503 });
    const { data: row, error: insertError } = await db
      .from('ai_deployments')
      .insert({
        service,
        environment: 'production',
        status: 'deploying',
        commit_sha: null,
        target_sha: imageSha,
        triggered_by: auth.id,
      })
      .select()
      .single();
    if (insertError)
      return NextResponse.json({ error: 'Rollback record could not be created' }, { status: 500 });
    const response = await fetch(
      'https://api.github.com/repos/elevate-for-humanity/Elevate-lms/actions/workflows/deploy-google-repaired.yml/dispatches',
      {
        method: 'POST',
        signal: AbortSignal.timeout(15000),
        headers: {
          Authorization: `Bearer ${token}`,
          Accept: 'application/vnd.github+json',
          'X-GitHub-Api-Version': '2022-11-28',
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ ref: 'main', inputs: { component: service, image_sha: imageSha } }),
      },
    );
    if (!response.ok) {
      await db.from('ai_deployments')
        .update({ status: 'failed', completed_at: new Date().toISOString() })
        .eq('id', row.id);
      return NextResponse.json(
        { error: `Rollback dispatch failed (GitHub HTTP ${response.status})` },
        { status: 502 },
      );
    }
    return NextResponse.json(
      { rollback: { id: row.id, service, targetSha: imageSha, status: 'deploying' }, verifiedLive: false },
      { status: 202 },
    );
  }

  return NextResponse.json({ error: 'Choose verify or rollback' }, { status: 400 });
}
