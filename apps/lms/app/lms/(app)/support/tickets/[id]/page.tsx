import Link from 'next/link';
import { notFound, redirect } from 'next/navigation';
import { createClient } from '@/lib/supabase/server';
import { getVerifiedUser } from '@/lib/auth/resolve-session';
import { TicketReplyForm } from './TicketReplyForm';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'Support Ticket | Student Portal' };

export default async function SupportTicketPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const supabase = await createClient();
  const { user } = await getVerifiedUser(supabase);
  if (!user) redirect('/login?redirect=/lms/support');
  const { data: ticket } = await supabase
    .from('support_tickets')
    .select('id,subject,description,status,priority,created_at,updated_at,resolved_at')
    .eq('id', id)
    .eq('user_id', user.id)
    .maybeSingle();
  if (!ticket) notFound();
  const { data: replies } = await supabase
    .from('support_ticket_replies')
    .select('id,author_id,body,created_at')
    .eq('ticket_id', ticket.id)
    .order('created_at', { ascending: true });

  return (
    <main className="mx-auto max-w-3xl px-4 py-8">
      <Link href="/lms/support" className="text-sm font-semibold text-brand-blue-700 underline">← Back to Support</Link>
      <div className="mt-4 rounded-2xl border border-slate-200 bg-white p-6">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <h1 className="text-2xl font-bold text-slate-900">{ticket.subject}</h1>
          <span className="rounded-full bg-yellow-100 px-3 py-1 text-xs font-semibold text-yellow-800">{ticket.status || 'open'}</span>
        </div>
        <p className="mt-1 text-sm text-slate-500">
          Opened {ticket.created_at ? new Date(ticket.created_at).toLocaleString('en-US') : ''}
          {ticket.resolved_at ? ` · Resolved ${new Date(ticket.resolved_at).toLocaleString('en-US')}` : ''}
        </p>
        <p className="mt-4 whitespace-pre-wrap text-slate-800">{ticket.description}</p>
      </div>

      <section className="mt-6 space-y-3" aria-label="Replies">
        {(replies ?? []).map((reply: any) => (
          <article key={reply.id} className="rounded-xl border border-slate-200 bg-white p-5">
            <p className="text-xs font-semibold uppercase tracking-wide text-slate-500">
              {reply.author_id === user.id ? 'You' : 'Elevate Support'} · {new Date(reply.created_at).toLocaleString('en-US')}
            </p>
            <p className="mt-2 whitespace-pre-wrap text-slate-800">{reply.body}</p>
          </article>
        ))}
        {(replies ?? []).length === 0 && (
          <p className="rounded-xl border border-slate-200 bg-white p-5 text-slate-600">
            No replies yet. Add more detail below, or check back — staff replies will appear here.
          </p>
        )}
      </section>

      <TicketReplyForm ticketId={ticket.id} />
    </main>
  );
}
