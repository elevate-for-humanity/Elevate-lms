import {createDecipheriv} from 'node:crypto';
const ref='vhulnzcfmlnsmoxixjco';
export function decryptLegacy83Runtime(envelope,key){
 const payload=envelope?.runtimeCredentials;
 if(!payload||typeof payload.iv!=='string'||typeof payload.tag!=='string'||typeof payload.ciphertext!=='string')throw Error('Verified Legacy 83 runtime payload is required');
 const iv=Buffer.from(payload.iv,'base64'),tag=Buffer.from(payload.tag,'base64');
 if(iv.length!==12||tag.length!==16)throw Error('Invalid Legacy 83 runtime envelope');
 const decipher=createDecipheriv('aes-256-gcm',key,iv);decipher.setAuthTag(tag);
 const data=JSON.parse(Buffer.concat([decipher.update(Buffer.from(payload.ciphertext,'base64')),decipher.final()]).toString('utf8'));
 const secret=data.SUPABASE_SERVICE_ROLE_KEY;
 if(typeof secret!=='string'||!secret||[10,13,0].some(code=>secret.includes(String.fromCharCode(code))))throw Error('Dedicated Legacy 83 server credential is required');
 if(!secret.startsWith('sb_secret_')){
  let claims;try{claims=JSON.parse(Buffer.from(secret.split('.')[1],'base64url').toString());}catch{throw Error('Invalid dedicated server credential');}
  if(claims.role!=='service_role'||claims.ref!==ref)throw Error('Dedicated server credential authority mismatch');
 }
 return {SUPABASE_SERVICE_ROLE_KEY:secret};
}
export async function verifyLegacy83Runtime(config,fetcher=fetch){
 const key=config.SUPABASE_SERVICE_ROLE_KEY;
 if(!key)throw Error('Dedicated Legacy 83 server credential is required');
 const headers={apikey:key};if(!key.startsWith('sb_secret_'))headers.Authorization='Bearer '+key;
 // Validate the dedicated REST schema before an image can be deployed.
 // Zero-row requests exercise PostgREST's column checks without reading learner data.
 for(const [table,columns] of [
  ['academy_courses','id,slug,title,description,is_published,created_at'],
  ['academy_lessons','id,course_id,title,position,body,is_published,requires_practice'],
  ['academy_practice','user_id,lesson_id,response,submitted,revision,updated_at,academy_lessons(title,academy_courses(title))'],
  ['academy_enrollments','id,user_id,course_id,status,enrolled_at,academy_courses(title,is_published)'],
  ['academy_lesson_progress','user_id,lesson_id'],
  ['academy_assessments','id,course_id,title,passing_score,is_published'],
  ['academy_assessment_questions','id,assessment_id,position,prompt,options,correct_index,explanation'],
  ['academy_certificates','user_id,course_id,certificate_number,issued_at'],
  ['events','id,title,slug,description,location,starts_at,ends_at,registration_url,is_published,updated_at'],
  ['contact_submissions','id,name,email,phone,company,message,status,created_at'],
  ['quiz_responses','id,name,email,scores,result,answers,created_at,consent_to_contact']
 ]){
  const target='https://'+ref+'.supabase.co/rest/v1/'+table+'?select='+columns+'&limit=0';
  const reason='Dedicated runtime database connection failed for '+table;
  let response;
  try {
   response=await fetcher(target,{headers,redirect:'error',signal:AbortSignal.timeout(15000)});
  } catch(error) {
   const timeout=error?.name==='TimeoutError'||error?.name==='AbortError';
   throw Error(reason+(timeout?' (timeout)':' (transport error)'));
  }
  if(!response.ok){
   const cause=[401,403].includes(response.status)?'check runtime access':
    response.status>=500?'check service availability':'check schema migrations and column access';
   throw Error(reason+' (HTTP '+response.status+', '+cause+')');
  }
 }
 return true;
}
