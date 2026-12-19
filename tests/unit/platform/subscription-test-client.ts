import type { PGlite } from '@electric-sql/pglite';

/** Minimal PostgREST transport over the real test database, without mocking billing logic. */
export function subscriptionTestClient(database: () => PGlite) {
  return {
    rpc: async (name: string, args: Record<string, unknown>) => {
      if (
        ![
          'apply_platform_subscription',
          'schedule_paid_store_subscription',
          'refresh_course_builder_subscription_credits',
          'consume_tenant_course_builder_credits',
          'refund_tenant_course_builder_credits',
        ].includes(name)
      )
        throw new Error(`Unexpected RPC ${name}`);
      const entries = Object.entries(args);
      try {
        const call = `public.${name}(${entries.map(([key], i) => `${key} => $${i + 1}`).join(',')})`;
        const rowset = [
          'consume_tenant_course_builder_credits',
          'refund_tenant_course_builder_credits',
        ].includes(name);
        const result = await database().query<any>(
          rowset ? `SELECT * FROM ${call}` : `SELECT ${call} AS result`,
          entries.map(([, value]) => value),
        );
        return {
          data: rowset ? result.rows : result.rows[0].result,
          error: null,
        };
      } catch (error) {
        return { data: null, error: { message: (error as Error).message } };
      }
    },
    from: (table: string) => {
      let selection = '*';
      const filters: Array<[string, string, unknown]> = [];
      let update: Record<string, unknown> | undefined;
      let orderBy: string | undefined;
      let maximum: number | undefined;
      const identifier = (name: string) => {
        if (!/^[a-z_]+$/.test(name)) throw new Error('Invalid test column');
        return name;
      };
      const execute = async (single = false) => {
        let sql: string;
        const params: unknown[] = [];
        const parameter = (value: unknown) => '$' + params.push(value);
        if (['billing_fulfillment_jobs', 'billing_schedules'].includes(table) && update) {
          const set = Object.entries(update).map(
            ([key, value]) => identifier(key) + '=' + parameter(value),
          );
          sql = `UPDATE ${table} AS s SET ` + set.join(',');
        } else if (table === 'organization_subscriptions')
          sql = `SELECT s.status,s.current_period_end,s.billing_interval,s.plan_id,
      json_build_object('slug',p.slug,'name',p.name,'limits',p.limits) AS subscription_plans
      FROM organization_subscriptions s JOIN subscription_plans p ON p.id=s.plan_id`;
        else if (table === 'plan_features')
          sql = `SELECT json_build_object('code',f.code) AS features FROM plan_features s JOIN features f ON f.id=s.feature_id`;
        else if (table === 'addon_subscriptions')
          sql = `SELECT s.addon_code,json_build_object('feature_codes',c.feature_codes) AS saas_addon_catalog
      FROM addon_subscriptions s JOIN saas_addon_catalog c ON c.code=s.addon_code`;
        else {
          if (
            ![
              'organizations',
              'billing_invoices',
              'billing_fulfillment_jobs',
              'organization_addons',
              'saas_addon_catalog',
              'licenses',
              'tenant_course_builder_credit_wallets',
            ].includes(table)
          )
            throw new Error(`Unexpected table ${table}`);
          if (!/^[a-z_ ,*]+$/.test(selection)) throw new Error('Invalid test selection');
          sql = `SELECT ${selection} FROM ${table} s`;
        }
        const where = filters.map(([key, operator, value]) => {
          const column = 's.' + identifier(key);
          const operand = parameter(value);
          return operator === 'in' ? column + '=ANY(' + operand + ')' : column + operator + operand;
        });
        if (where.length) sql += ' WHERE ' + where.join(' AND ');
        if (orderBy) sql += ' ORDER BY s.' + identifier(orderBy);
        if (maximum !== undefined) sql += ' LIMIT ' + parameter(maximum);
        if (update) sql += ' RETURNING id';
        try {
          const result = await database().query(sql, params);
          const rows =
            table === 'billing_invoices' ? JSON.parse(JSON.stringify(result.rows)) : result.rows;
          return { data: single ? (rows[0] ?? null) : rows, error: null };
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
          filters.push([key, '=', value]);
          return query;
        },
        neq: (key: string, value: unknown) => {
          filters.push([key, '<>', value]);
          return query;
        },
        in: (key: string, values: unknown[]) => {
          filters.push([key, 'in', values]);
          return query;
        },
        lt: (key: string, value: number) => {
          filters.push([key, '<', value]);
          return query;
        },
        order: (key: string) => {
          orderBy = key;
          return query;
        },
        limit: (size: number) => {
          maximum = size;
          return query;
        },
        update: (changes: Record<string, unknown>) => {
          update = changes;
          return query;
        },
        maybeSingle: () => execute(true),
        then: (resolve: any, reject: any) => execute().then(resolve, reject),
      };
      return query;
    },
  };
}
