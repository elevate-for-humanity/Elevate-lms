import { createClient } from '@/lib/supabase/server';
import { redirect } from 'next/navigation';
import Link from 'next/link';
import { Metadata } from 'next';
import { MessageSquare, Send, Briefcase, ChevronLeft } from 'lucide-react';
import { logger } from '@/lib/logger';
import { getErrorContext, normalizeError } from '@/lib/errors/normalize-error';
import { getVerifiedUser } from '@/lib/auth/resolve-session';

export const metadata: Metadata = {
  title: 'Career Services Messages | LMS',
  description: 'Message career services team.',
};

export const dynamic = 'force-dynamic';

export default async function CareerMessagesPage() {
  const supabase = await createClient();
  const verifiedSession = await getVerifiedUser(supabase);
  if (verifiedSession.status === 'verification_unavailable') {
    throw new Error('AUTH_VERIFICATION_UNAVAILABLE');
  }
  const user = verifiedSession.user;

  if (!user) redirect('/login?redirect=/lms/messages/career');

  // Fetch messages from database
  const { data: messages, error } = await supabase
    .from('messages')
    .select(
      `
      id,
      content,
      created_at,
      is_read,
      sender_id,
      sender:profiles!messages_sender_id_fkey(full_name)
    `,
    )
    .or(`sender_id.eq.${user.id},recipient_id.eq.${user.id}`)
    .eq('message_type', 'career')
    .order('created_at', { ascending: false })
    .limit(50);

  if (error) {
    logger.error('Error fetching messages', normalizeError(error, 'Failed to fetch messages'), getErrorContext(error));
  }

  const messageList = messages || [];

  return (
    <div className="min-h-screen bg-white">
      <div className="bg-white border-b">
        <div className="max-w-4xl mx-auto px-4 py-4">
          <div className="flex items-center gap-4">
            <Link href="/lms/messages" className="p-2 hover:bg-white rounded-lg">
              <ChevronLeft className="w-5 h-5" />
            </Link>
            <div>
              <h1 className="text-xl font-bold text-slate-900">Career Services</h1>
              <p className="text-sm text-slate-700">
                Get help with job placement and career guidance
              </p>
            </div>
          </div>
        </div>
      </div>

      <div className="max-w-4xl mx-auto px-4 py-8">
        {messageList.length > 0 ? (
          <div className="bg-white rounded-xl border divide-y">
            {messageList.map((msg: any) => {
              const isFromMe = msg.sender_id === user.id;

              return (
                <div key={msg.id} className="p-4 hover:bg-white">
                  <div className="flex items-start gap-3">
                    <div className="w-10 h-10 bg-brand-green-100 rounded-full flex items-center justify-center">
                      <Briefcase className="w-5 h-5 text-brand-green-600" />
                    </div>
                    <div className="flex-1">
                      <div className="flex items-center justify-between">
                        <p className="font-medium text-slate-900">
                          {isFromMe ? 'You' : msg.sender?.full_name || 'Career Services'}
                        </p>
                        <span className="text-xs text-slate-700">
                          {new Date(msg.created_at).toLocaleDateString()}
                        </span>
                      </div>
                      <p className="text-slate-700 mt-1">{msg.content}</p>
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        ) : (
          <div className="bg-white rounded-xl border p-12 text-center">
            <MessageSquare className="w-16 h-16 text-slate-700 mx-auto mb-4" />
            <h2 className="text-xl font-semibold text-slate-900 mb-2">No messages yet</h2>
            <p className="text-slate-700 mb-6">
              Reach out to our career services team for job placement assistance.
            </p>
            <Link
              href="/lms/messages?type=career"
              className="inline-flex items-center gap-2 px-6 py-3 bg-brand-blue-600 text-white rounded-lg hover:bg-brand-blue-700"
            >
              <Send className="w-4 h-4" />
              Contact Career Services
            </Link>
          </div>
        )}
      </div>
    </div>
  );
}
