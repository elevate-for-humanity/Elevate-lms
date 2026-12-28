import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

const root = process.cwd();
const failures = [];

function read(path) {
  const full = join(root, path);
  if (!existsSync(full)) {
    failures.push(`missing required payment file: ${path}`);
    return '';
  }
  return readFileSync(full, 'utf8');
}

function requireText(path, text, message) {
  const content = read(path);
  if (content && !content.includes(text)) failures.push(message || `${path} missing ${text}`);
}

function forbidText(path, text, message) {
  const content = read(path);
  if (content && content.includes(text)) failures.push(message || `${path} must not contain ${text}`);
}

const affirmCapture = 'apps/lms/app/api/affirm/capture/route.ts';
const enrollmentActivator = 'lib/enrollment/create-enrollment.ts';
const platformCheckout = 'apps/marketing/app/api/store/platform-checkout/route.ts';
const billingPortal = 'apps/marketing/app/api/store/billing-portal/route.ts';
const quickBooksWebhook = 'apps/marketing/app/api/webhooks/quickbooks/route.ts';
const fulfillment = 'lib/billing/fulfillment.ts';
const featureCatalog = 'lib/platform/feature-catalog.ts';
const unifiedCourseMigration =
  'supabase/migrations/20260822101500_add_unified_course_platform_addon.sql';

for (const path of [
  affirmCapture,
  enrollmentActivator,
  platformCheckout,
  billingPortal,
  quickBooksWebhook,
  fulfillment,
  featureCatalog,
  unifiedCourseMigration,
])
  read(path);

// Affirm financing was RESTORED by the owner's Dec 24, 2026 ruling (the
// PR #3420 retirement is superseded): the stored credentials proved a
// genuine production pair and the routes/button were restored with the
// environment corrected to production. The capture endpoint's contract is
// now the guarded restoration: a financed payment must stay bound to its
// application, must match the canonical catalog price, and may activate an
// enrollment only through the canonical payment activator.
requireText(
  affirmCapture,
  'Invalid Affirm checkout token',
  'Affirm capture must require a valid checkout token',
);
requireText(
  affirmCapture,
  'Invalid enrollment context',
  'Affirm capture must require the application enrollment context',
);
requireText(
  affirmCapture,
  'No canonical self-pay price found',
  'Affirm capture must verify the canonical catalog price before charging',
);
requireText(
  affirmCapture,
  'authorizeCharge',
  'Affirm capture must authorize the charge',
);
requireText(
  affirmCapture,
  'captureCharge',
  'Affirm capture must capture the authorized charge',
);
requireText(
  affirmCapture,
  'createEnrollmentFromPayment',
  'Affirm capture must activate enrollments through the canonical activator',
);
requireText(
  enrollmentActivator,
  "payment_status: 'paid'",
  'Canonical payment enrollment must persist paid status',
);
requireText(
  enrollmentActivator,
  'payment_provider: paymentProvider',
  'Canonical payment enrollment must persist payment provider',
);

// Platform checkout: authenticated workspace billing, canonical catalog pricing,
// QuickBooks invoice + recurring schedule creation, and duplicate-billing protection.
// Verify the shared refresh-aware server auth boundary rather than requiring
// each route to duplicate a bare auth.getUser() call. Preserve explicit denial
// of missing identity and temporary verifier failure before any billing action.
function requireVerifiedBillingSession(path, client, denial, nextAction) {
  const route = read(path);
  const checks = [
    "import { getVerifiedUser } from '@/lib/auth/resolve-session'",
    `const verifiedSession = await getVerifiedUser(${client});`,
    "if (verifiedSession.status === 'verification_unavailable')",
    "{ status: 503, headers: { 'Retry-After': '30' } }",
    denial,
    "return NextResponse.json({ error: 'Authentication required' }, { status: 401 });",
    nextAction,
  ];
  let previous = -1;
  for (const check of checks) {
    const index = route.indexOf(check, previous + 1);
    if (index < 0) {
      failures.push(`${path}: verified billing session contract missing or out of order: ${check}`);
      return;
    }
    previous = index;
  }
}
requireText('lib/auth/resolve-session.ts', 'await supabase.auth.getUser()', 'Shared billing session must verify identity with the auth provider');
requireText('lib/auth/resolve-session.ts', 'const retry = await tryGetUser(supabase)', 'A refreshed billing session must be reverified');
requireText('lib/auth/resolve-session.ts', "status: 'verification_unavailable', user: null", 'Temporary auth failure must not grant a billing identity');
requireVerifiedBillingSession(
  platformCheckout,
  'supabase',
  'if (authError || !user?.id || !user.email)',
  'const body = await request.json()',
);
requireText(
  platformCheckout,
  'resolveBillingOrganizationId',
  'Platform checkout must bind billing to the canonical organization',
);
requireText(
  platformCheckout,
  'getBasePlan(planId)',
  'Platform checkout must resolve canonical plan pricing',
);
requireText(
  platformCheckout,
  'addonSlugs.map(getAddOn)',
  'Platform checkout must resolve canonical add-on pricing',
);
requireText(
  platformCheckout,
  "['active', 'trialing'].includes(existing.status || '')",
  'Platform checkout must detect an existing active/trial subscription',
);
requireText(
  platformCheckout,
  'existing?.provider_subscription_id',
  'Platform checkout must detect an existing provider subscription',
);
requireText(
  platformCheckout,
  'preventing duplicate billing',
  'Provider cutover must block duplicate billing',
);
requireText(
  platformCheckout,
  'createFullPaymentOrder({',
  'Platform checkout must create the canonical full-payment order',
);
// Full payment is collected up front through createFullPaymentOrder. Every
// subscription route must open that order with its delivery type recorded
// on the fulfillment payload, and only a verified paid worker may create
// a renewal schedule.
const subscriptionCheckouts = [
  [platformCheckout, 'platform_subscription'],
  ['apps/marketing/app/api/apps/upgrade/route.ts', 'individual_app_subscription'],
  ['apps/marketing/app/api/apps/course-builder/checkout/route.ts', 'course_builder_subscription'],
];
// Host shops are FREE by the owner's ruling (Dec 27, 2026): no subscription,
// tier, or checkout may exist for them. The host-shop subscription checkout
// and its tier module were removed deliberately, so this contract asserts
// their ABSENCE — the apparatus must not return — instead of requiring the
// checkout to exist.
for (const absentPath of [
  'apps/marketing/app/api/host-shop/subscription/checkout/route.ts',
  'lib/billing/host-shop-tiers.ts',
]) {
  if (existsSync(join(root, absentPath))) {
    failures.push(`Host-shop billing apparatus must not exist (host shops are free): ${absentPath}`);
  }
}
const workerPath = 'lib/billing/handlers/process-billing-fulfillment.ts';
const renewalMigration = 'supabase/migrations/20261206212100_preserve_paid_store_renewal_coverage.sql';
for (const [path, type] of subscriptionCheckouts) {
  requireText(path, `fulfillmentType: '${type}'`, `${type} checkout must record its delivery type on the fulfillment payload`);
  const checkout = read(path);
  if (!/createFullPaymentOrder\(\{/.test(checkout))
    failures.push(`${type} must open its canonical full-payment order`);
  if (/\.from\(\s*['"]billing_schedules['"]\s*\)\s*\.\s*(insert|upsert|update|delete)\s*\(|\.rpc\(\s*['"]schedule_paid_store_subscription['"]/.test(checkout))
    failures.push(`${type} initiated a billing schedule before payment`);
  requireText(workerPath, `'${type}'`, `${type} must be dispatched by the paid worker`);
}
const verifiedSteps = [
  "invoice.data?.status !== 'paid'",
  'await fulfillPaidBillingInvoice(db,',
  "await db.rpc('schedule_paid_store_subscription', { p_invoice_id: job.billing_invoice_id })",
  /if\s*\(schedule\.error\s*\|\|\s*!schedule\.data\)\s*(?:\{\s*)?throw\s+new\s+Error\(/,
  ".update({ status: 'completed'",
];
const worker = read(workerPath);
let previousStep = -1;
for (const step of verifiedSteps) {
  const tail = worker.slice(previousStep + 1);
  const offset = typeof step === 'string' ? tail.indexOf(step) : tail.search(step);
  const index = offset < 0 ? -1 : previousStep + 1 + offset;
  if (index < 0) {
    failures.push('Subscription renewal must complete after verified paid delivery and before acknowledging the job');
    break;
  }
  previousStep = index;
}
for (const constraint of [
  "invoice.provider IS DISTINCT FROM 'quickbooks'", "invoice.status IS DISTINCT FROM 'paid'",
  'invoice.paid_at IS NULL', "nullif(invoice.provider_invoice_id,'') IS NULL",
  'invoice.customer_external_key IS DISTINCT FROM buyer_key',
  "terms->>'amount_cents' IS DISTINCT FROM invoice.total_cents::text",
  "IF invoice.billing_schedule_id IS NOT NULL OR invoice.idempotency_key LIKE 'schedule:%' THEN",
  "schedule.store_checkout_invoice_id=invoice.id OR schedule.status NOT IN ('active','canceled')",
  "schedule.status='canceled' AND (schedule.updated_at IS NULL OR invoice.created_at <= schedule.updated_at)",
  "schedule.provider_status IS DISTINCT FROM 'not_configured'", "'active','manual_invoice','none'",
  'REVOKE ALL ON FUNCTION public.schedule_paid_store_subscription(uuid) FROM PUBLIC,anon,authenticated',
  'GRANT EXECUTE ON FUNCTION public.schedule_paid_store_subscription(uuid) TO service_role',
]) requireText(renewalMigration, constraint, `Missing paid renewal database invariant: ${constraint}`);
requireText(
  platformCheckout,
  'addon.hiddenFromMarketplace',
  'Platform checkout must block hidden legacy add-ons from new purchase',
);
requireText(
  platformCheckout,
  "error: 'One or more add-ons are unavailable'",
  'Legacy add-on checkout rejection must remain explicit',
);

// Unified Course Creation & Learning Platform must resolve through one canonical
// commercial code and grant the complete builder/factory/LMS/certificate bundle.
requireText(
  featureCatalog,
  "'course-creation-learning-platform': 'course-creation-learning-platform'",
  'Unified course product must normalize to its canonical add-on code',
);
requireText(
  featureCatalog,
  "'course-creation-learning-platform': [",
  'Unified course product must have a code-side entitlement fallback',
);
requireText(
  featureCatalog,
  'PlatformFeature.COURSE_BUILDER',
  'Unified course product must grant Course Builder',
);
requireText(
  featureCatalog,
  'PlatformFeature.COURSE_FACTORY',
  'Unified course product must grant Course Factory',
);
requireText(featureCatalog, 'PlatformFeature.LMS', 'Unified course product must grant LMS');
requireText(
  featureCatalog,
  'PlatformFeature.CERTIFICATES',
  'Unified course product must grant certificates',
);
requireText(
  unifiedCourseMigration,
  "'course-creation-learning-platform'",
  'Database catalog must seed the unified course product',
);
requireText(
  unifiedCourseMigration,
  "array['course_builder','course_factory','ai_content','lms','certificates']",
  'Database entitlement bundle must match the unified course product',
);

// Canonical provider-neutral payment lifecycle: QuickBooks webhook queues
// fulfillment and fulfillment activates the purchased resource.
requireText(
  quickBooksWebhook,
  'billing_fulfillment_jobs',
  'QuickBooks webhook must queue canonical fulfillment jobs',
);
requireText(
  quickBooksWebhook,
  "provider: 'quickbooks'",
  'QuickBooks webhook must identify the active provider',
);
requireText(
  fulfillment,
  "job.fulfillment_type === 'program_enrollment'",
  'Fulfillment must activate program enrollments',
);
requireText(
  fulfillment,
  "job.fulfillment_type === 'testing_booking'",
  'Fulfillment must create paid testing bookings',
);
requireText(
  fulfillment,
  "job.fulfillment_type === 'individual_app_subscription'",
  'Fulfillment must activate individual app subscriptions',
);
requireText(
  fulfillment,
  "job.fulfillment_type === 'testing_enforcement'",
  'Fulfillment must clear paid testing enforcement fees',
);

// The portal is a same-Store navigation endpoint. Authorization belongs at the
// customer data/action boundary and must support individual buyers without a tenant.
const customerBilling = 'lib/store/customer-billing.ts';
const billingManagement = 'apps/marketing/app/api/store/account/billing/route.ts';
requireVerifiedBillingSession(
  billingPortal,
  'sessionClient',
  'if (error || !user?.id)',
  "url: 'https://store.elevateforhumanity.org/store/account/billing'",
);
requireText(
  billingPortal,
  'https://store.elevateforhumanity.org/store/account/billing',
  'Store billing must stay in the Store account workspace',
);
requireText(
  customerBilling,
  ".eq('user_id', userId)",
  'Billing ownership must bind to the verified user',
);
requireText(
  customerBilling,
  ".in('role', ['owner', 'admin'])",
  'Organization invoices require an explicit owner/admin membership',
);
requireText(customerBilling, ".eq('status', 'active')", 'New tenant memberships must be active');
requireText(
  customerBilling,
  ".in('customer_external_key', keys)",
  'Invoices and schedules must be scoped to verified billing identities',
);
requireText(
  customerBilling,
  'const keys = [`user:${userId}`]',
  'Individual customers must retain their own billing identity',
);
requireText(
  billingManagement,
  'apiRequireRoles(request, ALL_AUTHENTICATED_ROLES)',
  'Invoice-schedule changes must use the shared account/MFA guard',
);
requireText(
  billingManagement,
  ".in('customer_external_key', keys)",
  'Cancellation must not cross customer or organization boundaries',
);
requireText(
  billingManagement,
  ".eq('collection_mode', 'manual_invoice')",
  'Manual invoice cancellation must not silently claim to cancel a legacy automatic agreement',
);

if (failures.length) {
  console.error('[payment-lifecycle-contract] FAILED');
  for (const failure of [...new Set(failures)]) console.error(`- ${failure}`);
  process.exit(1);
}

console.log('[payment-lifecycle-contract] PASS');
console.log(
  'Affirm financing restored (owner ruling Dec 24, 2026) with guarded capture + full-payment checkout + provider-neutral fulfillment contracts are canonical',
);
