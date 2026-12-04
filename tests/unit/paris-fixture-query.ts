type Row = Record<string, any>;

/** Evaluate only the PostgREST OR forms exercised by the PARIS fixtures. */
export function matchesParisFixtureOr(row: Row, expression: string): boolean {
  const clauses=expression.split(',').map(clause=>{
    const parsed=/^([a-z_]+)(?:->>([A-Za-z_][A-Za-z0-9_]*))?\.(is|eq|neq)\.(.+)$/.exec(clause);
    if(!parsed)throw new Error('Unsupported PARIS fixture OR clause: '+clause);
    return parsed;
  });
  return clauses.some(([,field,key,operator,expected])=>{
    const left=key?row[field]?.[key]:row[field];
    if(operator==='is'){
      if(expected!=='null')throw new Error('Unsupported PARIS fixture IS operand: '+expected);
      return left==null;
    }
    // SQL equality/inequality against NULL is not true.
    if(left==null)return false;
    return operator==='eq'?String(left)===expected:String(left)!==expected;
  });
}

export function applyParisFixtureOr<T extends Row | Row[] | null | undefined>(
  rows: T, expressions: string[],
): T {
  if(!expressions.length||rows==null)return rows;
  const allowed=(row:Row)=>expressions.every(expression=>matchesParisFixtureOr(row,expression));
  return (Array.isArray(rows)?rows.filter(allowed):allowed(rows)?rows:null) as T;
}
