import type { Metadata } from 'next';
import { redirect } from 'next/navigation';

export const metadata: Metadata = {
  robots: { index: false, follow: false },
};

/**
 * The Invicta account surface lives inside the studio (plan, credits,
 * workspace, sessions). This route exists so the address a customer
 * naturally tries — /apps/invicta/account — lands there instead of
 * the 404 the Dec 25, 2026 production walk hit.
 */
export default function InvictaAccountPage() {
  redirect('/apps/invicta/studio');
}
