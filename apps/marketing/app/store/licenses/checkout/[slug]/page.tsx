import { redirect } from 'next/navigation';
import { licenseRequestHref } from '@/lib/store/assisted-purchase';

export default async function LicenseCheckoutBridge({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  redirect(licenseRequestHref(slug));
}
