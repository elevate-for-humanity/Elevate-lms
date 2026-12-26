import { execFileSync } from 'node:child_process';

const project = 'elegant-racer-299721';
// Scratch overrides exist only for self-heal provisioning proofs; production
// runs always use the defaults below.
const name = process.env.CLOUD_BUDGET_NAME_OVERRIDE || 'Elevate admin cloud $90 warning';
const amountUnits = process.env.CLOUD_BUDGET_AMOUNT_UNITS_OVERRIDE || '100';
const topic = `projects/${project}/topics/${process.env.CLOUD_BUDGET_TOPIC_ID_OVERRIDE || 'elevate-admin-cloud-budget'}`;
const subscription = `projects/${project}/subscriptions/${process.env.CLOUD_BUDGET_SUBSCRIPTION_ID_OVERRIDE || 'elevate-admin-cloud-budget'}`;
const gc = args => execFileSync('gcloud', [...args, '--project='+project, '--quiet'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], timeout: 120000 }).trim();
const read = args => JSON.parse(gc([...args, '--format=json']));

// Authority design (Dec 24, 2026, owner order): this leg runs ONLY as the
// dedicated identity elevate-budget-config@elevateforhumanity (see the
// cloud-budget-alerts workflow). That identity holds budgets-only billing
// rights (roles/billing.costsManager on the one linked billing account) plus
// a narrow project role covering this topic/subscription — nothing else. The
// general deploy identity holds NO billing authority and must never be given
// any; do not move these grants onto it. This script never changes payment
// methods, spend caps or billing enablement.
gc(['services', 'enable', 'billingbudgets.googleapis.com', 'pubsub.googleapis.com']);
const billing = read(['billing', 'projects', 'describe', project]);
if (!/^billingAccounts\/[A-Z0-9]{6}-[A-Z0-9]{6}-[A-Z0-9]{6}$/.test(billing.billingAccountName ?? '')) throw Error('Linked billing account is unavailable');
const access = gc(['auth', 'print-access-token']);
async function api(url, method='GET', body) {
  const response = await fetch(url, { method, headers: { authorization: 'Bearer '+access, 'content-type': 'application/json' },
    body: body ? JSON.stringify(body) : undefined, signal: AbortSignal.timeout(30000), redirect: 'error' });
  if (!response.ok) throw Error(`Cloud budget API ${method} failed: HTTP ${response.status}`);
  return response.json();
}
const base = 'https://billingbudgets.googleapis.com/v1/'+billing.billingAccountName+'/budgets';
const budgets = [];
let pageToken;
do {
  const page = await api(base+'?scope=projects%2F484736877039&pageSize=100'+(pageToken ? '&pageToken='+encodeURIComponent(pageToken) : ''));
  budgets.push(...(page.budgets ?? [])); pageToken=page.nextPageToken;
} while (pageToken);
const matching = budgets.filter(b => b.displayName === name);
if (matching.length > 1 || matching[0]?.spendCap) throw Error('Existing budget ownership requires review');
const topics = read(['pubsub', 'topics', 'list']);
let current = topics.find(t => t.name === topic);
if (current && current.labels?.elevate_component !== 'cloud_budget') throw Error('Existing topic ownership requires review');
if (!current) gc(['pubsub', 'topics', 'create', topic, '--labels=elevate_component=cloud_budget']);
// Google's budget service identity must hold publisher on the topic or the
// Budgets API refuses to attach the topic to a budget (the caller gets a
// bare 403). Ensure the binding on every run so a fresh topic self-heals.
const topicPolicy = read(['pubsub', 'topics', 'get-iam-policy', topic]);
if (!topicPolicy.bindings?.some(b => b.role === 'roles/pubsub.publisher' && b.members?.includes('serviceAccount:billing-budget-alert@system.gserviceaccount.com'))) {
  gc(['pubsub', 'topics', 'add-iam-policy-binding', topic, '--member=serviceAccount:billing-budget-alert@system.gserviceaccount.com', '--role=roles/pubsub.publisher']);
}
const subscriptions = read(['pubsub', 'subscriptions', 'list']);
current = subscriptions.find(s => s.name === subscription);
if (current && (current.topic !== topic || current.labels?.elevate_component !== 'cloud_budget' || current.pushConfig?.pushEndpoint)) throw Error('Existing subscription ownership requires review');
if (!current) gc(['pubsub', 'subscriptions', 'create', subscription, '--topic='+topic, '--labels=elevate_component=cloud_budget', '--message-retention-duration=7d', '--expiration-period=never']);
const admin = read(['run', 'services', 'describe', 'elevate-admin-migration', '--region=us-central1']);
const identity = admin.spec?.template?.spec?.serviceAccountName;
const expectedIdentity = 'elevate-admin-runtime@' + project + '.iam.gserviceaccount.com';
if (identity !== expectedIdentity) throw Error('Admin service identity drifted from the approved runtime account');
 // This consumer can read only this budget subscription; no project-wide role.
const subscriberMember = 'serviceAccount:' + expectedIdentity;
const subscriberBinding = policy => policy.bindings?.some(binding =>
  binding.role === 'roles/pubsub.subscriber' &&
  !binding.condition &&
  binding.members?.includes(subscriberMember)
);
const beforeSubscriptionPolicy = read(['pubsub', 'subscriptions', 'get-iam-policy', subscription]);
if (!subscriberBinding(beforeSubscriptionPolicy)) {
  gc(['pubsub', 'subscriptions', 'add-iam-policy-binding', subscription,
      '--member=' + subscriberMember, '--role=roles/pubsub.subscriber', '--condition=None']);
}
const verifiedSubscriptionPolicy = read(['pubsub', 'subscriptions', 'get-iam-policy', subscription]);
if (!subscriberBinding(verifiedSubscriptionPolicy)) throw Error('Cloud budget subscriber binding readback failed');
const desired = {
  displayName: name,
  budgetFilter: { projects: ['projects/484736877039'], calendarPeriod: 'MONTH', creditTypesTreatment: 'INCLUDE_ALL_CREDITS' },
  amount: { specifiedAmount: { currencyCode: 'USD', units: amountUnits } },
  thresholdRules: [
    { thresholdPercent: 0.9, spendBasis: 'CURRENT_SPEND' },
    { thresholdPercent: 1, spendBasis: 'CURRENT_SPEND' },
    { thresholdPercent: 0.9, spendBasis: 'FORECASTED_SPEND' },
  ],
  notificationsRule: { pubsubTopic: topic, schemaVersion: '1.0', disableDefaultIamRecipients: false, enableProjectLevelRecipients: true },
};
const saved = matching[0]
  ? await api('https://billingbudgets.googleapis.com/v1/'+matching[0].name+'?updateMask=budgetFilter,amount,thresholdRules,notificationsRule', 'PATCH', { ...desired, name: matching[0].name, etag: matching[0].etag })
  : await api(base, 'POST', desired);
const verified = await api('https://billingbudgets.googleapis.com/v1/'+saved.name);
if (verified.amount?.specifiedAmount?.units !== amountUnits || verified.amount?.specifiedAmount?.currencyCode !== 'USD' ||
    !verified.thresholdRules?.some(t => t.thresholdPercent === 0.9 && t.spendBasis === 'CURRENT_SPEND') ||
    verified.notificationsRule?.pubsubTopic !== topic || verified.notificationsRule?.disableDefaultIamRecipients === true) throw Error('Cloud budget readback failed');
console.log(JSON.stringify({ configured: true, warningUSD: 90, monthlyBudgetUSD: Number(amountUnits), emailAlerts: true, dashboardSubscription: true, billingEnabled: billing.billingEnabled }));
