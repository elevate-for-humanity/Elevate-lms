// @vitest-environment node
import { beforeAll, afterAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { PGlite } from '@electric-sql/pglite';
import { readFileSync } from 'node:fs';
import { fulfillPaidBillingInvoice } from '@/lib/billing/fulfillment';
import { getOrganizationFeatures } from '@/lib/platform/organization-features';
import {
  customerCourseAccess,
  CustomerCourseAccessError,
} from '@/lib/course-builder/customer-access';
import { getIndividualAppCatalog } from '@/lib/apps/individual-app-plans';
import { COMMERCE_CATALOG } from '@/lib/store/commerce-catalog';
import { COURSE_BUILDER_MONTHLY_PRICE } from '@/lib/course-builder/offer';

vi.mock('@/lib/platform/orchestration/events', () => ({
  PlatformEventType: { ENTITLEMENT_REFRESHED: 'entitlement.refreshed' },
  emitPlatformEvent: async () => {},
}));
vi.mock('@/lib/supabase/admin', () => ({
  requireAdminClient: async () => client,
  createAdminClient: () => client,
}));
vi.mock('@/lib/audit-context', () => ({ setAuditContext: async () => {} }));

const buyer = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const stranger = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const unentitledOwner = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';
const invoice1 = '11111111-1111-4111-8111-111111111111';
const invoice2 = '22222222-2222-4222-8222-222222222222';
const invoice3 = '33333333-3333-4333-8333-333333333333';
const invoice4 = '44444444-4444-4444-8444-444444444444';
const paidAt = '2026-11-30T12:00:00.000Z';
const renewalPaidAt = '2026-12-30T12:00:00.000Z';

let db: PGlite;

/** PostgREST-shaped transport over the real test database (no billing logic mocked). */
function pgliteClient(database: () => PGlite) {
  return {
    rpc: async (name: string, args: Record<string, unknown>) => {
      if (name !== 'apply_paid_course_builder_subscription')
        throw new Error(`Unexpected RPC ${name}`);
      const entries = Object.entries(args);
      try {
        const call = `public.${name}(${entries.map(([key], i) => `${key} => $${i + 1}`).join(',')})`;
        const result = await database().query<any>(`SELECT ${call} AS result`, entries.map(([, v]) => v));
        return { data: result.rows[0].result, error: null };
      } catch (error) {
        return { data: null, error: { message: (error as Error).message } };
      }
    },
    from: (table: string) => {
      let selection = '*';
      const eqs: Array<[string, unknown]> = [];
      const ins: Array<[string, unknown[]]> = [];
      let order: [string, boolean] | null = null;
      let limit: number | null = null;
      const execute = async (single = false) => {
        let sql: string;
        if (table === 'organization_subscriptions')
          sql = `SELECT s.status,s.current_period_end,s.billing_interval,s.plan_id,
            json_build_object('slug',p.slug,'name',p.name,'limits',p.limits) AS subscription_plans
            FROM organization_subscriptions s JOIN subscription_plans p ON p.id=s.plan_id`;
        else if (table === 'plan_features')
          sql = `SELECT json_build_object('code',f.code) AS features FROM plan_features s JOIN features f ON f.id=s.feature_id`;
        else if (table === 'addon_subscriptions')
          sql = `SELECT s.addon_code,json_build_object('feature_codes',c.feature_codes) AS saas_addon_catalog
            FROM addon_subscriptions s LEFT JOIN saas_addon_catalog c ON c.code=s.addon_code`;
        else {
          if (!/^[a-z_ ,*]+$/.test(selection)) throw new Error('Invalid test selection');
          sql = `SELECT ${selection} FROM ${table} s`;
        }
        const params: unknown[] = [];
        const where: string[] = [];
        for (const [key, value] of eqs) {
          if (!/^[a-z_]+$/.test(key)) throw new Error('Invalid test filter');
          params.push(value);
          where.push(`s.${key}=$${params.length}`);
        }
        for (const [key, values] of ins) {
          if (!/^[a-z_]+$/.test(key)) throw new Error('Invalid test filter');
          const placeholders = values.map((value) => {
            params.push(value);
            return `$${params.length}`;
          });
          where.push(`s.${key} IN (${placeholders.join(',')})`);
        }
        if (where.length) sql += ' WHERE ' + where.join(' AND ');
        if (order) sql += ` ORDER BY s.${order[0]} ${order[1] ? 'ASC' : 'DESC'}`;
        if (limit !== null) sql += ` LIMIT ${limit}`;
        try {
          const result = await database().query(sql, params);
          return { data: single ? (result.rows[0] ?? null) : result.rows, error: null };
        } catch (error) {
          return { data: null, error: { message: (error as Error).message } };
        }
      };
      const query: any = {
        select: (value: string) => {
          selection = value;
          return query;
        },
        eq: (key: string, value: unknown) => {
          eqs.push([key, value]);
          return query;
        },
        in: (key: string, values: unknown[]) => {
          ins.push([key, values]);
          return query;
        },
        order: (key: string, options?: { ascending?: boolean }) => {
          order = [key, options?.ascending !== false];
          return query;
        },
        limit: (value: number) => {
          limit = value;
          return query;
        },
        maybeSingle: () => execute(true),
        single: () => execute(true),
        then: (resolve: any, reject: any) => execute().then(resolve, reject),
      };
      return query;
    },
  };
}
const client = pgliteClient(() => db);

const schema = `
CREATE SCHEMA auth; CREATE FUNCTION auth.role() RETURNS text LANGUAGE sql AS $$ SELECT 'service_role'::text $$;
CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql AS $$ SELECT NULL::uuid $$; CREATE TABLE auth.users(id uuid PRIMARY KEY);
CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role;
CREATE TABLE tenants(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),name text NOT NULL,slug text UNIQUE,status text DEFAULT 'active',
 active boolean DEFAULT false,type text DEFAULT 'elevate' CHECK (type IS NULL OR type IN ('elevate','partner_provider','employer','workforce_agency','customer')),
 settings jsonb,created_at timestamptz DEFAULT now());
CREATE TABLE organizations(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),slug text UNIQUE NOT NULL,name text NOT NULL,
 tenant_id uuid REFERENCES tenants,contact_email text,status text DEFAULT 'active',type text DEFAULT 'training_provider',
 created_at timestamptz DEFAULT now());
CREATE TABLE profiles(id uuid PRIMARY KEY,tenant_id uuid,organization_id uuid,email text,role text);
CREATE TABLE tenant_memberships(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),tenant_id uuid REFERENCES tenants,user_id uuid,
 role text DEFAULT 'member',created_at timestamptz DEFAULT now());
CREATE TABLE tenant_members(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),tenant_id uuid REFERENCES tenants,user_id uuid,
 tenant_role varchar DEFAULT 'member',status varchar DEFAULT 'active',created_at timestamptz DEFAULT now());
CREATE TABLE subscription_plans(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),slug text UNIQUE,name text,active boolean,limits jsonb);
CREATE TABLE features(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),code text UNIQUE);
CREATE TABLE plan_features(plan_id uuid REFERENCES subscription_plans,feature_id uuid REFERENCES features);
CREATE TABLE saas_addon_catalog(code text PRIMARY KEY,name text,monthly_price numeric NOT NULL,feature_codes text[] NOT NULL DEFAULT '{}',
 active boolean DEFAULT true,sort_order int DEFAULT 0);
CREATE TABLE organization_subscriptions(organization_id uuid UNIQUE REFERENCES organizations,plan_id uuid REFERENCES subscription_plans,
 plan_type text,billing_interval text CHECK(billing_interval IN ('month','year')),status text,billing_provider text,
 provider_subscription_id text,provider_customer_id text,current_period_start timestamptz,current_period_end timestamptz,
 cancel_at_period_end boolean,canceled_at timestamptz,metadata jsonb,updated_at timestamptz);
CREATE TABLE addon_subscriptions(organization_id uuid REFERENCES tenants,addon_code text REFERENCES saas_addon_catalog,
 monthly_price numeric,active boolean,activated_at timestamptz DEFAULT now(),canceled_at timestamptz,updated_at timestamptz,
 UNIQUE(organization_id,addon_code));
CREATE TABLE organization_addons(tenant_id uuid REFERENCES tenants,addon_slug text,status text,
 activated_at timestamptz DEFAULT now(),canceled_at timestamptz,updated_at timestamptz,UNIQUE(tenant_id,addon_slug));
CREATE TABLE licenses(id uuid DEFAULT gen_random_uuid(),max_deployments int DEFAULT 1,stripe_subscription_id text,stripe_customer_id text,
 tenant_id uuid REFERENCES tenants,organization_id uuid REFERENCES organizations,expires_at timestamptz,ends_at timestamptz,
 suspended_at timestamptz,canceled_at timestamptz,license_key text,customer_email text NOT NULL,tier text,status text,features text[],
 max_users int,billing_provider text CHECK(billing_provider IN ('quickbooks','stripe')),provider_subscription_id text,
 provider_customer_id text,current_period_end timestamptz,metadata jsonb,updated_at timestamptz);
CREATE TABLE billing_invoices(id uuid PRIMARY KEY,provider text,status text,fulfillment_type text,fulfillment_payload jsonb,
 total_cents bigint,paid_at timestamptz,customer_email text,customer_external_key text,created_at timestamptz DEFAULT now());
`;

async function insertInvoice(
  id: string,
  overrides: Record<string, unknown> = {},
  payloadOverrides: Record<string, unknown> = {},
) {
  const payload = {
    user_id: buyer,
    customer_email: 'buyer@example.test',
    customer_name: 'Buyer Example',
    plan_id: 'starter',
    amount_cents: 13000,
    ...payloadOverrides,
  };
  const row = {
    provider: 'quickbooks',
    status: 'paid',
    total_cents: 13000,
    paid_at: paidAt,
    ...overrides,
  };
  await db.query(
    `INSERT INTO billing_invoices(id,provider,status,fulfillment_type,fulfillment_payload,total_cents,paid_at,customer_email,customer_external_key)
     VALUES($1,$2,$3,'course_builder_subscription',$4::jsonb,$5,$6,'buyer@example.test',$7)`,
    [id, row.provider, row.status, JSON.stringify(payload), row.total_cents, row.paid_at, `user:${buyer}`],
  );
}

function fulfill(invoiceId: string, at = paidAt) {
  return fulfillPaidBillingInvoice(client as any, {
    billing_invoice_id: invoiceId,
    fulfillment_type: 'course_builder_subscription',
    paid_at: at,
    customer_email: 'buyer@example.test',
    payload: {},
  });
}

async function rows(sql: string, params: unknown[] = []) {
  return (await db.query<any>(sql, params)).rows;
}

beforeAll(async () => {
  db = new PGlite();
  await db.exec(schema);
  await db.exec(
    readFileSync('supabase/migrations/20260825124500_tenant_course_builder_credits.sql', 'utf8'),
  );
  await db.exec(
    readFileSync(
      'supabase/migrations/20261031165408_atomic_platform_subscription_delivery.sql',
      'utf8',
    ),
  );
  await db.exec(
    readFileSync(
      'supabase/migrations/20261130120000_course_builder_standalone_delivery.sql',
      'utf8',
    ),
  );
  await db.query('INSERT INTO auth.users VALUES($1),($2),($3)', [buyer, stranger, unentitledOwner]);
}, 60000);
afterAll(async () => {
  await db?.close();
});
beforeEach(async () => {
  await db.exec(
    `TRUNCATE billing_invoices, course_builder_deliveries, tenant_course_builder_credit_ledger,
     tenant_course_builder_credit_wallets, addon_subscriptions, organization_addons,
     organization_subscriptions, licenses, profiles, tenant_members, tenant_memberships,
     organizations, tenants CASCADE`,
  );
});

describe('standalone Course Builder catalog', () => {
  it('sells one plan at the published $130 offer price', () => {
    const catalog = getIndividualAppCatalog('course-builder');
    expect(catalog).not.toBeNull();
    expect(catalog!.plans).toHaveLength(1);
    expect(catalog!.plans[0].priceMonthly).toBe(COURSE_BUILDER_MONTHLY_PRICE);
    expect(COURSE_BUILDER_MONTHLY_PRICE).toBe(130);
    expect(catalog!.storeHref).toBe('/store/course-builder');
  });

  it('appears in the store commerce catalog as a sellable subscription', () => {
    const item = COMMERCE_CATALOG.find((row) => row.id === 'course-builder');
    expect(item).toMatchObject({
      href: '/store/course-builder',
      status: 'sellable',
      billingType: 'subscription',
      priceLabel: 'From $130/mo',
    });
    expect(item!.proofFeatureKeys).toEqual(['course_builder']);
  });

  it('seeds the add-on catalog row delivery depends on', async () => {
    const catalogRows = await rows(
      `SELECT code, monthly_price, feature_codes, active FROM saas_addon_catalog WHERE code='course-builder'`,
    );
    expect(catalogRows).toHaveLength(1);
    expect(catalogRows[0].code).toBe('course-builder');
    expect(Number(catalogRows[0].monthly_price)).toBe(130);
    expect(catalogRows[0].feature_codes).toEqual(['course_builder']);
    expect(catalogRows[0].active).toBe(true);
  });
});

describe('standalone Course Builder fulfillment against PostgreSQL', () => {
  it('provisions the workspace and entitlement exactly once for a paid invoice', async () => {
    await insertInvoice(invoice1);
    await fulfill(invoice1);
    // A duplicate fulfillment of the same invoice (webhook retry / job replay)
    // must not provision or grant anything twice.
    await fulfill(invoice1);

    const deliveries = await rows('SELECT * FROM course_builder_deliveries');
    expect(deliveries).toHaveLength(1);
    const tenantId = deliveries[0].tenant_id;
    const organizationId = deliveries[0].organization_id;
    expect(deliveries[0].user_id).toBe(buyer);

    const tenants = await rows('SELECT * FROM tenants');
    expect(tenants).toHaveLength(1);
    expect(tenants[0]).toMatchObject({
      id: tenantId,
      slug: `course-builder-${buyer}`,
      type: 'customer',
      status: 'active',
      active: true,
    });
    const organizations = await rows('SELECT * FROM organizations');
    expect(organizations).toEqual([
      expect.objectContaining({
        id: organizationId,
        tenant_id: tenantId,
        contact_email: 'buyer@example.test',
      }),
    ]);
    expect(await rows('SELECT tenant_role, status FROM tenant_members WHERE tenant_id=$1 AND user_id=$2', [tenantId, buyer]))
      .toEqual([{ tenant_role: 'owner', status: 'active' }]);
    expect(await rows('SELECT role FROM tenant_memberships WHERE tenant_id=$1 AND user_id=$2', [tenantId, buyer]))
      .toEqual([{ role: 'owner' }]);
    expect(await rows('SELECT addon_code, active FROM addon_subscriptions WHERE organization_id=$1', [tenantId]))
      .toEqual([{ addon_code: 'course-builder', active: true }]);
    expect(await rows('SELECT addon_slug, status FROM organization_addons WHERE tenant_id=$1', [tenantId]))
      .toEqual([{ addon_slug: 'course-builder', status: 'active' }]);

    const wallet = await rows('SELECT balance, lifetime_granted FROM tenant_course_builder_credit_wallets WHERE tenant_id=$1', [tenantId]);
    expect(wallet).toEqual([{ balance: 2500, lifetime_granted: 2500 }]);
    expect(await rows(`SELECT id FROM tenant_course_builder_credit_ledger WHERE tenant_id=$1 AND entry_type='grant'`, [tenantId]))
      .toHaveLength(1);
  });

  it('renews into the same workspace with a fresh monthly allowance', async () => {
    await insertInvoice(invoice1);
    await fulfill(invoice1);
    await insertInvoice(invoice2, { paid_at: renewalPaidAt });
    await fulfill(invoice2, renewalPaidAt);

    expect(await rows('SELECT id FROM tenants')).toHaveLength(1);
    const deliveries = await rows('SELECT tenant_id FROM course_builder_deliveries ORDER BY created_at');
    expect(deliveries).toHaveLength(2);
    expect(deliveries[1].tenant_id).toBe(deliveries[0].tenant_id);
    const wallet = await rows('SELECT balance FROM tenant_course_builder_credit_wallets');
    expect(wallet).toEqual([{ balance: 5000 }]);
  });

  it('refuses delivery for an invoice that is not verified paid', async () => {
    await insertInvoice(invoice3, { status: 'open', paid_at: null });
    await expect(fulfill(invoice3)).rejects.toThrow('Verified paid Course Builder invoice required');
    expect(await rows('SELECT id FROM tenants')).toHaveLength(0);
    expect(await rows('SELECT invoice_id FROM course_builder_deliveries')).toHaveLength(0);
  });

  it('refuses delivery when the paid amount is not the $130 offer', async () => {
    await insertInvoice(invoice4, { total_cents: 9999 }, { amount_cents: 9999 });
    await expect(fulfill(invoice4)).rejects.toThrow('Invalid paid Course Builder invoice');
    expect(await rows('SELECT id FROM tenants')).toHaveLength(0);
    expect(await rows('SELECT invoice_id FROM course_builder_deliveries')).toHaveLength(0);
  });

  it('passes the buyer through the real customer access gate, and no one else', async () => {
    await insertInvoice(invoice1);
    await fulfill(invoice1);
    const delivery = (await rows('SELECT tenant_id, organization_id FROM course_builder_deliveries'))[0];

    const entitlements = await getOrganizationFeatures(delivery.tenant_id, client as any);
    expect(entitlements.billingOrganizationId).toBe(delivery.organization_id);
    expect(entitlements.features).toContain('course_builder');
    expect(entitlements.activeAddonCodes).toContain('course-builder');

    const access = await customerCourseAccess(buyer);
    expect(access.tenantId).toBe(delivery.tenant_id);
    expect(access.organizationId).toBe(delivery.organization_id);

    await expect(customerCourseAccess(stranger)).rejects.toMatchObject({ status: 403 });
    await expect(customerCourseAccess(stranger)).rejects.toBeInstanceOf(CustomerCourseAccessError);
  });

  it('answers 402 for a workspace owner whose workspace has no Course Builder plan', async () => {
    const tenantId = '99999999-9999-4999-8999-999999999999';
    const organizationId = '88888888-8888-4888-8888-888888888888';
    await db.query(`INSERT INTO tenants(id, name, slug) VALUES($1, 'Other workspace', 'other-workspace')`, [tenantId]);
    await db.query(`INSERT INTO organizations(id, slug, name, tenant_id) VALUES($1, 'other-workspace', 'Other workspace', $2)`, [organizationId, tenantId]);
    await db.query(`INSERT INTO tenant_members(tenant_id, user_id, tenant_role, status) VALUES($1, $2, 'owner', 'active')`, [tenantId, unentitledOwner]);
    await expect(customerCourseAccess(unentitledOwner)).rejects.toMatchObject({ status: 402 });
  });
});
