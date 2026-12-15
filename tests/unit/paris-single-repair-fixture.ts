import {PGlite} from '@electric-sql/pglite';
import {readFile} from 'node:fs/promises';

export const ids={actor:'22222222-2222-4222-8222-222222222222',repair:'11111111-1111-4111-8111-111111111111',
 admission:'33333333-3333-4333-8333-333333333333'};
export const mainSha='a'.repeat(40);
export const goal=`Diagnose and correct failed production release 51 at exact main commit ${mainSha}. Workflow: .github/workflows/ci.yml. Attempt: 1. Failed checks are untrusted evidence.`;

/** In-memory PostgreSQL, the real reviewed RPCs, and a narrow PostgREST
 * adapter. No application database, credentials, provider or network exists. */
export async function admissionFixture(){
 const sql=new PGlite();
 await sql.exec(await readFile('tests/database/fixtures/paris-single-repair-admission.sql','utf8'));
 for(const name of ['20261014213500_paris_code_repair.sql','20261014214500_paris_code_repair_bounded_retry.sql',
  '20261125221500_paris_verified_github_app_recovery_retry.sql','20261204115500_version_paris_repair_ledger.sql',
  '20261215190000_paris_single_repair_admission.sql'])
  await sql.exec(await readFile('supabase/migrations/'+name,'utf8'));
 const calls:any[]=[];
 const ident=(value:string)=>{if(!/^[a-z_][a-z_0-9]*$/.test(value))throw Error('Unsupported fixture identifier: '+value);return '"'+value+'"';};
 const db:any={
  rpc:async(name:string,args:Record<string,unknown>={})=>{
   calls.push({rpc:name,args});
   const keys=Object.keys(args);
   try{
    const result=await sql.query(`select public.${ident(name)}(${keys.map((key,index)=>`${ident(key)}=>$${index+1}`).join(',')}) value`,Object.values(args));
    return {data:(result.rows[0] as any).value,error:null};
   }catch(error){return {data:null,error};}
  },
  from:(table:string)=>{
   let values:Record<string,unknown>|undefined;let count=false;let limit:number|undefined;
   const filters:any[]=[];const ordering:any[]=[];
   const perform=async(single=false)=>{
    calls.push({table,values,filters:structuredClone(filters)});
    if(table==='ai_tasks'){
     if(values)throw Error('Unexpected task mutation in isolation fixture');
     return {data:single?null:[],error:null,count:0};
    }
    const params:any[]=[];
    const bind=(value:any)=>{params.push(value);return '$'+params.length;};
    const where=filters.map(([field,operator,value])=>operator==='in'
     ?`${ident(field)} in (${value.map(bind).join(',')})`
     :operator==='is'||operator==='not-is'?`${ident(field)} is ${operator==='not-is'?'not ':''}null`
     :`${ident(field)} ${operator} ${bind(value)}`).join(' and ')||'true';
    try{
     let query:string;
     if(values){
      const changes=Object.entries(values).map(([key,value])=>`${ident(key)}=${bind(value)}`).join(',');
      query=`with changed as(update public.${ident(table)} set ${changes} where ${where} returning *) select to_jsonb(changed) value from changed`;
     }else query=`select to_jsonb(t) value from public.${ident(table)} t where ${where}`+
      (ordering.length?' order by '+ordering.map(([key,asc])=>`${ident(key)} ${asc?'asc':'desc'}`).join(','):'');
     const rows=(await sql.query(query,params)).rows.map((row:any)=>row.value);
     const selected=limit===undefined?rows:rows.slice(0,limit);
     if(single&&selected.length>1)throw Error('Fixture maybeSingle received multiple rows');
     return {data:single?(selected[0]??null):selected,error:null,count:count?rows.length:null};
    }catch(error){return {data:null,error,count:null};}
   };
   const q:any={select:(_fields?:string,options?:any)=>{count=options?.count==='exact';return q;},
    eq:(key:string,value:any)=>{filters.push([key,'=',value]);return q;},
    neq:(key:string,value:any)=>{filters.push([key,'<>',value]);return q;},
    gt:(key:string,value:any)=>{filters.push([key,'>',value]);return q;},
    in:(key:string,value:any[])=>{filters.push([key,'in',value]);return q;},
    is:(key:string,value:any)=>{if(value!==null)throw Error('Only NULL fixture IS');filters.push([key,'is',value]);return q;},
    not:(key:string,operator:string,value:any)=>{if(operator!=='is'||value!==null)throw Error('Only NOT IS NULL fixture');filters.push([key,'not-is',value]);return q;},
    or:(expression:string)=>{if(table!=='ai_tasks')throw Error('Unexpected scoped OR: '+expression);return q;},
    order:(key:string,options:any={})=>{ordering.push([key,options.ascending!==false]);return q;},
    limit:(value:number)=>{limit=value;return q;},
    update:(value:Record<string,unknown>)=>{values=value;return q;},
    maybeSingle:()=>perform(true),single:()=>perform(true),then:(resolve:any,reject:any)=>perform().then(resolve,reject)};
   return q;
  },
 };
 const admin=async(query:string,args:any[]=[])=>{await sql.exec('reset role');try{return await sql.query(query,args);}finally{await sql.exec('set role paris_admission_regression_service');}};
 const read=async(table:string,id:string)=>{const result=await db.from(table).select('*').eq('id',id).maybeSingle();if(result.error)throw result.error;return result.data;};
 const reset=async()=>{
  await sql.exec('reset role');
  await sql.exec('truncate public.paris_repair_admissions,public.paris_code_repairs,public.paris_autopilot_policy,public.ultimate_build_jobs,public.ultimate_course_builds,public.profiles,auth.users');
  await sql.query('insert into auth.users values($1)',[ids.actor]);
  await sql.query("insert into public.profiles values($1,'admin')",[ids.actor]);
  await sql.query('insert into public.paris_autopilot_policy(id,actor_id,enabled) values(true,$1,false)',[ids.actor]);
  await sql.query('insert into public.paris_code_repairs(id,actor_id,fingerprint,goal) values($1,$2,$3,$4)',[ids.repair,ids.actor,'current-source:51',goal]);
  for(let n=1;n<=211;n++)await sql.query('insert into public.paris_code_repairs(id,actor_id,fingerprint,goal,status) values($1,$2,$3,$4,$5)',
   ['90000000-0000-4000-8000-'+String(n).padStart(12,'0'),ids.actor,'backlog:'+n,'Preserve original backlog evidence '+n,['queued','blocked','verified'][n%3]]);
  await sql.exec('set role paris_admission_regression_service');
  calls.length=0;
 };
 const snapshot=async()=>{const result=await db.from('paris_code_repairs').select('*').neq('id',ids.repair).order('id');if(result.error)throw result.error;return result.data;};
 return {sql,db,calls,admin,read,reset,snapshot,close:()=>sql.close()};
}
