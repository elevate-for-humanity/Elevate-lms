import 'server-only';
import { sendEmail } from './sendgrid';

interface InternalEmail {
  to: string | string[];
  subject: string;
  html?: string;
  text?: string;
}

export function escapeMailValue(value: unknown) {
  return String(value ?? '').replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;')
    .replaceAll('"','&quot;').replaceAll("'",'&#39;');
}

// Server-only dispatch. No external endpoint accepts arbitrary recipients or HTML.
export async function deliverInternalEmail(payload: InternalEmail) {
  const html = payload.html || (payload.text && '<pre>' + escapeMailValue(payload.text) + '</pre>');
  const recipients = Array.isArray(payload.to) ? payload.to : [payload.to];
  if (!html || !recipients.length || recipients.some(x => !x || /[\r\n]/.test(x)) || /[\r\n]/.test(payload.subject))
    throw new Error('Invalid email payload');
  const receipt = await sendEmail({...payload,html,singleAttempt:true});
  if (!receipt.success) throw new Error('Mail delivery was not accepted');
  return receipt;
}

export async function sendInternalEmail(payload: InternalEmail): Promise<{ok:boolean;error?:string}> {
  try {
    await deliverInternalEmail(payload);
    return {ok:true};
  } catch {
    return {ok:false,error:'Mail delivery unconfirmed'};
  }
}
