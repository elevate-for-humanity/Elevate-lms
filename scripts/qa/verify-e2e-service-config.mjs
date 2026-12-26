/**
 * Fail closed before monorepo browser E2E when GitHub test-service
 * configuration cannot exercise the real authenticated user journeys.
 * This validates test infrastructure only; it never reads/logs secret values
 * or contacts (or writes to) Supabase/Google production.
 */
export function auditE2EServiceConfiguration(env = process.env, { infrastructureOnly = false } = {}) {
  const required = [
    'NEXT_PUBLIC_SUPABASE_URL',
    'NEXT_PUBLIC_SUPABASE_ANON_KEY',
    'SUPABASE_SERVICE_ROLE_KEY',
  ];
  if (!infrastructureOnly) required.push(
    'TEST_ADMIN_EMAIL', 'TEST_ADMIN_PASSWORD',
    'TEST_STUDENT_EMAIL', 'TEST_STUDENT_PASSWORD',
    'TEST_PROGRAM_HOLDER_EMAIL', 'TEST_PROGRAM_HOLDER_PASSWORD',
    'E2E_ADMIN_EMAIL', 'E2E_ADMIN_PASSWORD',
    'E2E_PROGRAM_HOLDER_EMAIL', 'E2E_PROGRAM_HOLDER_PASSWORD',
    'E2E_HOST_SHOP_EMAIL', 'E2E_HOST_SHOP_PASSWORD',
    'E2E_APPRENTICE_EMAIL', 'E2E_APPRENTICE_PASSWORD',
    'E2E_EMPLOYER_EMAIL', 'E2E_EMPLOYER_PASSWORD',
    'E2E_INSTRUCTOR_EMAIL', 'E2E_INSTRUCTOR_PASSWORD',
    'E2E_STAFF_EMAIL', 'E2E_STAFF_PASSWORD',
    'E2E_CASE_MANAGER_EMAIL', 'E2E_CASE_MANAGER_PASSWORD',
  );
  const missing = required.filter(key => !String(env[key] ?? '').trim());
  const failures = [];
  if (missing.length) failures.push('E2E_REQUIRED_TEST_CONFIGURATION_MISSING: ' + missing.join(', '));
  const url = String(env.NEXT_PUBLIC_SUPABASE_URL ?? '').trim();
  if (url) {
    try {
      const parsed = new URL(url);
      if (parsed.protocol !== 'https:' || !parsed.hostname.endsWith('.supabase.co')) {
        failures.push('E2E_SUPABASE_TEST_URL_INVALID');
      }
      // The broad E2E suite includes tests that write applications and user
      // data via service role. Prevent a PR's local dev servers from silently
      // modifying the live student database. Production acceptance requires
      // its *separate*, disposable-identity, data-scoped workflow.
      if (parsed.hostname === 'cuxzzpsyufcewtmicszk.supabase.co') {
        failures.push('E2E_LOCAL_TESTS_TARGET_PRODUCTION_SUPABASE');
      }
    } catch {
      failures.push('E2E_SUPABASE_TEST_URL_INVALID');
    }
  }
  // This gate certifies all three apps. A hidden app-selection override would
  // silently omit whole mandatory suites and misrepresent green acceptance.
  if (String(env.PLAYWRIGHT_APPS ?? '').trim()) {
    failures.push('E2E_FULL_SUITE_APP_SELECTION_OVERRIDE_UNEXPECTED');
  }
  for (const key of ['PLAYWRIGHT_BASE_URL','PLAYWRIGHT_MARKETING_URL','PLAYWRIGHT_ADMIN_URL','PLAYWRIGHT_LMS_URL']) {
    if (String(env[key] ?? '').trim()) {
      failures.push('E2E_LOCAL_SERVER_ORIGIN_OVERRIDE_UNEXPECTED: ' + key);
    }
  }
  // In CI, the workflows that run the local three-server suite must pin
  // every app origin to the job's localhost servers at the job level.
  // Playwright's webServer spawn pins them only for its own children; any
  // other process (global setup, provisioning helpers, a server started
  // outside that spawn) otherwise falls back to the production hosts
  // baked into lib/routing and lib/utils/site-urls, and test redirects
  // silently target the live site. Fail here, before browsers start.
  if (String(env.CI ?? '').trim()) {
    const localOriginPins = {
      NEXT_PUBLIC_SITE_URL: 'http://localhost:3000',
      NEXT_PUBLIC_MARKETING_URL: 'http://localhost:3000',
      NEXT_PUBLIC_ADMIN_URL: 'http://localhost:3001',
      NEXT_PUBLIC_LMS_URL: 'http://localhost:3002',
      NEXT_PUBLIC_APP_URL: 'http://localhost:3002',
    };
    for (const [key, expected] of Object.entries(localOriginPins)) {
      if (String(env[key] ?? '').trim() !== expected) {
        failures.push('E2E_LOCAL_SERVER_ORIGIN_PIN_MISSING: ' + key);
      }
    }
  }
  return {ok:failures.length===0,missing,failures};
}

/** Read schema only; limit(0) never fetches applicant or document records. */
export async function auditE2EApplicationDocumentSchema(db) {
  const contracts = {
    applications: 'id,first_name,last_name,phone,email,normalized_email,normalized_phone,city,state,address,zip,program_id,program_interest,program_slug,support_notes,status,source,contact_preference,transfer_hours_claimed,funding_type,funding_eligibility_status,reference_number,type,intake_stage,metadata,payment_status,payment_provider,payment_amount_cents,payment_received_at,date_of_birth,county_of_residence,household_income,family_size,modality_preference',
    notifications: 'id,user_id,type,title,message,action_url,action_label,metadata,idempotency_key,read,created_at,tenant_id,link,read_at,course_id,data,notification_type,priority,recipient_type,status',
    lesson_progress: 'id,user_id,lesson_id,course_id,enrollment_id,completed,completed_at,time_spent_seconds,updated_at',
    documents: 'id,user_id,application_id,uploaded_by,owner_type,owner_id,document_type,file_name,file_size,file_size_bytes,file_url,file_path,mime_type,status,verification_status,verified,rejection_reason,title,requirement_id,metadata,created_at,updated_at',
    document_requirements: 'id,role,document_type,name,description,instructions,is_required,required,accepted_formats,max_file_size,due_stage,program_id',
    jri_participants: 'id,user_id,program,status,enrolled_at,employment_status',
    program_integrity: 'id,slug,integrity_score,failing_checks',
    studio_conversations: 'id,user_id,title,messages,config,updated_at',
    follow_up_reminders: 'id,application_id,lead_id,status,due_at',
    staff_notifications: 'id,type,title,message,metadata',
    email_logs: 'id,recipient_email,subject,status,metadata',
    products: 'id,slug,name,price,price_cents,is_active',
    microcourses: 'id,provider_id,slug,retail_price_cents,status',
    microcourse_providers: 'id,provider_key,display_name,active',
  };
  const results = await Promise.all(Object.entries(contracts).map(async ([table, columns]) => {
    const { error } = await db.from(table).select(columns).limit(0);
    return error ? `E2E_APPLICATION_DOCUMENT_SCHEMA_INVALID: ${table} (${error.code || 'query failed'})` : null;
  }));
  const failures = results.filter(Boolean);
  return { ok: failures.length === 0, failures };
}

/** Check the real public catalog boundary with the QA anon key; no records are returned. */
export async function auditE2EPublicCatalog(anonDb) {
  try {
    const result = await anonDb.rpc('get_public_microcourse_catalog').limit(0);
    if (result?.error || !Array.isArray(result?.data) || result.data.length !== 0) {
      return { ok: false, failures: ['E2E_PUBLIC_CATALOG_RPC_UNAVAILABLE'] };
    }
    return { ok: true, failures: [] };
  } catch {
    return { ok: false, failures: ['E2E_PUBLIC_CATALOG_RPC_UNAVAILABLE'] };
  }
}

/** The QA-only RPC reads catalogs, never participant or other application rows. */
export async function auditE2EDatabaseSecurity(db) {
  let result;
  try {
    result = await db.rpc('qa_database_security_findings');
  } catch {
    return { ok: false, failures: ['E2E_DATABASE_SECURITY_CHECK_UNAVAILABLE'] };
  }
  if (result?.error) {
    return { ok: false, failures: ['E2E_DATABASE_SECURITY_CHECK_UNAVAILABLE'] };
  }
  if (!Array.isArray(result?.data) || result.data.some(row =>
    !row || typeof row.issue !== 'string' || !/^QA_[A-Z0-9_]+$/.test(row.issue)
    || typeof row.object_name !== 'string' || !row.object_name.length
    || row.object_name.length > 300 || /[\r\n\0]/.test(row.object_name)
  )) {
    return { ok: false, failures: ['E2E_DATABASE_SECURITY_RESULT_INVALID'] };
  }
  const failures = result.data.map(row =>
    `E2E_DATABASE_SECURITY_INVALID: ${row.issue} (${row.object_name})`,
  );
  return { ok: failures.length === 0, failures };
}

if (process.argv[1] && import.meta.url === new URL('file://' + process.argv[1]).href) {
  const result = auditE2EServiceConfiguration(process.env, {
    infrastructureOnly: process.argv.includes('--infrastructure-only'),
  });
  if (!result.ok) {
    for (const issue of result.failures) console.error('[e2e-preflight] ' + issue);
    console.error('[e2e-preflight] No browser execution or production data mutation was attempted.');
    process.exitCode = 1;
  } else {
    console.info('[e2e-preflight] Isolated QA origin, required credentials for this phase, and local three-service routing: configured.');
    const { createClient } = await import('@supabase/supabase-js');
    const db = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL, process.env.SUPABASE_SERVICE_ROLE_KEY, {
      auth: { persistSession: false, autoRefreshToken: false },
    });
    const security = await auditE2EDatabaseSecurity(db);
    if (!security.ok) {
      for (const issue of security.failures) console.error('[e2e-preflight] ' + issue);
      process.exitCode = 1;
    } else {
      console.info('[e2e-preflight] Public-table RLS and JRI access boundaries: verified without reading records.');
    }
    const anonDb = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL, process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY, {
      auth: { persistSession: false, autoRefreshToken: false },
    });
    const catalog = await auditE2EPublicCatalog(anonDb);
    if (!catalog.ok) {
      for (const issue of catalog.failures) console.error('[e2e-preflight] ' + issue);
      process.exitCode = 1;
    }
    const schema = await auditE2EApplicationDocumentSchema(db);
    if (!schema.ok) {
      for (const issue of schema.failures) console.error('[e2e-preflight] ' + issue);
      process.exitCode = 1;
    } else {
      console.info('[e2e-preflight] Application document list and upload schema: verified without reading records.');
    }
  }
}
