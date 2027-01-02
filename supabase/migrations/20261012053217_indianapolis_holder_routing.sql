-- 20261012053217_indianapolis_holder_routing: record of the migration applied to production
-- under this version, reconstructed from the production migration
-- ledger (supabase_migrations.schema_migrations) on 2026-12-28 during
-- the ledger-reconciliation program.
--
-- Why this file exists: this version was applied directly to the
-- production project during the Jul-Dec 2026 direct-apply period and
-- no file existed in supabase/migrations, which the Supabase preview
-- check reports as "Remote migration versions not found in local
-- migrations directory." The statements below reproduce, in order,
-- the ledger's own recorded statements for this version (a
-- terminating semicolon is added where the ledger record omits one).
-- This file is a record, in the convention of the Dec-28 record
-- migrations (e.g. 20261228190000_record_can_access_lesson_function.sql).
-- It is not part of the reviewed release set, and applying it to
-- production changes nothing there: the version is already applied.

-- A service-only, non-destructive routing plan. Application records remain intact.
create or replace view public.application_holder_routing with (security_invoker=true) as
with centers(city,latitude,longitude) as (values ('gary',41.5934,-87.3464),('hammond',41.5834,-87.5),('merrillville',41.4828,-87.3328),('merrilville',41.4828,-87.3328),('chicago',41.8781,-87.6298),('chesterton',41.6106,-87.0642),('crown point',41.4169,-87.3653),('dyer',41.4942,-87.5217),('east chicago',41.6392,-87.4548),('griffith',41.5284,-87.4237),('griff',41.5284,-87.4237),('hebron',41.3186,-87.2003),('highland',41.5536,-87.4517),('hobart',41.5323,-87.255),('lake station',41.575,-87.2389),('munster',41.5645,-87.5125),('portage',41.5759,-87.1761),('schererville',41.4789,-87.4548),('st john',41.45,-87.47),('cedar lake',41.3648,-87.4411),('valparaiso',41.4731,-87.0611),('michigan city',41.7075,-86.895),('la porte',41.6111,-86.7225),('new buffalo',41.7939,-86.7439),('calumet city',41.6156,-87.5295),('lansing',41.5648,-87.5389),('dolton',41.6389,-87.6073),('harvey',41.61,-87.6467),('homewood',41.5573,-87.6656),('matteson',41.5039,-87.7131),('midlothian',41.6253,-87.7175),('oak park',41.885,-87.7845),('tinley park',41.5734,-87.7845),('whiting',41.6798,-87.4945)),
base as (
 select a.id application_id,a.city,a.state,
 coalesce(a.program_id,(select p.id from public.programs p where p.is_active=true and p.status='active' and lower(coalesce(a.program_slug,a.program_interest,'')) in (lower(p.slug),lower(p.name),lower(p.title)) order by p.id limit 1)) program_id,
 case when lower(trim(a.state)) in ('tx','texas') then 'texas'
 when lower(trim(coalesce(a.state,'in'))) in ('in','indiana','il','illinois','mi','michigan','') and exists(
 select 1 from centers c where c.city=regexp_replace(lower(trim(a.city)),'[.,]','','g')
 and 3958.8*2*asin(sqrt(power(sin(radians(c.latitude-41.5863)/2),2)+cos(radians(41.5863))*cos(radians(c.latitude))*power(sin(radians(c.longitude+87.351)/2),2)))<=40
 ) then 'gary' else null end territory
 from public.applications a where a.duplicate_of_application_id is null
 and a.status in ('submitted','under_review','in_review','pending_admin_review','pending_workone','funding_review','pending_funding','ready_to_enroll')
), eligible as (
 select h.id,h.features from public.program_holders h left join public.profiles p on p.id=h.user_id
 where h.status in ('active','approved','approved_pending_mou') and not public.communication_email_is_test_identity(coalesce(p.email,h.contact_email),coalesce(h.name,p.full_name))
), routed as (
 select b.*,choice.id program_holder_id from base b left join lateral (
 select h.id from eligible h where
 (b.territory='gary' and h.features->>'approved_role'='Gary Regional Site Coordinator')
 or (b.territory='texas' and h.features->>'approved_role'='Texas State Site Coordinator')
 or (b.territory is null and (lower(trim(coalesce(b.state,''))) in ('in','indiana') or (trim(coalesce(b.state,''))='' and lower(trim(b.city))='indianapolis'))
 and coalesce(h.features->'regional_assignment'->>'all_programs_in_region','false')<>'true'
 and exists(select 1 from public.program_holder_programs hp where hp.program_holder_id=h.id and hp.program_id=b.program_id and hp.status='active'))
 order by md5(b.application_id::text||h.id::text) limit 1
 ) choice on true
)
select application_id,program_id,program_holder_id,
case when program_holder_id is null then 'other' else coalesce(territory,'holder') end queue
from routed;
revoke all on public.application_holder_routing from anon,authenticated;
grant select on public.application_holder_routing to service_role;
