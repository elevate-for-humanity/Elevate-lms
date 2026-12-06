import type { SupabaseClient } from '@supabase/supabase-js';

const terminalStages = ['converted', 'lost'];
const terminalStatuses = ['won', 'lost', 'closed'];

interface AdmissionsLead {
  stage?: string | null;
  status?: string | null;
  last_contact_at?: string | null;
  created_at?: string | null;
}

export function isStaleAdmissionsLead(lead: AdmissionsLead, cutoff: number): boolean {
  const lastActivity = lead.last_contact_at ?? lead.created_at;
  return Boolean(lastActivity && Date.parse(lastActivity) <= cutoff &&
    !terminalStages.includes(lead.stage ?? '') && !terminalStatuses.includes(lead.status ?? ''));
}

export function staleAdmissionsReminderRecipients(
  leads: readonly (AdmissionsLead & { profile_id?: string | null })[], cutoff: number,
): string[] {
  const profiles = leads.filter(lead => isStaleAdmissionsLead(lead, cutoff))
    .map(lead => lead.profile_id).filter((id): id is string => Boolean(id));
  return [...new Set(profiles)];
}

export function staleAdmissionsCountFilter(cutoff: string) {
  const terminalStageFilter = terminalStages.join(',');
  const terminalStatusFilter = terminalStatuses.join(',');
  return `and(stage.not.in.(${terminalStageFilter}),status.not.in.(${terminalStatusFilter}),or(last_contact_at.lte.${cutoff},and(last_contact_at.is.null,created_at.lte.${cutoff})))`;
}

/** Select the authorized reminder population independently of Ellie's recent-lead preview. */
export async function loadStaleAdmissionsReminderRecipients(db: SupabaseClient, cutoff: number): Promise<string[]> {
  const profiles = new Set<string>();
  const pageSize = 500;
  const filter = staleAdmissionsCountFilter(new Date(cutoff).toISOString());
  let afterId: string | undefined;
  for (;;) {
    let query = db.from('crm_leads').select('id,profile_id,stage,status,last_contact_at,created_at')
      .not('profile_id', 'is', null).or(filter).order('id', { ascending: true }).limit(pageSize);
    if (afterId) query = query.gt('id', afterId);
    const { data, error } = await query;
    if (error || !data) throw new Error('The admissions reminder list could not be loaded.');
    for (const id of staleAdmissionsReminderRecipients(data, cutoff)) profiles.add(id);
    if (data.length < pageSize) return [...profiles];
    afterId = data[data.length - 1].id;
  }
}
