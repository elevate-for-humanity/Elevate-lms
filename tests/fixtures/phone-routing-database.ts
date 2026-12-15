/** A small relational fixture: filters and maybeSingle cardinality behave like PostgREST. */
export function phoneRoutingDatabase(tables: Record<string, Record<string, any>[]>) {
  const writes: Array<{ table: string; row: Record<string, any> }> = [];
  const reads: Array<{ table: string; select: string; filters: Array<[string, unknown]> }> = [];
  const db = {
    from(table: string) {
      const filters: Array<[string, unknown]> = [];
      let selection = '';
      let limit: number | undefined;
      const query: any = {
        select(value = '*') { selection = value; return query; },
        eq(key: string, value: unknown) { filters.push([key, value]); return query; },
        order() { return query; },
        limit(value: number) { limit = value; return query; },
        async maybeSingle() {
          reads.push({ table, select: selection, filters: [...filters] });
          let rows = (tables[table] || []).map(row => ({ ...row }));
          if (selection.includes('communication_workspaces!inner(')) {
            rows = rows.flatMap(row => (tables.communication_workspaces || [])
              .filter(workspace => workspace.id === row.workspace_id)
              .map(workspace => ({ ...row, communication_workspaces: { ...workspace } })));
          }
          rows = rows.filter(row => filters.every(([key, value]) =>
            key.split('.').reduce((part, field) => part?.[field], row) === value));
          if (limit !== undefined) rows = rows.slice(0, limit);
          return rows.length > 1
            ? { data: null, error: { code: 'PGRST116' } }
            : { data: rows[0] || null, error: null };
        },
        async upsert(row: Record<string, any>) {
          writes.push({ table, row });
          return { error: null };
        },
      };
      return query;
    },
  };
  return { db, writes, reads };
}
