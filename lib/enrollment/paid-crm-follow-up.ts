import type { SupabaseClient } from '@/lib/supabase';
import { generateDeterministicId } from '@/lib/utils/id-generator';

export async function recordPaidCrmFollowUp(db: SupabaseClient, applicationId: string, note: string) {
  // The email-unique admissions lead can belong to a different application.
  // Only the exact relationship is authorized to receive a stage update.
  const lead = await db.from('crm_leads').select('id,stage,status,enrollment_id')
    .eq('application_id', applicationId).maybeSingle();
  if (lead.error) throw lead.error;
  if (lead.data && !lead.data.enrollment_id && lead.data.stage !== 'converted' && lead.data.status !== 'won') {
    const advanced = await db.from('crm_leads').update({
      stage: 'paid_awaiting_approval', priority: 'urgent', self_pay_interest: true, updated_at: new Date().toISOString(),
    }).eq('id', lead.data.id).eq('application_id', applicationId).eq('stage', lead.data.stage)
      .eq('status', lead.data.status).is('enrollment_id', null);
    if (advanced.error) throw advanced.error;
  }

  // A host-shop/start-date reminder is still needed after enrollment. Reuse
  // reminders issued with the old random IDs and reserve one ID for new ones.
  const prior = await db.from('follow_up_reminders').select('id')
    .eq('application_id', applicationId).eq('type', 'enrollment-followup').limit(1).maybeSingle();
  if (prior.error) throw prior.error;
  if (prior.data) return;
  const reminder = await db.from('follow_up_reminders').upsert({
    id: generateDeterministicId('enrollment-followup:' + applicationId),
    due_at: new Date(Date.now() + 4 * 60 * 60 * 1000).toISOString(), status: 'pending',
    type: 'enrollment-followup', lead_id: lead.data?.id ?? null, application_id: applicationId, note,
  }, { onConflict: 'id', ignoreDuplicates: true });
  if (reminder.error) throw reminder.error;
}
