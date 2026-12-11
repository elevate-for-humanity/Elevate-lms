// Keep the scan read-only. Do not advance repair timestamps merely to rotate
// an inventory, and never infer an idle dispatcher from a truncated response.
const ACTIVE_STATES = ['dispatched','patching','validating','deploying','verifying'];
const ACTIVE_COLUMNS = 'id,status,goal,candidate,release_sha,workflow_run_id,source_job_id,verification,updated_at,attempt_count,attempt_history,ledger_revision';
const PAGE_SIZE = 100;
const MAX_PAGES = 20;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

/** Use immutable primary-key order for pagination; sort by age only after
 * collecting the inventory. A changing updated_at must not move rows across
 * the page boundary. Exact counts also detect server-side row limits. */
export async function readActiveRepairInventory(db) {
 const rows = [];
 let cursor = null;
 for (let page = 0; page < MAX_PAGES; page++) {
  let query = db.from('paris_code_repairs').select(ACTIVE_COLUMNS,{count:'exact'})
   .in('status',ACTIVE_STATES).order('id',{ascending:true}).limit(PAGE_SIZE);
  if (cursor !== null) query = query.gt('id',cursor);
  const {data,error,count} = await query;
  if (error) throw error;
  if (!Array.isArray(data) || !Number.isSafeInteger(count) || count < data.length || data.length > PAGE_SIZE)
   throw Error('PARIS_ACTIVE_INVENTORY_INVALID');
  for (const row of data) {
   if (!UUID.test(row?.id ?? '') || (cursor !== null && row.id <= cursor) ||
       !ACTIVE_STATES.includes(row.status) || !Number.isFinite(Date.parse(row.updated_at ?? '')))
    throw Error('PARIS_ACTIVE_INVENTORY_INVALID');
   cursor = row.id;
   rows.push(row);
  }
  if (count === data.length) return rows.sort((a,b)=>Date.parse(a.updated_at)-Date.parse(b.updated_at) || a.id.localeCompare(b.id));
  if (!data.length) throw Error('PARIS_ACTIVE_INVENTORY_INCOMPLETE');
 }
 throw Error('PARIS_ACTIVE_INVENTORY_SCAN_LIMIT');
}

/** Re-read immediately before a new claim. Keyset scanning is not a database
 * snapshot: a concurrently activated row may be behind its cursor. This is an
 * additional fail-closed read, not a replacement for transactional admission. */
export async function hasActiveRepair(db) {
 const {data,error,count} = await db.from('paris_code_repairs').select('id',{count:'exact'})
  .in('status',ACTIVE_STATES).limit(1);
 if (error) throw error;
 if (!Array.isArray(data) || data.length > 1 || !Number.isSafeInteger(count) || count < data.length ||
     (count > 0 && data.length !== 1) || (data.length && !UUID.test(data[0]?.id ?? '')))
  throw Error('PARIS_ACTIVE_INVENTORY_INVALID');
 return count > 0;
}
