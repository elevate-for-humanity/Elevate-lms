import { NextResponse } from 'next/server';
import { hydrateProcessEnv } from '@/lib/secrets';
import { requireAdminClient } from '@/lib/supabase/admin';
import { storeSmsEvent } from './sms-inbound';
import { maybeSendSmsAutoReply } from './sms-auto-reply';
import { inboundTwilioMedia, TWILIO_SMS_WEBHOOK, twilioAccountSid, validTwilioSignature } from './twilio';

const deliveryProgress = ['pending', 'accepted', 'queued', 'sending', 'sent'];
function advancesDelivery(current: string, next: string) {
  const previous = deliveryProgress.indexOf(current);
  return previous >= 0 && (['delivered', 'undelivered', 'failed', 'canceled'].includes(next)
    || deliveryProgress.indexOf(next) > previous);
}

export async function twilioSmsWebhook(request: Request, statusCallback = false) {
  await hydrateProcessEnv();
  const token = process.env.TWILIO_AUTH_TOKEN?.trim();
  if (!token) return NextResponse.json({ error: 'Messaging signature configuration unavailable.' }, { status: 503 });
  if (!request.headers.get('content-type')?.startsWith('application/x-www-form-urlencoded'))
    return new Response(null, { status: 415 });
  const body = await request.text();
  if (body.length > 128000) return new Response(null, { status: 413 });
  const params = new URLSearchParams(body);
  const url = TWILIO_SMS_WEBHOOK + (statusCallback ? '/status' : '');
  if (!validTwilioSignature(token, url, params, request.headers.get('x-twilio-signature') || ''))
    return new Response(null, { status: 403 });
  let account: string;
  try { account = twilioAccountSid(); } catch { return new Response(null, { status: 503 }); }
  const sid = params.get('MessageSid') || '';
  if (params.get('AccountSid') !== account || !/^(?:SM|MM)[a-f0-9]{32}$/i.test(sid))
    return new Response(null, { status: 403 });
  try {
    const db = await requireAdminClient();
    if (statusCallback) {
      const status = params.get('MessageStatus') || '';
      if (!['accepted','queued','sending','sent','delivered','undelivered','failed','canceled'].includes(status))
        return new Response(null, { status: 400 });
      const [{ data: message, error: readError }, { data: logs, error: logsError }] = await Promise.all([
        db.from('communication_sms_messages').select('id,status').eq('provider_message_id', sid).maybeSingle(),
        db.from('delivery_logs').select('id,status,metadata,sent_at').eq('provider_message_id', sid),
      ]);
      if (readError || logsError || (!message && !logs?.length))
        return new Response(null, { status: 503 }); // Retry a receipt that arrived before its acceptance record.
      const failed = ['undelivered','failed','canceled'].includes(status);
      // Keep a bounded provider code, never the free-form callback message (which
      // may contain recipient data). HTTP acceptance is not delivery evidence.
      const rawCode = params.get('ErrorCode') || '';
      const errorCode = failed && /^[1-9]\d{0,5}$/.test(rawCode) ? rawCode : null;
      const errorMessage = failed
        ? `Twilio reported a delivery failure${errorCode ? ` (code ${errorCode})` : ''}.`
        : null;
      const receivedAt = new Date().toISOString();
      if (message && advancesDelivery(message.status, status)) {
        const result = await db.from('communication_sms_messages').update({ status,
          error_message: errorMessage })
          .eq('id', message.id).eq('status', message.status).select('id').maybeSingle();
        if (result.error || !result.data) throw Error('Message status storage changed; retry receipt');
      }
      for (const log of logs || []) {
        const metadata = log.metadata && typeof log.metadata === 'object' && !Array.isArray(log.metadata)
          ? log.metadata : {};
        const previous = log.status === 'pending' && typeof metadata.providerStatus === 'string'
          ? metadata.providerStatus : log.status;
        if (!advancesDelivery(previous, status)) continue;
        let update = db.from('delivery_logs').update({
          status: failed ? 'failed' : status === 'delivered' ? 'delivered' : status === 'sent' ? 'sent' : 'pending',
          ...(['sent','delivered'].includes(status) && !log.sent_at ? { sent_at: receivedAt } : {}),
          error_message: errorMessage,
          metadata: { ...metadata, providerStatus: status, providerErrorCode: errorCode,
            statusCallbackReceivedAt: receivedAt },
        }).eq('id', log.id).eq('status', log.status);
        // Compare the exact JSON snapshot as well as status so a concurrent
        // receipt or metadata writer cannot be silently overwritten.
        update = log.metadata == null ? update.is('metadata', null)
          : update.eq('metadata', JSON.stringify(log.metadata));
        const result = await update.select('id').maybeSingle();
        if (result.error || !result.data) throw Error('Delivery status storage changed; retry receipt');
      }
      return new Response(null, { status: 204 });
    }
    const from = params.get('From') || '', to = params.get('To') || '';
    if (!/^\+[1-9]\d{7,14}$/.test(from) || !/^\+[1-9]\d{7,14}$/.test(to))
      return new Response(null, { status: 400 });
    const { data: number, error } = await db.from('phone_numbers').select('id').eq('e164', to)
      .eq('provider', 'twilio').eq('status', 'active').maybeSingle();
    if (error || !number) return new Response(null, { status: 503 });
    const stored = await storeSmsEvent(db, { data: { id: `twilio:${sid}`, event_type: 'message.received', payload: {
      id: sid, from: { phone_number: from }, to: [{ phone_number: to }], text: params.get('Body') || '',
      media: inboundTwilioMedia(params),
    } } });
    if (stored?.phoneSystemId) {
      // Best effort: the inbound text is already stored, so an auto-reply
      // problem must never fail this webhook — Twilio would retry the
      // delivery and re-run the whole intake. maybeSendSmsAutoReply also
      // dedupes to at most one reply per sender per 24 hours.
      try {
        await maybeSendSmsAutoReply(db, {
          phoneSystemId: stored.phoneSystemId,
          businessNumber: to,
          senderNumber: from,
          inboundBody: params.get('Body') || '',
          inboundEventId: `twilio:${sid}`,
          ownerProfileId: stored.ownerProfileId,
        });
      } catch { /* The auto-reply is best effort; the inbox copy is authoritative. */ }
    }
    return new Response('<?xml version="1.0" encoding="UTF-8"?><Response/>', {
      headers: { 'Content-Type': 'text/xml; charset=utf-8' },
    });
  } catch {
    return NextResponse.json({ error: 'Message storage is temporarily unavailable.' }, { status: 503 });
  }
}
