import {pathToFileURL} from 'node:url';
export const portalRoles=['APPRENTICE','HOST_SHOP','LEARNER','PROGRAM_HOLDER','EMPLOYER','INSTRUCTOR','STAFF','CASE_MANAGER','ADMIN'];
export function requirePortalIdentities(env=process.env, scope='portal') {
  if (!['portal','hvac-learner'].includes(scope)) throw Error('E2E_UNKNOWN_IDENTITY_SCOPE');
  const production = env.PORTAL_E2E_SECRET_SCOPE === 'production';
  const hvac = scope === 'hvac-learner';
  const employerOnly = env.EMPLOYER_ONLY === 'true';
  if (hvac && (!production || employerOnly)) throw Error('HVAC_E2E_SCOPE_MISMATCH');
  const roles = hvac ? ['LEARNER'] : employerOnly ? ['EMPLOYER'] : portalRoles;
  const missing=roles.flatMap(role=>['EMAIL','PASSWORD'].map(kind=>`E2E_${role}_${kind}`)).filter(key=>!env[key]?.trim());
  if (missing.length) {
    const secretNames = production ? missing.map(key => `PRODUCTION_${key}`) : missing;
    throw Error('E2E_FIXTURES_MISSING:' + secretNames.join(','));
  }
  if (production) {
    if (env.NEXT_PUBLIC_SUPABASE_URL?.trim().replace(/\/$/, '') !== 'https://cuxzzpsyufcewtmicszk.supabase.co') {
      throw Error('PRODUCTION_E2E_SUPABASE_TARGET_MISMATCH');
    }
    const emailFor = role => env[`E2E_${role}_EMAIL`]?.trim().toLowerCase();
    const addresses = portalRoles.map(emailFor).filter(Boolean);
    // A focused employer run needs only its own credentials, but must not
    // sign in with an identity also assigned to another configured role.
    const hasDuplicate = employerOnly
      ? addresses.filter(address => address === emailFor('EMPLOYER')).length > 1
      : new Set(addresses).size !== addresses.length;
    if (hasDuplicate) throw Error('PRODUCTION_E2E_ROLE_IDENTITIES_MUST_BE_DISTINCT');
  }
  return {roles:roles.length,credentialsComplete:true};
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href) {
  try {
    const args = process.argv.slice(2);
    if (args.length && (args.length !== 1 || args[0] !== '--hvac-learner')) throw Error('E2E_UNKNOWN_IDENTITY_SCOPE');
    console.log(JSON.stringify(requirePortalIdentities(process.env, args.length ? 'hvac-learner' : 'portal')));
  }
  catch(error){console.error(error.message);process.exitCode=1;}
}
