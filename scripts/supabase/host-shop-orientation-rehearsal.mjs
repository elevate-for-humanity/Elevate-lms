import fs from 'node:fs';
const migration = fs.readFileSync(new URL('../../supabase/migrations/20261209103811_atomic_host_shop_orientation_receipt.sql', import.meta.url), 'utf8');
const schema = 'qa_host_shop_orientation_20261209';
const tables = `
create schema ${schema};
create table ${schema}.partners(id uuid primary key,name text,status text,approval_status text,is_active boolean,mou_signed boolean,programs jsonb,program_type text,onboarding_completed boolean,onboarding_step text,updated_at timestamptz);
create table ${schema}.profiles(id uuid primary key,full_name text,role text,is_active boolean,suspended boolean);
create table ${schema}.partner_users(partner_id uuid,user_id uuid,status text,role text);
create table ${schema}.host_shop_content_agreements(partner_id uuid,version text);
create table ${schema}.partner_documents(id uuid primary key,partner_id uuid,document_type text,status text,file_url text,expiration_date timestamptz,uploaded_at timestamptz default now(),created_at timestamptz default now());
create table ${schema}.apprenticeship_standard_versions(standard_key text,rapids_code text,registration_number text,is_active boolean);
create table ${schema}.programs(id uuid,slug text);
create table ${schema}.partner_program_access(partner_id uuid,program_id text,revoked_at timestamptz);
create table ${schema}.shops(id uuid primary key,partner_id uuid,active boolean);
create table ${schema}.apprentice_placements(shop_id uuid,program_slug text,status text);
create table ${schema}.onboarding_signatures(id uuid default gen_random_uuid(),user_id uuid,signature_data text,signed_at timestamptz,role text,signature_type text,document_version text,document_hash text,ip_address text,user_agent text,is_valid boolean);
create table ${schema}.partner_policy_acknowledgments(id uuid primary key default gen_random_uuid(),shop_name text,signer_name text,policies_acknowledged text[],acknowledged_at timestamptz,ip_address text,user_agent text);
`;
const checks = `
insert into ${schema}.partners values('00000000-0000-4000-8000-000000000001','Synthetic Shop','active','approved',true,true,'["barber"]','barber',false,null,now());
insert into ${schema}.profiles values('00000000-0000-4000-8000-000000000002','Synthetic Signer','partner',true,false);
insert into ${schema}.partner_users values('00000000-0000-4000-8000-000000000001','00000000-0000-4000-8000-000000000002','active','owner');
insert into ${schema}.host_shop_content_agreements values('00000000-0000-4000-8000-000000000001','2026-11-02-v1');
insert into ${schema}.apprenticeship_standard_versions values('synthetic-standard','synthetic-code','synthetic-registration',true);
insert into ${schema}.partner_documents select ('00000000-0000-4000-8000-'||lpad(n::text,12,'0'))::uuid,'00000000-0000-4000-8000-000000000001',t,'accepted','synthetic://evidence',null from unnest(array['ein_letter','workers_comp','liability_insurance','supervisor_license','barbershop_license']) with ordinality as x(t,n);
create function ${schema}.fail_ack() returns trigger language plpgsql as $f$ begin if current_setting('efh.test.fail_ack',true)='yes' then raise exception 'synthetic_ack_failure'; end if; return new; end $f$;
create trigger fail_ack before insert on ${schema}.partner_policy_acknowledgments for each row execute function ${schema}.fail_ack();
do $test$
declare
 p uuid := '00000000-0000-4000-8000-000000000001';
 u uuid := '00000000-0000-4000-8000-000000000002';
 body jsonb; receipt jsonb; again jsonb; rejected boolean;
begin
 body := jsonb_build_object('partnerId',p,'signerUserId',u,'signerName','Synthetic Signer','orientationVersion','synthetic-v1','contentAgreementVersion','2026-11-02-v1','sponsorRegistration','synthetic-registration','signedAt',now(),
 'registeredOccupations',jsonb_build_array(jsonb_build_object('standardVersionKey','synthetic-standard','rapidsCode','synthetic-code','programSlug','barber-apprenticeship')),
 'policies',jsonb_build_array('registered-standard-source-of-truth','competency-based-progression','required-rti','mentor-ratio','probation','progressive-wage-schedule','paid-worker','no-revenue-guarantee','truthful-ojl','geofence-integrity','wioa-authorization-required','no-double-billing','transfer-credit-sponsor-approval'),
 'evidenceDocuments',(select jsonb_agg(jsonb_build_object('id',id,'type',document_type) order by document_type) from ${schema}.partner_documents));
 assert not has_function_privilege('authenticated','${schema}.complete_host_shop_orientation(uuid,uuid,text,text,text)','EXECUTE'),'authenticated must not execute';
 assert not has_function_privilege('anon','${schema}.complete_host_shop_orientation(uuid,uuid,text,text,text)','EXECUTE'),'anon must not execute';
 assert (select relrowsecurity from pg_class where oid='${schema}.host_shop_orientation_receipts'::regclass),'receipt RLS required';
 update ${schema}.partner_users set role='supervisor';
 rejected:=false; begin perform ${schema}.complete_host_shop_orientation(p,u,body::text,'test','test'); exception when others then rejected:=sqlerrm='HOST_SHOP_ORIENTATION_SIGNER_FORBIDDEN'; end; assert rejected,'supervisor rejected';
 update ${schema}.partner_users set role='owner';
 update ${schema}.profiles set role='admin';
 rejected:=false; begin perform ${schema}.complete_host_shop_orientation(p,u,body::text,'test','test'); exception when others then rejected:=sqlerrm='HOST_SHOP_ORIENTATION_SIGNER_FORBIDDEN'; end; assert rejected,'admin preview rejected';
 update ${schema}.profiles set role='partner';
 update ${schema}.apprenticeship_standard_versions set is_active=false;
 rejected:=false; begin perform ${schema}.complete_host_shop_orientation(p,u,body::text,'test','test'); exception when others then rejected:=sqlerrm='HOST_SHOP_ORIENTATION_STANDARD_CHANGED'; end; assert rejected,'inactive standard rejected';
 update ${schema}.apprenticeship_standard_versions set is_active=true;
 update ${schema}.partners set programs='["barber","cosmetology","hvac","bookkeeping"]';
 rejected:=false; begin perform ${schema}.complete_host_shop_orientation(p,u,body::text,'test','test'); exception when others then rejected:=sqlerrm like 'HOST_SHOP_ORIENTATION_OCCUPATION_MISSING:%'; end; assert rejected,'missing cosmetology contract rejected';
 update ${schema}.partners set programs='["barber","hvac","bookkeeping"]';
 insert into ${schema}.shops values('00000000-0000-4000-8000-000000000006',p,true);
 insert into ${schema}.apprentice_placements values('00000000-0000-4000-8000-000000000006','cosmetology-apprenticeship','active');
 rejected:=false; begin perform ${schema}.complete_host_shop_orientation(p,u,body::text,'test','test'); exception when others then rejected:=sqlerrm like 'HOST_SHOP_ORIENTATION_OCCUPATION_MISSING:%'; end; assert rejected,'placed occupation cannot be omitted';
 delete from ${schema}.apprentice_placements;
 insert into ${schema}.partner_documents values('00000000-0000-4000-8000-000000000099',p,'ein_letter','pending','synthetic://replacement',null,now()+interval '1 minute',now()+interval '1 minute');
 rejected:=false; begin perform ${schema}.complete_host_shop_orientation(p,u,body::text,'test','test'); exception when others then rejected:=sqlerrm='HOST_SHOP_ORIENTATION_DOCUMENT_CHANGED'; end; assert rejected,'pending replacement rejected';
 delete from ${schema}.partner_documents where id='00000000-0000-4000-8000-000000000099';
 perform set_config('efh.test.fail_ack','yes',true);
 rejected:=false; begin perform ${schema}.complete_host_shop_orientation(p,u,body::text,'test','test'); exception when others then rejected:=sqlerrm='synthetic_ack_failure'; end; assert rejected,'fault reached acknowledgment';
 assert (select count(*)=0 from ${schema}.onboarding_signatures),'signature rolled back';
 assert (select count(*)=0 from ${schema}.host_shop_orientation_receipts),'receipt rolled back';
 assert (select onboarding_completed=false from ${schema}.partners where id=p),'completion rolled back';
 perform set_config('efh.test.fail_ack','no',true);
 receipt:=${schema}.complete_host_shop_orientation(p,u,body::text,'test','test');
 assert receipt->>'completed'='true','success returned';
 assert receipt->>'replayed'='false','first execution';
 assert (select onboarding_completed=true from ${schema}.partners where id=p),'partner updated';
 again:=${schema}.complete_host_shop_orientation(p,u,(body||jsonb_build_object('signedAt',now()+interval '1 minute','signerName','SYNTHETIC SIGNER'))::text,'test','test');
 assert again->>'replayed'='true','retry reuses receipt';
 assert again->>'signature_id'=receipt->>'signature_id','stable signature';
 assert again->>'acknowledgment_id'=receipt->>'acknowledgment_id','stable acknowledgment';
 body:=body||jsonb_build_object('evidenceDocuments',(select jsonb_agg(d order by d->>'type' desc) from jsonb_array_elements(body->'evidenceDocuments') d),
   'policies',(select jsonb_agg(policy_item order by policy_item::text desc) from jsonb_array_elements(body->'policies') policy_item));
 again:=${schema}.complete_host_shop_orientation(p,u,body::text,'test','test');
 assert again->>'replayed'='true','unordered scope retry reuses receipt';
 assert again->>'signature_id'=receipt->>'signature_id','unordered scope preserves signature';
 assert (select count(*)=1 from ${schema}.onboarding_signatures),'one signature';
 assert (select count(*)=1 from ${schema}.partner_policy_acknowledgments),'one acknowledgment';
 assert (select count(*)=1 from ${schema}.host_shop_orientation_receipts),'one receipt';
 update ${schema}.partners set onboarding_completed=false;
 again:=${schema}.complete_host_shop_orientation(p,u,(body||jsonb_build_object('signedAt',now()+interval '2 minutes'))::text,'test','test');
 assert again->>'replayed'='false','reset creates a new certification cycle';
 assert again->>'certification_cycle'='2','reset advances certification cycle';
 assert (select count(*)=2 from ${schema}.host_shop_orientation_receipts),'two retained cycle receipts';
 update ${schema}.partners set onboarding_completed=false,programs='["nail-tech-apprenticeship","hvac"]',program_type='nail-tech-apprenticeship';
 body:=jsonb_set(body,'{registeredOccupations,0,programSlug}','"nail-tech-apprenticeship"'::jsonb);
 again:=${schema}.complete_host_shop_orientation(p,u,(body||jsonb_build_object('signedAt',now()+interval '3 minutes'))::text,'test','test');
 assert again->>'completed'='true','canonical nail occupation passes';
 assert again->>'certification_cycle'='3','nail recertification advances cycle';
 delete from ${schema}.profiles where id=u;
 assert (select bool_and(signer_user_id is null) from ${schema}.host_shop_orientation_receipts),'profile deletion retains anonymized receipts';
end $test$;
`;
process.stdout.write('begin;\n' + tables + migration.replaceAll('public.', schema + '.') + checks + '\nrollback;\nselect to_regnamespace(\'' + schema + '\') is null as fixture_cleaned;');
