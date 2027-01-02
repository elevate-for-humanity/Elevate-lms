import { createClient } from '@/lib/supabase/server';
import { NextResponse } from 'next/server';
import { parseBody } from '@/lib/api-helpers';
import { applyRateLimit } from '@/lib/api/withRateLimit';
import { withApiAudit } from '@/lib/audit/withApiAudit';
import { getVerifiedUser } from '@/lib/auth/resolve-session';
export const runtime = 'nodejs';
export const maxDuration = 60;

export const dynamic = 'force-dynamic';

async function _GET(request: Request) {
  try {
    const rateLimited = await applyRateLimit(request, 'api');
    if (rateLimited) return rateLimited;

    const supabase = await createClient();

    const verifiedSession2 = await getVerifiedUser(supabase);
    if (verifiedSession2.status === 'verification_unavailable') {
      return NextResponse.json(
        {
          error: 'AUTH_PROVIDER_UNAVAILABLE',
          message: 'Authentication verification is temporarily unavailable. Retry shortly.',
        },
        { status: 503, headers: { 'Retry-After': '30' } },
      );
    }
    const user = verifiedSession2.user;

    if (!user) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }

    // Get all training modules. The canonical staff training catalog is
    // staff_training_modules: staff_training_progress.module_id has a
    // foreign key to it. The legacy `training_modules` table is an empty
    // dead store (0 rows, no title/order columns), so reading it made this
    // endpoint return zero modules forever.
    const { data: modules, error: modulesError } = await supabase
      .from('staff_training_modules')
      .select('*')
      .eq('is_active', true)
      .order('order_index', { ascending: true, nullsFirst: false })
      .order('created_at', { ascending: true });

    if (modulesError) {
      return NextResponse.json({ error: 'Failed to fetch modules' }, { status: 500 });
    }

    // Get user's progress
    const { data: progress, error: progressError } = await supabase
      .from('staff_training_progress')
      .select('*')
      .eq('user_id', user.id);

    if (progressError) {
      return NextResponse.json({ error: 'Failed to fetch progress' }, { status: 500 });
    }

    // Combine modules with progress
    const modulesWithProgress = modules?.map((module) => {
      const userProgress = progress?.find((p) => p.module_id === module.id);
      return {
        ...module,
        progress: userProgress || null,
      };
    });

    return NextResponse.json({
      modules: modulesWithProgress,
      totalModules: modules?.length || 0,
      completedModules: progress?.filter((p) => p.completed_at).length || 0,
    });
  } catch (error) {
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
  }
}

async function _POST(request: Request) {
  try {
    const rateLimited = await applyRateLimit(request, 'api');
    if (rateLimited) return rateLimited;

    const supabase = await createClient();

    const verifiedSession = await getVerifiedUser(supabase);
    if (verifiedSession.status === 'verification_unavailable') {
      return NextResponse.json(
        {
          error: 'AUTH_PROVIDER_UNAVAILABLE',
          message: 'Authentication verification is temporarily unavailable. Retry shortly.',
        },
        { status: 503, headers: { 'Retry-After': '30' } },
      );
    }
    const user = verifiedSession.user;

    if (!user) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }

    const body = await parseBody<Record<string, any>>(request);
    const { module_id, quiz_score } = body;

    if (!module_id) {
      return NextResponse.json({ error: 'module_id is required' }, { status: 400 });
    }

    // Check if module exists in the canonical staff training catalog
    // (staff_training_modules — the table staff_training_progress.module_id
    // references). Looking the id up in the dead `training_modules` store
    // 404'd every real module and the progress upsert then violated the FK.
    const { data: module, error: moduleError } = await supabase
      .from('staff_training_modules')
      .select('*')
      .eq('id', module_id)
      .maybeSingle();

    if (moduleError || !module) {
      return NextResponse.json({ error: 'Module not found' }, { status: 404 });
    }

    // Upsert progress
    const { data: progress, error: progressError } = await supabase
      .from('staff_training_progress')
      .upsert(
        {
          user_id: user.id,
          module_id,
          completed_at: new Date().toISOString(),
          quiz_score: quiz_score || null,
          certification_date: quiz_score && quiz_score >= 80 ? new Date().toISOString() : null,
          updated_at: new Date().toISOString(),
        },
        {
          onConflict: 'user_id,module_id',
        },
      )
      .select()
      .maybeSingle();

    if (progressError) {
      return NextResponse.json({ error: 'Failed to fetch progress' }, { status: 500 });
    }

    return NextResponse.json({
      success: true,
      progress,
      certified: quiz_score && quiz_score >= 80,
    });
  } catch (error) {
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
  }
}
export const GET = withApiAudit('/api/staff/training', _GET);
export const POST = withApiAudit('/api/staff/training', _POST);
