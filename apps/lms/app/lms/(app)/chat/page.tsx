import type { Metadata } from 'next';
import { redirect } from 'next/navigation';

export const metadata: Metadata = { title: 'Messages | LMS', robots: { index: false, follow: false } };

// One messaging door: conversations live in /lms/messages.
export default function ChatPage() {
  redirect('/lms/messages');
}
