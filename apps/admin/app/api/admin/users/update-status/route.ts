// Set a user's account status. Called by the student detail page
// (apps/admin/app/students/[id]/page.tsx) via StudentStatusControls.
// Accepts { userId, status: 'active' | 'inactive' | 'suspended' }.
// Requires admin or super_admin. Writes the guard columns the LMS auth
// guards check (suspended / is_active) via resolveProfileAccessUpdate —
// profiles.status alone does not block LMS access.
import { logger } from '@/lib/logger';
import { NextRequest, NextResponse } from 'next/server';
import { requireAdminClient } from '@/lib/supabase/admin';
import { apiRequireRoles } from '@/lib/admin/guards';
import { applyRateLimit } from '@/lib/api/withRateLimit';
import { withApiAudit } from '@/lib/audit/withApiAudit';
import { resolveProfileAccessUpdate } from '@/lib/admin/profile-access';

export const runtime = 'nodejs';

async function _POST(request: NextRequest) {
  try {
    const rateLimited = await applyRateLimit(request, 'strict');
    if (rateLimited) return rateLimited;

    const actor = await apiRequireRoles(request, ['admin', 'super_admin'], { adminOverride: false });
    if (actor.error) return actor.error;

    const { userId, status } = await request.json();

    if (!userId || !status) {
      return NextResponse.json({ error: 'userId and status are required' }, { status: 400 });
    }

    if (!['active', 'inactive', 'suspended'].includes(status)) {
      return NextResponse.json(
        { error: 'status must be active, inactive, or suspended' },
        { status: 400 },
      );
    }

    // Prevent self-deactivation
    if (userId === actor.id && status !== 'active') {
      return NextResponse.json({ error: 'Cannot deactivate your own account' }, { status: 400 });
    }

    const db = await requireAdminClient();
    // profiles.status alone does not block LMS access — no LMS guard reads
    // it. Suspending must also set suspended/is_active, the columns the
    // guards in lib/auth actually check (see lib/admin/profile-access.ts).
    const { error } = await db
      .from('profiles')
      .update({ ...resolveProfileAccessUpdate(status), updated_at: new Date().toISOString() })
      .eq('id', userId);

    if (error) {
      logger.error('update-status error:', error);
      return NextResponse.json({ error: 'Failed to update status' }, { status: 500 });
    }

    return NextResponse.json({ success: true });
  } catch (err) {
    logger.error('update-status handler error:', err);
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
  }
}

export const POST = withApiAudit('/api/admin/users/update-status', _POST);
