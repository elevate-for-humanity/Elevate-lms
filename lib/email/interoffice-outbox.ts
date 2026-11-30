import { notifyParisMailResult } from './paris-mail-notification';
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
    if (String(row.campaign_key || '').startsWith('paris-followup-'))
      await notifyParisMailResult(db, {
        messageId: record.id,
        mailboxId: row.mailbox_id,
        mailboxAddress: mailbox.address,
        recipient: row.recipient_email,
        subject: row.subject,
        status: result.success ? 'sent' : 'failed',
        preview: row.body,
      });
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

/** Remind only people who explicitly began an email interview and have not opted out. */
export async function queueInterviewFollowups() {
  const db = await requireAdminClient();
  const { data: apps, error } = await db
    .from('applications')
    .select('id,email,first_name,interview_responses,interview_completed,status')
    .not('interview_responses', 'is', null)
    .limit(2000);
  if (error) throw Error('Interview follow-up audience unavailable');
  const { data: mailbox } = await db
    .from('communication_email_mailboxes')
    .select('id')
    .eq('address', 'admissions@elevateforhumanity.org')
    .eq('active', true)
    .eq('paris_enabled', true)
    .maybeSingle();
  if (!mailbox) return { queued: 0 };
  let queued = 0;
  for (const app of apps || []) {
    const interview = app.interview_responses?.email_interview;
    if (
      !interview?.started ||
      interview.closed ||
      app.interview_completed ||
      app.status === 'enrolled' ||
      interview.current >= 8
    )
      continue;
    const { data: last } = await db
      .from('communication_email_messages')
      .select('id,created_at,subject,text_body')
      .eq('sender_name', 'PARIS — Elevate Virtual Assistant')
      .eq('status', 'sent')
      .contains('to_addresses', [app.email.toLowerCase()])
      .order('created_at', { ascending: false })
      .limit(1)
      .maybeSingle();
    if (!last || Date.now() - new Date(last.created_at).getTime() < 48 * 60 * 60 * 1000) continue;
    const { data: reply } = await db
      .from('communication_email_messages')
      .select('id')
      .eq('sender_email', app.email.toLowerCase())
      .eq('direction', 'inbound')
      .gt('created_at', last.created_at)
      .limit(1)
      .maybeSingle();
    if (reply) continue;
    const { data: previous } = await db
      .from('communication_email_outbox')
      .select('id')
      .eq('campaign_key', `paris-followup-${last.id}`)
      .maybeSingle();
    if (previous) continue;
    const { error: queueError } = await db.from('communication_email_outbox').upsert(
      {
        campaign_key: `paris-followup-${last.id}`,
        recipient_email: app.email,
        mailbox_id: mailbox.id,
        subject: last.subject,
        body: `Hello ${app.first_name || 'there'},\n\nThis is PARIS following up on your email interview. Please reply when you are ready to continue.\n\n${last.text_body}\n\nIf you no longer wish to continue, reply “not interested.”`,
      },
      { onConflict: 'campaign_key,recipient_email', ignoreDuplicates: true },
    );
    if (queueError) throw Error('Follow-up could not be queued');
    queued++;
  }
  return { queued };
}
