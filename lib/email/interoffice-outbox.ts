import { storeInboundCommunicationEmail } from './communication-inbound';
import { requireAdminClient } from '@/lib/supabase/admin';
import { sendEmail } from './sendgrid';
import { safeMailboxDisplayName, textToEmailHtml } from './communication-email';
import { enrollmentCertificateAttachments } from '@/lib/certificates/enrollment-issuance';
import { applicantConversationSubject } from './program-conversation-routing';
export async function processInterofficeOutbox(limit = 20) {
  const db = await requireAdminClient();
  const { data: rows, error } = await db
    .from('communication_email_outbox')
    .select('*')
    .eq('status', 'pending')
    .or('campaign_key.is.null,campaign_key.not.like.paris-followup-*')
    .order('created_at')
    .limit(limit);
  if (error) throw new Error('Email queue unavailable');
  let sent = 0,
    failed = 0;
  for (const row of rows || []) {
    const claimed = await db
      .from('communication_email_outbox')
      .update({ status: 'processing' })
      .eq('id', row.id)
      .eq('status', 'pending')
      .select('id');
    if (claimed.error || !claimed.data?.length) continue;
    const { data: mailbox } = await db
      .from('communication_email_mailboxes')
      .select('address,display_name')
      .eq('id', row.mailbox_id)
      .eq('active', true)
      .single();
    if (!mailbox) {
      await db
        .from('communication_email_outbox')
        .update({ status: 'failed', error_message: 'Sending mailbox unavailable' })
        .eq('id', row.id);
      failed++;
      continue;
    }
    let certificateAttachments;
    try {
      certificateAttachments = await enrollmentCertificateAttachments(
        db,
        row.campaign_key,
        row.recipient_email,
      );
    } catch {
      await db
        .from('communication_email_outbox')
        .update({
          status: 'failed',
          error_message:
            'Certificate payment, identity or recipient verification failed; email not sent',
        })
        .eq('id', row.id);
      failed++;
      continue;
    }
    const displayName = safeMailboxDisplayName(mailbox.display_name);
    const { data: thread, error: threadError } = await db
      .from('communication_email_threads')
      .insert({
        mailbox_id: row.mailbox_id,
        subject: row.subject,
        normalized_subject: applicantConversationSubject(row.subject, row.recipient_email),
        message_count: 0,
      })
      .select('id')
      .single();
    if (threadError || !thread) {
      await db
        .from('communication_email_outbox')
        .update({ status: 'failed', error_message: 'Conversation unavailable; email not sent' })
        .eq('id', row.id);
      failed++;
      continue;
    }
    const { data: record, error: recordError } = await db
      .from('communication_email_messages')
      .insert({
        mailbox_id: row.mailbox_id,
        thread_id: thread.id,
        inbound_event_id: `outbox:${row.id}`,
        direction: 'outbound',
        status: 'pending',
        sender_email: mailbox.address,
        sender_name: displayName,
        to_addresses: [row.recipient_email],
        reply_to: mailbox.address,
        subject: row.subject,
        text_body: row.body,
        html_body: textToEmailHtml(row.body),
      })
      .select('id')
      .single();
    if (recordError || !record) {
      await db
        .from('communication_email_outbox')
        .update({ status: 'failed', error_message: 'Message unavailable; email not sent' })
        .eq('id', row.id);
      failed++;
      continue;
    }
    const result = await sendEmail({
      singleAttempt: true,
      ...(certificateAttachments ? { attachments: certificateAttachments } : {}),
      to: row.recipient_email,
      from: `${displayName} <${mailbox.address}>`,
      replyTo: mailbox.address,
      subject: row.subject,
      text: row.body,
      html: textToEmailHtml(row.body),
    });
    const now = new Date().toISOString();
    const receipt = {
      status: result.success ? 'sent' : 'failed',
      provider_message_id: result.data?.messageId || null,
      error_message: result.error || null,
      sent_at: result.success ? now : null,
    };
    await db.from('communication_email_outbox').update(receipt).eq('id', row.id);
    const { error: messageReceiptError } = await db
      .from('communication_email_messages')
      .update(receipt)
      .eq('id', record.id);
    if (messageReceiptError) throw Error('Outbox delivery receipt could not be saved');
    await db
      .from('communication_email_threads')
      .update({ message_count: 1, last_message_at: now })
      .eq('id', thread.id);
    if (result.success && row.user_id) {
      // Campaign payloads are addressed to a person. Shared mailbox membership
      // grants the person access to the team inbox, never the inverse.
      const target = await db.from('communication_email_mailboxes')
        .select('address')
        .eq('active', true)
        .eq('owner_user_id', row.user_id)
        .eq('mailbox_kind', 'individual')
        .maybeSingle();
      if (target.error) throw new Error('Campaign recipient inbox unavailable');
      // A send directly to the individual address arrives through Inbound
      // Parse. A second local copy would create a separate inbox message.
      const addresses = target.data && target.data.address !== row.recipient_email.trim().toLowerCase()
        ? [target.data.address]
        : [];
      if (addresses.length)
        await storeInboundCommunicationEmail(
          {
            from: `${displayName} <${mailbox.address}>`,
            to: addresses.join(', '),
            replyTo: mailbox.address,
            subject: row.subject,
            text: row.body,
            html: textToEmailHtml(row.body),
            envelopeRecipients: addresses,
            // A retry for this recipient must reuse its copy identity.
            eventId: `outbox-copy:${row.id}`,
            attachments: [],
            headers: '',
          },
          { internalCopy: true, applicantEmail: row.recipient_email },
        );
    }
    if (result.success) sent++;
    else failed++;
  }
  return { sent, failed, processed: (rows || []).length };
}

/** Maintain the cron response contract while the owner workflow handles follow-ups. */
export async function queueInterviewFollowups() {
  // Timing alone cannot authorize a follow-up. The owner workflow reviews the thread.
  return { queued: 0, reason: 'owner_approval_required' };
}
