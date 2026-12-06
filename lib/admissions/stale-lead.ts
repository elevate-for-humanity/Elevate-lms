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
