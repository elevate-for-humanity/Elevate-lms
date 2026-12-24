// pre-auth-registry: exempt — catalogue mutations require the existing admin/MFA guard.
import { NextResponse } from 'next/server';
import { apiRequireAdmin, apiRequireTestingCenter } from '@/lib/admin/guards';
import { applyRateLimit } from '@/lib/api/withRateLimit';
import { requireAdminClient } from '@/lib/supabase/admin';
import { examSelectionIds } from '@/lib/testing/verified-exam-checkout';
export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(request: Request) {
  const limited = await applyRateLimit(request, 'api'); if (limited) return limited;
  const auth = await apiRequireTestingCenter(request); if (auth.error) return auth.error;
  const db = await requireAdminClient();
  const results = await Promise.all([
    db.from('exam_course_targets').select('id,program_id,course_id,credential_id,source_version,provider,exam_code,exam_version,language,exam_name,official_source,active,reviewed_at').order('reviewed_at', { ascending: false }).limit(500),
    db.from('exam_voucher_products').select('id,provider,vendor_sku,exam_keys,delivery_channel,country,product_kind,retail_amount_cents,official_source,active,valid_until').order('reviewed_at', { ascending: false }).limit(500),
    db.from('courses').select('id,title,program_id,status,metadata').eq('status', 'published').limit(1000),
    db.from('credential_registry').select('id,name,is_active,requires_exam,metadata,updated_at').eq('is_active', true).eq('requires_exam', true).limit(500),
    db.from('program_credentials').select('program_id,credential_id').limit(1000),
    db.from('certiport_exam_requests').select('id,student_name,student_email,exam_name,exam_code,status,selection_id').in('status',['pending','paid','voucher_assigned']).order('created_at',{ascending:false}).limit(200),
  ]);
  if (results.some(result => result.error)) return NextResponse.json({ error: 'Exam verification catalogue is unavailable. No purchases or assignments can be approved.' }, { status: 503 });
  return NextResponse.json({ targets: results[0].data, products: results[1].data, courses: results[2].data,
    credentials: results[3].data, programCredentials: results[4].data, requests: results[5].data });
}
function source(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  try { const url = new URL(value); return url.protocol === 'https:' && !url.username && !url.password ? url.href : null; } catch { return null; }
}
export async function POST(request: Request) {
  const limited = await applyRateLimit(request, 'strict'); if (limited) return limited;
  const auth = await apiRequireAdmin(request); if (auth.error) return auth.error;
  const body = await request.json().catch(() => null);
  if (!body || body.confirmIssuerEvidence !== true || !source(body.officialSource)) {
    return NextResponse.json({ error: 'Review the issuer evidence and explicitly confirm this exact exam or exam-only product.' }, { status: 400 });
  }
  const db = await requireAdminClient();
  const review = { official_source: source(body.officialSource), reviewed_at: new Date().toISOString(), reviewed_by: auth.id, active: true };
  let result;
  if (body.kind === 'identity') {
    if (!examSelectionIds([body.credentialId]) || ![body.provider,body.examCode,body.examVersion,body.language,body.examName].every(value => typeof value === 'string' && value.trim() && value.length <= 200)) return NextResponse.json({ error: 'Verify the exact issuer exam identity.' }, { status: 400 });
    const credential = await db.from('credential_registry').select('id,metadata').eq('id',body.credentialId).eq('is_active',true).eq('requires_exam',true).maybeSingle();
    if (credential.error || !credential.data) return NextResponse.json({ error: 'Active exam credential not found.' }, { status: 404 });
    const previous = credential.data.metadata ?? {};
    const identities = Array.isArray(previous.exam_identities) ? previous.exam_identities : [];
    const identity = { provider: body.provider, code: body.examCode, version: body.examVersion, language: body.language, name: body.examName };
    if (identities.some((entry: any) => JSON.stringify(entry) === JSON.stringify(identity))) return NextResponse.json({ id: credential.data.id });
    const merged = { ...previous, exam_identities: [...identities,identity], exam_identity_evidence: { source: review.official_source, reviewed_by: auth.id, reviewed_at: review.reviewed_at } };
    result = await db.from('credential_registry').update({ metadata: merged }).eq('id',body.credentialId).eq('updated_at', body.expectedUpdatedAt).select('id').maybeSingle();
    if (!result.data) return NextResponse.json({ error: 'The credential changed. Refresh and review it again.' }, { status: 409 });
  } else if (body.kind === 'target') {
    if (!examSelectionIds([body.courseId, body.credentialId]) || ![body.provider, body.examCode, body.examVersion, body.language, body.examName, body.channel, body.country].every(value => typeof value === 'string' && value.trim().length > 0 && value.length <= 200)) {
      return NextResponse.json({ error: 'Choose the course, credential and exact issuer title, version, language and delivery.' }, { status: 400 });
    }
    const course = await db.from('courses').select('id,program_id,status,metadata').eq('id', body.courseId).maybeSingle();
    if (course.error || !course.data || course.data.status !== 'published' || !course.data.metadata?.sourceVersion || course.data.metadata?.ownerWithdrawal) {
      return NextResponse.json({ error: 'A published course with reviewed source-version evidence is required.' }, { status: 422 });
    }
    const relationship = await db.from('program_credentials').select('credential_id').eq('program_id', course.data.program_id).eq('credential_id', body.credentialId).maybeSingle();
    if (relationship.error || !relationship.data) return NextResponse.json({ error: 'This credential is not mapped to the course program.' }, { status: 422 });
    const credentialIdentity = await db.from('credential_registry').select('metadata').eq('id',body.credentialId).maybeSingle();
    const canonicalIdentity = { provider: body.provider, code: body.examCode, version: body.examVersion, language: body.language, name: body.examName };
    if (credentialIdentity.error || !credentialIdentity.data?.metadata?.exam_identities?.some((entry: any) => Object.entries(canonicalIdentity).every(([key,value]) => entry[key] === value))) return NextResponse.json({ error: 'The exam identity does not match the credential registry. Review the issuer identity first.' }, { status: 422 });
    result = await db.from('exam_course_targets').insert({ ...review, program_id: course.data.program_id, course_id: body.courseId,
      credential_id: body.credentialId, source_version: course.data.metadata.sourceVersion, provider: body.provider,
      exam_code: body.examCode, exam_version: body.examVersion, language: body.language, exam_name: body.examName,
      delivery_channel: body.channel, country: body.country, allow_external: body.allowExternal === true, requires_voucher: body.requiresVoucher !== false }).select('id').single();
  } else if (body.kind === 'product') {
    if (![body.provider, body.vendorSku, body.channel, body.country].every(value => typeof value === 'string' && value.trim().length > 0 && value.length <= 200)
      || !Array.isArray(body.examKeys) || !body.examKeys.length || body.examKeys.some((key: unknown) => typeof key !== 'string' || key.split(':').length !== 3)
      || !Number.isSafeInteger(body.amountCents) || body.amountCents <= 0 || !Number.isFinite(Date.parse(body.validUntil)) || Date.parse(body.validUntil) <= Date.now()) {
      return NextResponse.json({ error: 'Verify the exam-only SKU, supported exact exams, price, channel, country and validity.' }, { status: 400 });
    }
    result = await db.from('exam_voucher_products').insert({ ...review, provider: body.provider, vendor_sku: body.vendorSku,
      exam_keys: body.examKeys, delivery_channel: body.channel, country: body.country, product_kind: 'exam_only', includes_retake: false,
      retail_amount_cents: body.amountCents, valid_until: body.validUntil }).select('id').single();
  } else return NextResponse.json({ error: 'Choose an exam mapping or exam-only product.' }, { status: 400 });
  if (result.error) return NextResponse.json({ error: 'The verified entry could not be saved. Existing approved entries are immutable; review a new version rather than changing history.' }, { status: 409 });
  return NextResponse.json({ id: result.data.id }, { status: 201 });
}
