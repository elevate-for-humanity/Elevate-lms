import { requireAdminClient } from '@/lib/supabase/admin';
import { notifyParisMailResult } from './paris-mail-notification';
import { sendEmail } from './sendgrid';
import { parseEmailList, textToEmailHtml } from './communication-email';
import { canParisRespond, emailLikeLiteral } from './mail-filters';
import { inboundDeliveryRecipients, type ParsedInboundEmail } from './sendgrid-inbound';

export const EMAIL_INTERVIEW_QUESTIONS = [
  'Which program would you like to start, and what interests you about that career?',
  'What training or work experience do you already have in this field? It is okay if you are starting with no experience.',
  'Would you like to start in January 2027, or are you requesting a different start month?',
  'Which days and times can you attend training and, if applicable, work with a host shop?',
  'What is your transportation plan for attending training or reaching your host shop?',
  'Do you already have a potential host shop or employer? If so, what is the business name?',
  'Would you like the admissions team to explain payment plans or review available funding options with you?',
  'What questions or practical support needs would you like the admissions team to address before you get started?',
];
export function interviewReply(text: string, current: number, started: boolean) {
  if (/\b(unsubscribe|stop emailing|not interested|withdraw|remove me)\b/i.test(text))
    return {
      closed: true,
      next: current,
      reply:
        'I recorded that you do not want to continue this email interview. Our admissions team can help if your plans change.',
    };
  const next = started ? Math.min(current + 1, EMAIL_INTERVIEW_QUESTIONS.length) : 0;
  return {
    closed: false,
    next,
    reply:
      next < EMAIL_INTERVIEW_QUESTIONS.length
        ? `${started ? 'Thank you. Your answer has been saved.' : 'I am PARIS, Elevate’s virtual admissions assistant. I can collect your interview answers here by email.'}\n\nQuestion ${next + 1} of ${EMAIL_INTERVIEW_QUESTIONS.length}: ${EMAIL_INTERVIEW_QUESTIONS[next]}\n\nReply with your answer. Admission, placement, payment arrangements, and funding are confirmed by staff separately.`
        : 'Thank you for completing your email interview. Your answers are ready for the admissions team to review. They will confirm your enrollment arrangements and start date. You can reply with any additional questions.',
  };
}

/** Only actual stored inbound messages in an enabled mailbox may trigger an automated reply. */
export async function respondToParisMail(parsed: ParsedInboundEmail) {
  if (!canParisRespond(parsed)) return { responded: false, reason: 'automated_or_internal' };
  const db = await requireAdminClient();
  const sender = parseEmailList(parsed.from)[0];
  const { data: inbox, error: inboxError } = await db
    .from('communication_email_mailboxes')
    .select('id,address')
    .eq('active', true)
    .eq('paris_enabled', true)
    .in('address', inboundDeliveryRecipients(parsed));
  if (inboxError) throw new Error('PARIS mailbox settings unavailable');
  if (!inbox?.length) return { responded: false, reason: 'not_enabled' };
  // Only an enabled mailbox addressed by the actual SMTP delivery can own
  // the reply. A global Admissions setting must not shadow Applications.
  // Filters may discard one copy of a multi-recipient delivery, so select
  // an actual received copy before claiming the event-wide reply identity.
  const candidates = [...inbox].sort((a, b) =>
    a.address === 'admissions@elevateforhumanity.org' ? -1 :
      b.address === 'admissions@elevateforhumanity.org' ? 1 :
        a.address.localeCompare(b.address));
  let mailbox: (typeof inbox)[number] | undefined;
  let inbound: { id: string; thread_id: string } | null = null;
  for (const candidate of candidates) {
    const stored = await db
      .from('communication_email_messages')
      .select('id,thread_id')
      .eq('inbound_event_id', `${parsed.eventId}:${candidate.id}`)
      .eq('direction', 'inbound')
      .eq('status', 'received')
      .maybeSingle();
    if (stored.error) throw new Error('PARIS inbound message lookup unavailable');
    if (stored.data) {
      mailbox = candidate;
      inbound = stored.data;
      break;
    }
  }
  if (!mailbox || !inbound) return { responded: false, reason: 'filtered' };
  await db
    .from('onboarding_email_log')
    .update({ status: 'responded', responded_at: new Date().toISOString() })
    .ilike('applicant_email', emailLikeLiteral(sender))
    .in('status', ['sent', 'followed_up']);
  const responseEvent = `${parsed.eventId}:paris-mail`;
  const existing = await db
    .from('communication_email_messages')
    .select('id,status,text_body')
    .eq('inbound_event_id', responseEvent)
    .maybeSingle();
  if (existing.error) throw new Error('PARIS event lookup unavailable');
  if (existing.data) {
    // A retry repairs a missing notification without sending the reply again.
    if (['sent', 'failed'].includes(existing.data.status))
      await notifyParisMailResult(db, {
        messageId: existing.data.id,
        threadId: inbound.thread_id,
        mailboxId: mailbox.id,
        mailboxAddress: mailbox.address,
        recipient: sender,
        subject: /^re:/i.test(parsed.subject) ? parsed.subject : `Re: ${parsed.subject}`,
        status: existing.data.status as 'sent' | 'failed',
        preview: existing.data.text_body ?? undefined,
      });
    return { responded: existing.data.status === 'sent', reason: 'already_claimed' };
  }
  const { data: app, error: appError } = await db
    .from('applications')
    .select('id,first_name,program_interest,status,interview_responses,interview_completed,updated_at')
    .ilike('email', emailLikeLiteral(sender))
    .order('created_at', { ascending: false })
    .limit(1)
    .maybeSingle();
  if (appError) throw new Error('Applicant lookup unavailable');
  const text = (parsed.text || '')
    .split(/\nOn .*wrote:|\n[- ]*Original Message|\n>/)[0]
    .trim()
    .slice(0, 10000);
  let reply =
    'I am PARIS, Elevate’s virtual assistant. Your message is saved in the admin inbox for the team to review. You can reply here to keep the conversation together.';
  if (app) {
    const prior = app.interview_responses || {};
    const interview = prior.email_interview || { started: false, current: 0, answers: [] };
    if (interview.closed) return { responded: false, reason: 'opted_out' };
    // Retain every event's outcome, including interview-start events which have
    // no answer entry. A later email must not erase an earlier retry receipt.
    const outcomes = {
      ...(interview.event_outcomes || {}),
      ...(interview.last_event_id && typeof interview.last_reply === 'string'
        ? { [interview.last_event_id]: { reply: interview.last_reply } } : {}),
    };
    const savedOutcome = Object.hasOwn(outcomes, parsed.eventId) ? outcomes[parsed.eventId] : null;
    const alreadyAnswered = (interview.answers || []).some(
      (answer: { event_id?: string }) => answer.event_id === parsed.eventId,
    );
    if (savedOutcome && typeof savedOutcome.reply === 'string') {
      reply = savedOutcome.reply;
    } else if (alreadyAnswered) {
      // Historical answers predate per-event outcomes. Never append or advance
      // them again merely because their original reply receipt is unavailable.
      reply = 'Thank you. Your answer was already saved. The admissions team can continue this conversation with you.';
    } else if (!app.interview_completed && app.status !== 'enrolled') {
      const outcome = interviewReply(text, Number(interview.current || 0), !!interview.started);
      const answers =
        interview.started && text
          ? [
              ...(interview.answers || []),
              {
                question: EMAIL_INTERVIEW_QUESTIONS[interview.current],
                answer: text,
                event_id: parsed.eventId,
                received_at: new Date().toISOString(),
              },
            ]
          : interview.answers || [];
      reply = outcome.reply;
      if (!interview.started && !outcome.closed)
        reply += `\n\nContinue your program signup: https://www.elevateforhumanity.org/apply?program=${encodeURIComponent(app.program_interest || '')}`;
      const previousUpdatedAt = Date.parse(app.updated_at || '');
      const updatedAt = new Date(Math.max(Date.now(), Number.isFinite(previousUpdatedAt) ? previousUpdatedAt + 1 : 0)).toISOString();
      const update = db
        .from('applications')
        .update({
          updated_at: updatedAt,
          interview_responses: {
            ...prior,
            email_interview: {
              started: true,
              current: outcome.next,
              answers,
              closed: outcome.closed,
              event_outcomes: {
                ...outcomes,
                [parsed.eventId]: { reply, recorded_at: new Date().toISOString() },
              },
            },
          },
          next_step: outcome.closed
            ? 'Staff review: applicant declined email interview'
            : outcome.next === EMAIL_INTERVIEW_QUESTIONS.length
              ? 'Staff review: email interview complete'
              : `PARIS email interview: awaiting question ${outcome.next + 1}`,
        })
        .eq('id', app.id);
      // Compare-and-set prevents concurrent deliveries from discarding another
      // event's answer/outcome. A lost race retries from the new persisted state.
      const guarded = app.updated_at == null
        ? update.is('updated_at', null)
        : update.eq('updated_at', app.updated_at);
      const { data: saved, error } = await guarded.select('id').maybeSingle();
      if (error || !saved) throw new Error('Interview answer could not be saved');
    }
  }
  const subject = /^re:/i.test(parsed.subject) ? parsed.subject : `Re: ${parsed.subject}`;
  const { data: record, error: recordError } = await db
    .from('communication_email_messages')
    .insert({
      mailbox_id: mailbox.id,
      thread_id: inbound.thread_id,
      inbound_event_id: responseEvent,
      direction: 'outbound',
      status: 'pending',
      sender_email: mailbox.address,
      sender_name: 'PARIS — Elevate Virtual Assistant',
      to_addresses: [sender],
      reply_to: mailbox.address,
      subject,
      text_body: reply,
      html_body: textToEmailHtml(reply),
    })
    .select('id')
    .single();
  if (recordError?.code === '23505') return { responded: false, reason: 'already_claimed' };
  if (recordError || !record) throw new Error('PARIS reply claim could not be saved');
  const sent = await sendEmail({
    singleAttempt: true,
    to: sender,
    from: `PARIS — Elevate Virtual Assistant <${mailbox.address}>`,
    replyTo: mailbox.address,
    subject,
    text: reply,
    html: textToEmailHtml(reply),
  });
  const now = new Date().toISOString();
  const { error: savedError } = await db
    .from('communication_email_messages')
    .update({
      status: sent.success ? 'sent' : 'failed',
      provider_message_id: sent.data?.messageId || null,
      sent_at: sent.success ? now : null,
      error_message: sent.error || null,
    })
    .eq('id', record.id);
  if (savedError) throw new Error('PARIS delivery receipt could not be saved');
  await notifyParisMailResult(db, {
    messageId: record.id,
    threadId: inbound.thread_id,
    mailboxId: mailbox.id,
    mailboxAddress: mailbox.address,
    recipient: sender,
    subject,
    status: sent.success ? 'sent' : 'failed',
    preview: reply,
  });
  // Use a count query so concurrent staff replies cannot overwrite the counter.
  const receipt = await db
    .from('communication_email_messages')
    .select('id', { count: 'exact', head: true })
    .eq('thread_id', inbound.thread_id);
  await db
    .from('communication_email_threads')
    .update({ last_message_at: now, message_count: receipt.count || 1, updated_at: now })
    .eq('id', inbound.thread_id);
  return { responded: sent.success, reason: sent.success ? 'sent' : 'delivery_failed' };
}
