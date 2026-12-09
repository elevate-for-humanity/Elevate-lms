import type { SupabaseClient } from '@supabase/supabase-js';

const ORIENTATION_RULE_CODES = new Set([
  'HOST_SHOP_ORIENTATION_PARTNER_NOT_READY',
  'HOST_SHOP_ORIENTATION_SIGNER_FORBIDDEN',
  'HOST_SHOP_ORIENTATION_INVALID_SIGNATURE',
  'HOST_SHOP_ORIENTATION_REQUIREMENTS_MISSING',
  'HOST_SHOP_ORIENTATION_CONTENT_AGREEMENT_MISSING',
  'HOST_SHOP_ORIENTATION_DOCUMENT_CHANGED',
  'HOST_SHOP_ORIENTATION_STANDARD_CHANGED',
  'HOST_SHOP_ORIENTATION_OCCUPATION_MISSING',
  'HOST_SHOP_ORIENTATION_RECEIPT_CONFLICT',
]);

export class HostShopOrientationRuleError extends Error {
  constructor(readonly code: string) {
    super(code);
    this.name = 'HostShopOrientationRuleError';
  }
}

function orientationRuleCode(message: string): string | null {
  const code = message.match(/HOST_SHOP_ORIENTATION_[A-Z_]+/)?.[0] || '';
  return ORIENTATION_RULE_CODES.has(code) ? code : null;
}

export function hostShopOrientationDataUnavailable(unavailableData: string[]): boolean {
  const required = new Set([
    'uploaded documents',
    'document requirements',
    'assigned programs',
    'content-protection agreement',
  ]);
  return unavailableData.some((name) => required.has(name));
}

export async function hostShopOrientationSignerAllowed(
  db: SupabaseClient,
  partnerId: string,
  userId: string,
): Promise<boolean> {
  const [{ data: member, error: memberError }, { data: profile, error: profileError }] =
    await Promise.all([
      db
        .from('partner_users')
        .select('role')
        .eq('partner_id', partnerId)
        .eq('user_id', userId)
        .eq('status', 'active')
        .in('role', ['owner', 'partner_admin', 'admin'])
        .maybeSingle(),
      db.from('profiles').select('role,is_active,suspended').eq('id', userId).maybeSingle(),
    ]);
  if (memberError || profileError) throw new Error('HOST_SHOP_SIGNER_AUTHORITY_UNAVAILABLE');
  return Boolean(
    member &&
    profile &&
    profile.is_active !== false &&
    profile.suspended !== true &&
    !['admin', 'super_admin', 'superadmin', 'org_admin'].includes(
      String(profile.role).toLowerCase(),
    ),
  );
}

export async function saveHostShopOrientation(
  db: SupabaseClient,
  input: {
    partnerId: string;
    userId: string;
    signatureData: string;
    ip: string;
    userAgent: string;
  },
) {
  const { data, error } = await db.rpc('complete_host_shop_orientation', {
    p_partner_id: input.partnerId,
    p_user_id: input.userId,
    p_signature_data: input.signatureData,
    p_ip_address: input.ip,
    p_user_agent: input.userAgent,
  });
  if (error) {
    const code = orientationRuleCode(String(error.message || ''));
    if (code) throw new HostShopOrientationRuleError(code);
    throw new Error(`HOST_SHOP_ORIENTATION_SAVE_FAILED:${error.message}`);
  }
  if (!data?.signature_id || !data?.acknowledgment_id || data?.completed !== true)
    throw new Error('HOST_SHOP_ORIENTATION_RECEIPT_MISSING');
  return data;
}
