import { createHash } from 'node:crypto';

export const studioReviewMigrations = Object.freeze([
  { version: '20261207112600', name: 'restrict_owned_team_review_runs', sha256: '8a03173525bcf80dab0a92aa93839d9b637fe1b67fd29b158db6e9b3097554ab' },
  { version: '20261207115742', name: 'align_studio_retry_and_chat_session_indexes', sha256: 'b2c7ce6d08c86a069f45848fcbc8d164cbaf10e9b5c6133990d6341403c31114' },
]);

export const studioReviewPolicy = 'studio_team_review_private_read';
export const studioReviewView = 'studio_owned_team_review_runs';
const studioReviewColumns = Object.freeze([
  'id', 'status', 'started_at', 'completed_at', 'context', 'result', 'failure',
  'user_id', 'organization_id', 'conversation_id', 'command', 'goal', 'idempotency_key',
]);

/** CI runs before the reviewed schema phase. Only project a wholly absent
 * view from the byte-pinned migration and already verified live base columns.
 * A view that is already visible must pass against its actual live columns. */
export function pendingStudioReviewColumns(liveSchema, migrationSql) {
  if (liveSchema.has(studioReviewView)) return null;
  const baseColumns = liveSchema.get('studio_runs');
  if (!studioReviewColumns.every(column => baseColumns?.has(column))) return null;
  const checksum = createHash('sha256').update(migrationSql).digest('hex');
  if (checksum !== studioReviewMigrations[0].sha256) {
    throw Error('STUDIO_REVIEW_MIGRATION_CHECKSUM_MISMATCH');
  }
  return new Set(studioReviewColumns);
}

export const studioReviewSchemaQuery = `select jsonb_build_object(
  'private_policy', exists (
    select 1 from pg_policies p join pg_class c on c.oid=to_regclass('public.studio_runs')
    where c.relrowsecurity and p.schemaname='public' and p.tablename='studio_runs'
      and p.policyname='${studioReviewPolicy}' and p.permissive='RESTRICTIVE' and p.cmd='SELECT'
      and p.roles=ARRAY['authenticated']::name[] and p.with_check is null
      and p.qual=$policy$(((context ->> 'mode'::text) IS DISTINCT FROM 'owned-team-review'::text) AND (COALESCE(idempotency_key, ''::text) !~~ 'owned-team-review:%'::text))$policy$
  ),
  'private_view', exists (
    select 1 from pg_class v where v.oid=to_regclass('public.${studioReviewView}') and v.relkind='v'
      and array(select a.attname::text from pg_attribute a where a.attrelid=v.oid
        and a.attnum>0 and not a.attisdropped order by a.attnum)
        = array[${studioReviewColumns.map(column => "'" + column + "'").join(',')}]::text[]
      and exists(select 1 from pg_rewrite r join pg_depend d on d.classid='pg_rewrite'::regclass and d.objid=r.oid
        where r.ev_class=v.oid and r.rulename='_RETURN' and d.refclassid='pg_class'::regclass and d.refobjid=to_regclass('public.studio_runs'))
      and pg_get_viewdef(v.oid) like $view$%WHERE (((context ->> 'mode'::text) = 'owned-team-review'::text) AND (idempotency_key ~~ 'owned-team-review:%'::text));$view$
      and v.reloptions @> array['security_invoker=true','check_option=local']
      and not has_table_privilege('anon',v.oid,'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER')
      and not has_table_privilege('authenticated',v.oid,'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER')
      and has_table_privilege('service_role',v.oid,'SELECT')
      and has_table_privilege('service_role',v.oid,'INSERT')
      and has_table_privilege('service_role',v.oid,'UPDATE')
      and not has_table_privilege('service_role',v.oid,'DELETE,TRUNCATE,REFERENCES,TRIGGER')
  ),
  'completed_audit_index', exists (
    select 1 from pg_index i join pg_attribute a on a.attrelid=i.indrelid and a.attname='idempotency_key'
    where i.indrelid=to_regclass('public.ai_tool_runs') and i.indexrelid=to_regclass('public.ai_tool_runs_idempotency_unique')
      and i.indisunique and i.indisvalid and i.indisready and i.indimmediate
      and i.indnkeyatts=1 and i.indkey[0]=a.attnum
      and pg_get_expr(i.indpred,i.indrelid)=$predicate$((idempotency_key IS NOT NULL) AND (status = 'completed'::text))$predicate$
  ) and to_regclass('public.ai_tool_runs_idempotency_uq') is null,
  'session_identity', exists (
    select 1 from pg_index i join pg_attribute a on a.attrelid=i.indrelid and a.attname='id'
    where i.indrelid=to_regclass('public.ai_chat_sessions') and i.indisunique and i.indisvalid and i.indisready
      and i.indimmediate and i.indpred is null and i.indnkeyatts=1 and i.indkey[0]=a.attnum
  )
) as studio_review_schema`;

export function requireStudioReviewSchema(state) {
  for (const key of ['private_policy', 'private_view', 'completed_audit_index', 'session_identity']) {
    if (state?.[key] !== true) throw Error('REVIEWED_MIGRATION_STUDIO_REVIEW_SCHEMA_READBACK_FAILED');
  }
}
