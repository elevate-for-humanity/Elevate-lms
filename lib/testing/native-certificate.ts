import { requireAdminClient } from '@/lib/supabase/admin';
/** A legitimately issued credential survives program closure; exam invalidation still blocks verification. */
export async function nativeCertificate(number: string) {
  if (!/^EFH-608-[A-F0-9]{32}$/.test(number)) return null;
  const db = await requireAdminClient();
  const { data: a, error } = await db
    .from('epa_native_attempts')
    .select(
      'id,session_id,candidate_id,candidate_name,candidate_city,exam_type,certificate_number,certificate_issued_at,directory_opt_out,issuer_name,issuer_address,approval_date',
    )
    .eq('certificate_number', number)
    .maybeSingle();
  if (error) throw new Error('Credential registry unavailable');
  if (!a) return null;
  const { data: session, error: sessionError } = await db
    .from('exam_sessions')
    .select('result,status,review_status')
    .eq('id', a.session_id)
    .maybeSingle();
  if (sessionError) throw new Error('Credential verification unavailable');
  if (
    !session ||
    session.result !== 'pass' ||
    session.status !== 'completed' ||
    session.review_status !== 'clear' ||
    !a.issuer_name ||
    !a.approval_date ||
    !a.certificate_issued_at ||
    a.approval_date > a.certificate_issued_at.slice(0, 10)
  )
    return null;
  return { ...a, issuer: a.issuer_name, approvalDate: a.approval_date };
}
