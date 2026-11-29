export function assertCrossShopTarget(url, allowProduction) {
  if (typeof url !== 'string' || !(/^https:\/\/isdgjcdabhxxozarmxta\.supabase\.co\/?$/.test(url) ||
      (allowProduction === '1' && /^https:\/\/cuxzzpsyufcewtmicszk\.supabase\.co\/?$/.test(url)))) {
    throw new Error('Cross-shop fixtures require the isolated QA project or explicit production opt-in');
  }
}

export function assertCrossShopChildState(state, rootRun, index) {
  if (typeof rootRun !== 'string' || !/^[a-zA-Z0-9-]+$/.test(rootRun) || ![0,1].includes(index)) throw new Error('Invalid cross-shop run identity');
  const runId = `${rootRun}-shop-${index}`;
  if (state?.runId !== runId || state.marker !== `qa-e2e-${runId}`) throw new Error('Cross-shop child checkpoint does not belong to this run');
  for (const kind of ['host','apprentice','approver']) {
    if (state[kind] && (!state[kind].id || state[kind].email !== `${state.marker}-${kind}@qa.invalid`)) throw new Error('Cross-shop child identity mismatch');
  }
  return `${state.marker}-apprentice@qa.invalid`;
}

export async function cleanupCrossShopMatches(db, state, rootRun, index) {
  const email = assertCrossShopChildState(state, rootRun, index);
  const checked = async (query, label) => {
    const {data,error} = await query;
    if (error) throw new Error(`Cross-shop ${label}: ${error.message}`);
    return data;
  };
  const selectMatches = () => db.from('host_shop_match_requests')
    .select('id,apprentice_id,apprentice_email,apprentice_name,host_shop_id,program_slug')
    .eq('apprentice_email',email).limit(2);
  const rows = await checked(selectMatches(),'load run-owned matches');
  if (!Array.isArray(rows) || rows.length > 1) throw new Error('Cross-shop match inventory incomplete or ambiguous');
  if (!rows.length) return;
  const row = rows[0];
  if (!state.apprentice?.id || !state.host?.id || !state.shopId || !row.id ||
      row.apprentice_id !== state.apprentice.id || row.apprentice_email !== email ||
      row.host_shop_id !== state.shopId || row.program_slug !== 'barber-apprenticeship' ||
      row.apprentice_name !== '[QA E2E] Barber Apprentice') throw new Error('Cross-shop match ownership mismatch');
  const profile = await checked(db.from('profiles').select('id,email').eq('id',state.apprentice.id).maybeSingle(),'verify apprentice');
  const shop = await checked(db.from('host_shops').select('id,name,owner_id').eq('id',state.shopId).maybeSingle(),'verify shop');
  if (profile?.id !== state.apprentice.id || profile.email !== email ||
      shop?.id !== state.shopId || shop.name !== `[QA E2E] Host Shop ${state.runId}` ||
      shop.owner_id !== state.host.id) throw new Error('Cross-shop match owner is not an attested disposable fixture');
  await checked(db.from('host_shop_match_requests').delete().eq('id',row.id)
    .eq('apprentice_id',row.apprentice_id).eq('apprentice_email',email)
    .eq('host_shop_id',row.host_shop_id).eq('program_slug',row.program_slug)
    .eq('apprentice_name',row.apprentice_name),'delete exact run-owned match');
  const remaining = await checked(selectMatches(),'verify match cleanup');
  if (!Array.isArray(remaining) || remaining.length) throw new Error('Cross-shop match cleanup incomplete');
}
