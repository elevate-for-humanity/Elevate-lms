import 'server-only';
import type { SupabaseClient } from '@/lib/supabase';

type Module = {id:string; title:string; partner_name:string};
type Progress = {module_id:string;status:string};
export function summarizePartnerModules(modules: Module[], progress: Progress[]) {
  const approved = new Set(progress.filter(row => row.status === 'approved').map(row => row.module_id));
  const pending_modules = modules.filter(m => !approved.has(m.id)).map(m => ({
    ...m, status: progress.find(row => row.module_id === m.id)?.status ?? 'not_started',
  }));
  return { total_required: modules.length, total_approved: modules.length - pending_modules.length, pending_modules };
}

// Older records refer to a program ID. New module records use course IDs.
export async function partnerModuleEvidence(db: SupabaseClient, userId: string, ids: string[]) {
  const modules: Module[] = [];
  for (let offset = 0; ; offset += 200) {
    const result = await db.from('external_partner_modules').select('id,title,partner_name')
      .in('course_id', [...new Set(ids)]).eq('is_required',true).order('id').range(offset,offset+199);
    if (result.error || !result.data) throw result.error ?? new Error('Module lookup unavailable');
    modules.push(...result.data);
    if (result.data.length < 200) break;
  }
  const progress: Progress[] = [];
  for (let i=0; i<modules.length; i+=100) {
    const result = await db.from('external_partner_progress').select('module_id,status')
      .eq('user_id',userId).in('module_id', modules.slice(i,i+100).map(m => m.id))
      .order('updated_at',{ascending:false});
    if (result.error || !result.data) throw result.error ?? new Error('Partner progress unavailable');
    progress.push(...result.data);
  }
  return summarizePartnerModules(modules,progress);
}
