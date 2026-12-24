import 'server-only';

import { NextResponse } from 'next/server';
import { requireRole } from '@/lib/auth/require-role';
import { apiRequireRoles } from '@/lib/admin/guards';
import { getHubOperatorDb, loadOperatorGrants, type HubOperatorDatabase } from '@/lib/hub-operator/grants';
import { loadNdaSignature, type NdaSignature } from '@/lib/hub-operator/nda';
import {
  OPERATOR_DASHBOARD_ROLES,
  OPERATOR_GRANT_ADMIN_ROLES,
  isModuleActive,
  visibleModules,
  type OperatorModule,
} from '@/lib/hub-operator/modules';

export interface OperatorContext {
  db: HubOperatorDatabase;
  /** The signed-in caller. */
  callerId: string;
  callerEmail: string | null;
  callerRoles: string[];
  /** The operator whose dashboard is being viewed (== caller unless view-as). */
  operatorId: string;
  operatorName: string;
  operatorEmail: string | null;
  /** True when a grant admin is viewing the operator's dashboard as them. */
  viewAs: boolean;
  isGrantAdmin: boolean;
  grantedKeys: string[];
  visible: OperatorModule[];
  nda: NdaSignature | null;
  ndaSigned: boolean;
}

/**
 * Resolve the dashboard context for a page render.
 *
 * View-as (owner oversight): a grant admin (Elizabeth) may pass
 * ?viewAs=<operator user id> and sees that operator's dashboard exactly as
 * the operator sees it — same grants, same NDA gate, same modules. View-as
 * is render-only in the UI (no mutation controls are rendered), and the
 * API layer never accepts a view-as target: mutations always act as the
 * caller under the caller's own grants.
 */
export async function resolveOperatorContext(
  viewAsParam?: string | null,
): Promise<OperatorContext | null> {
  // requireRole redirects or throws for anyone outside the allowed roles;
  // a resolved AuthResult is authorized by construction.
  const auth = await requireRole([...OPERATOR_DASHBOARD_ROLES]);
  if (!auth.profile) return null;

  const callerRoles = auth.effectiveRoles ?? [];
  const isGrantAdmin = callerRoles.some((role) =>
    (OPERATOR_GRANT_ADMIN_ROLES as readonly string[]).includes(role),
  );

  let operatorId = auth.profile.id;
  let operatorName = auth.profile.full_name ?? auth.profile.email ?? 'Operator';
  let operatorEmail: string | null = auth.profile.email ?? null;
  let viewAs = false;

  if (viewAsParam && isGrantAdmin && viewAsParam !== auth.profile.id) {
    const db = await getHubOperatorDb();
    const { data } = await db
      .from('profiles')
      .select('id, full_name, email')
      .eq('id', viewAsParam)
      .maybeSingle();
    if (data) {
      operatorId = data.id;
      operatorName = data.full_name ?? data.email ?? 'Operator';
      operatorEmail = data.email ?? null;
      viewAs = true;
    }
  }

  const db = await getHubOperatorDb();
  const [grantedKeys, nda] = await Promise.all([
    loadOperatorGrants(db, operatorId),
    loadNdaSignature(db, operatorId),
  ]);

  return {
    db,
    callerId: auth.profile.id,
    callerEmail: auth.profile.email ?? null,
    callerRoles,
    operatorId,
    operatorName,
    operatorEmail,
    viewAs,
    isGrantAdmin,
    grantedKeys,
    visible: visibleModules(grantedKeys),
    nda,
    ndaSigned: nda !== null,
  };
}

/** Page-level module gate: true only when the module is granted AND the NDA gate has cleared. */
export function contextHasActiveModule(ctx: OperatorContext, moduleKey: string): boolean {
  return isModuleActive(ctx.grantedKeys, ctx.ndaSigned, moduleKey);
}

export interface OperatorApiContext {
  db: HubOperatorDatabase;
  userId: string;
  email: string | null;
  roles: string[];
  isGrantAdmin: boolean;
}

/**
 * API guard for operator routes. Role allowlist first (staff/admin/
 * super_admin — never a platform-wide grant), then, when a module key is
 * given, the caller's own grant + NDA gate. Grant-admin routes pass
 * { grantAdmin: true } and skip the module check.
 */
export async function guardOperatorApi(
  request: Request,
  options: { moduleKey?: string; grantAdmin?: boolean } = {},
): Promise<{ ctx: OperatorApiContext } | { error: NextResponse }> {
  const user = await apiRequireRoles(request, [...OPERATOR_DASHBOARD_ROLES]);
  if (user.error) return { error: user.error };

  const roles = user.effectiveRoles ?? [];
  const isGrantAdmin = roles.some((role) =>
    (OPERATOR_GRANT_ADMIN_ROLES as readonly string[]).includes(role),
  );

  if (options.grantAdmin) {
    if (!isGrantAdmin)
      return {
        error: NextResponse.json(
          { error: 'Only the owner can administer operator grants.' },
          { status: 403 },
        ),
      };
  } else if (options.moduleKey) {
    const db = await getHubOperatorDb();
    const [grantedKeys, nda] = await Promise.all([
      loadOperatorGrants(db, user.userId),
      loadNdaSignature(db, user.userId),
    ]);
    // Grant admins act on the hub directly (their own oversight surface);
    // operators act only inside their active (granted + NDA-signed) modules.
    if (!isGrantAdmin && !isModuleActive(grantedKeys, nda !== null, options.moduleKey)) {
      return {
        error: NextResponse.json(
          { error: 'This module is not active for your dashboard.' },
          { status: 403 },
        ),
      };
    }
    return {
      ctx: { db, userId: user.userId, email: user.email ?? null, roles, isGrantAdmin },
    };
  }

  const db = await getHubOperatorDb();
  return { ctx: { db, userId: user.userId, email: user.email ?? null, roles, isGrantAdmin } };
}
