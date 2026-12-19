import type { Metadata } from 'next';
import { redirect } from 'next/navigation';

export const metadata: Metadata = {
  robots: { index: false, follow: false },
};

export default function LegacyBarberHostShopApplyPage() {
  redirect('/partners/host-shop/apply?program=barber');
}
