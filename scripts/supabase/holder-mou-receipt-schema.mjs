export const holderMouProjectionMigration = Object.freeze({
  version: '20261207070359',
  name: 'retire_unscoped_holder_mou_projection',
  sha256: '5d5776f6a5add25dfb0188b135ed2d6ffcd80bee5b068ce471967302c6d78c9c',
});

// The administrative views rely on protected, version-scoped receipts.
export const holderMouReceiptMigration = Object.freeze({
  version: '20261207070400',
  name: 'scope_program_holder_mou_receipts',
  sha256: '8f05dfe63acf54f548f865d198f06236dbdfe6cd80b6f4f780fdfe6278806331',
});

// pg_get_expr may omit a redundant text cast when agreement_type already
// has type text. Allow only those two equivalent forms of the reviewed guard.
const retiredProjection = `to_regclass('public.license_agreement_acceptances') is not null
  and not exists (select 1 from pg_trigger t where t.tgrelid = to_regclass('public.license_agreement_acceptances')
    and (t.tgname = 'trg_sync_program_holder_mou_acceptance_v1' or
         t.tgfoid = to_regprocedure('public.sync_program_holder_mou_acceptance_v1()')))`;
export const holderMouProjectionQuery = `select (${retiredProjection}) as holder_mou_projection_retired`;
export const holderMouReceiptSchemaQuery = `select (
  exists (select 1 from pg_class c where c.oid = to_regclass('public.license_agreement_acceptances') and c.relrowsecurity)
  and (${retiredProjection})
  and (select count(*) = 3 from
    (values ('holder_mou_receipt_server_insert','a',false,true),
            ('holder_mou_receipt_server_update','w',true,true),
            ('holder_mou_receipt_server_delete','d',true,false))
      expected(name,command,needs_using,needs_check)
    join pg_policy p on p.polrelid = to_regclass('public.license_agreement_acceptances')
      and p.polname = expected.name and p.polcmd::text = expected.command and not p.polpermissive
    cross join lateral (select
      regexp_replace(pg_get_expr(p.polqual,p.polrelid),'[()[:space:]]','','g') as using_expr,
      regexp_replace(pg_get_expr(p.polwithcheck,p.polrelid),'[()[:space:]]','','g') as check_expr) expr
    cross join lateral (select array['agreement_typeISDISTINCTFROM''program_holder_mou''::text',
      'agreement_type::textISDISTINCTFROM''program_holder_mou''::text'] as allowed) policy
    where cardinality(p.polroles) = 2 and 'anon'::regrole::oid = any(p.polroles)
      and 'authenticated'::regrole::oid = any(p.polroles)
      and case when expected.needs_using then using_expr = any(policy.allowed) else using_expr is null end
      and case when expected.needs_check then check_expr = any(policy.allowed) else check_expr is null end)
) as holder_mou_receipts_protected`;

export const holderWriterMarker = 'service-role-mou-receipt-v1';
const holderWriterOrigins = {
  lms: 'https://lms.elevateforhumanity.org',
  marketing: 'https://www.elevateforhumanity.org',
};

const transientWriterStatus = new Set([408, 500, 502, 503, 504]);
const transientWriterCode = new Set([
  'EAI_AGAIN', 'ECONNRESET', 'ETIMEDOUT', 'UND_ERR_SOCKET',
  'UND_ERR_CONNECT_TIMEOUT', 'UND_ERR_HEADERS_TIMEOUT', 'UND_ERR_BODY_TIMEOUT',
]);

// Only repeat the version GET. A timeout on a cold tagged revision must not
// repeat traffic or tag changes. Identity checks are outside this loop.
async function readWriterVersion(endpoint, service, request) {
  const surface = holderWriterOrigins[service] === endpoint ? 'serving' : 'rollback';
  for (let attempt = 1; attempt <= 3; attempt++) {
    const signal = AbortSignal.timeout(15000);
    let reason;
    let delay = attempt * 500;
    try {
      const response = await request(endpoint + '/api/version', {
        method: 'GET', cache: 'no-store', redirect: 'error', signal,
      });
      if (response.ok) return await response.json();
      await response.body?.cancel().catch(() => {});
      reason = 'HTTP_' + response.status;
      const retryAfter = response.headers?.get('retry-after');
      if (retryAfter) {
        const wait = /^\d+$/.test(retryAfter) ? Number(retryAfter) * 1000 : Date.parse(retryAfter) - Date.now();
        delay = Math.max(delay, wait);
      }
      if (!transientWriterStatus.has(response.status) || !Number.isFinite(delay) || delay > 3000)
        throw Error('REVIEWED_MIGRATION_HOLDER_WRITER_UNAVAILABLE:' + service + ':' + surface + ':' + reason);
    } catch (error) {
      const code = error?.cause?.code ?? error?.code;
      if (error?.name === 'TimeoutError' || (error?.name === 'AbortError' && signal.aborted)) reason = 'TimeoutError';
      else if (transientWriterCode.has(code)) reason = code;
      else throw error;
    }
    if (attempt === 3)
      throw Error('REVIEWED_MIGRATION_HOLDER_WRITER_UNAVAILABLE:' + service + ':' + surface + ':' + reason);
    await new Promise(resolve => setTimeout(resolve, delay));
  }
}

export async function verifyHolderWriter(endpoint, service, request, expectedSha) {
  const version = await readWriterVersion(endpoint, service, request);
  if (version.service !== service || version.holderMouWriter !== holderWriterMarker ||
      !/^[a-f0-9]{40}$/.test(version.commitSha ?? '') ||
      !new RegExp('^elevate-' + service + '-migration-[a-z0-9-]+$').test(version.revision ?? '') ||
      (expectedSha && version.commitSha !== expectedSha)) {
    throw Error('REVIEWED_MIGRATION_HOLDER_WRITER_INCOMPATIBLE');
  }
  return version;
}

export async function verifyServingHolderWriters(env, request) {
  for (const [service, origin] of Object.entries(holderWriterOrigins)) {
    const rollback = env['HOLDER_MOU_' + service.toUpperCase() + '_ROLLBACK_URL'] || '';
    const tag = new RegExp('^https://holder-mou-rollback---elevate-' + service + '-migration-[a-z0-9.-]+\\.run\\.app$');
    if (!tag.test(rollback)) throw Error('REVIEWED_MIGRATION_HOLDER_ROLLBACK_REQUIRED');
    await verifyHolderWriter(origin, service, request, env.GITHUB_SHA);
    await verifyHolderWriter(rollback, service, request);
  }
}
