import { requireAdminClient } from '@/lib/supabase/admin';
import { canParisRespond } from './mail-filters';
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

/** Inbound delivery stores the original. Only the owner review workflow can authorize a reply. */
export async function respondToParisMail(parsed: ParsedInboundEmail) {
  if (!canParisRespond(parsed)) return { responded: false, reason: 'automated_or_internal' };
  const db = await requireAdminClient();
  const { data: inbox, error: inboxError } = await db
    .from('communication_email_mailboxes')
    .select('id,address')
    .eq('active', true)
    .eq('paris_enabled', true)
    .in('address', inboundDeliveryRecipients(parsed));
  if (inboxError) throw new Error('PARIS mailbox settings unavailable');
  if (!inbox?.length) return { responded: false, reason: 'not_enabled' };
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
  // A delivery is neither approval of an outbound message nor an interview answer.
  const text = (parsed.text || '').split(/\nOn .*wrote:|\n[- ]*Original Message|\n>/)[0].trim();
  const acknowledgment = !text || /^(received|thanks|thank you|ok|okay)[.!]*$/i.test(text);
  return {
    responded: false,
    reason: acknowledgment ? 'no_substantive_text' : 'owner_approval_required',
  };
}
