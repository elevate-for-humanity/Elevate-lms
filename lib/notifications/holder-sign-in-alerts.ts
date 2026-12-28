import 'server-only';
import { requireAdminClient } from '@/lib/supabase/admin';
import { createHash } from 'node:crypto';

export const HOLDER_SIGN_IN_SMS = 'Elevate: An assigned student signed in. View their activity securely at https://app.elevateforhumanity.org/program-holder/students';

type DB = Awaited<ReturnType<typeof requireAdminClient>>;
interface Candidate {
  holder_id: string;
  recipient_id: string;
  learner_id: string;
  student_name: string;
  sign_in_at: string;
  email: string | null;
  phone: string | null;
  email_enabled: boolean;
  sms_enabled: boolean;
}

export async function enqueueHolderStudentSignInAlerts(db: DB) {
  const { data, error } = await db.rpc('holder_student_sign_in_candidates');
  if (error || !Array.isArray(data)) throw new Error('Student sign-in audit unavailable');
  // The service-only RPC resolves assignment scope and consent from the database.
  // All external notices are generic and contain no student identity or records.
  for (const c of data as Candidate[]) {
    const email = c.email_enabled && c.email;
    const phone = c.sms_enabled && c.phone;
    if (!email && !phone) continue;
    const key = 'holder-sign-in:' + createHash('sha256').update(
      [c.holder_id, c.recipient_id, c.learner_id, c.sign_in_at].join(':')
    ).digest('hex');
    const inserted = await db.from('notifications').upsert({
      user_id: c.recipient_id, type: 'announcement',
      title: 'Assigned student signed in',
      message: 'An assigned student signed in. Open your student roster for activity.',
      action_url: '/program-holder/students', read: false,
      metadata: { kind: 'holder_student_sign_in' },
      idempotency_key: key,
    }, { onConflict: 'idempotency_key', ignoreDuplicates: true }).select('id');
    if (inserted.error) throw new Error('Student sign-in notification could not be saved');
    if (email) {
      const queued = await db.from('notification_outbox').upsert({
        to_email: email, channel: 'email', template_key: 'holder_student_sign_in',
        template_data: { recipient_id: c.recipient_id },
        notification_key: key + ':email', status: 'queued',
        entity_type: 'holder-student-sign-in', entity_id: c.holder_id,
        recipient_id: c.recipient_id, scheduled_for: new Date().toISOString(),
      }, { onConflict: 'notification_key', ignoreDuplicates: true });
      if (queued.error) throw new Error('Student sign-in email could not be queued');
    }
    if (phone) {
      let notificationId = inserted.data?.[0]?.id;
      if (!notificationId) {
        const existing = await db.from('notifications').select('id')
          .eq('user_id', c.recipient_id).eq('idempotency_key', key).single();
        if (existing.error || !existing.data) throw new Error('Student sign-in notification identity unavailable');
        notificationId = existing.data.id;
      }
      const queued = await db.from('interoffice_sms_outbox').upsert({
        notification_id: notificationId, recipient_profile_id: c.recipient_id,
        phone, message: HOLDER_SIGN_IN_SMS, status: 'pending',
      }, { onConflict: 'notification_id', ignoreDuplicates: true });
      if (queued.error) throw new Error('Student sign-in text could not be queued');
    }
  }
}
