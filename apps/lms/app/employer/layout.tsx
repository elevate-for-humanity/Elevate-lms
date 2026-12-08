import type { Metadata } from 'next';
import { PlatformShell } from '@/components/platform/PlatformShell';
import { requireRole } from '@/lib/auth/require-role';
import { canPreviewEmployer } from '@/lib/admin/employer-preview-authority';
import { resolveEmployerAdminPreview } from '@/lib/admin/employer-preview';
import { EmployerPortalUnselected } from '@/components/employer/EmployerPortalUnselected';

export const metadata: Metadata = {
  title: { default: 'Employer Portal', template: '%s | Elevate Employer' },
  description: 'Hiring, candidates, workforce solutions, and employer operations.',
  manifest: '/manifest-employer.json',
  robots: { index: false, follow: false },
  appleWebApp: {
    capable: true,
    title: 'Elevate Hire',
    statusBarStyle: 'black-translucent',
  },
};

export const dynamic = 'force-dynamic';

export default async function EmployerPortalLayout({ children }: { children: React.ReactNode }) {
  const { user, profile, effectiveRoles } = await requireRole(['employer', 'sponsor', 'admin', 'staff']);
  const isAdmin = canPreviewEmployer(effectiveRoles);

  const shellUser = {
    id: user.id,
    email: user.email || '',
    full_name: profile.full_name || undefined,
    first_name: profile.first_name || undefined,
    last_name: profile.last_name || undefined,
  };

  if (isAdmin) {
    // Admins enter through a selected-employer preview (the binding the
    // Portal Switcher's employer launcher creates), exactly like Host
    // Shop previews. This layout used to redirect EVERY admin session
    // to the admin employers directory, which made the Employer portal
    // impossible to enter at all (Dec 7, 2026 sweep). With no selection,
    // render the neutral unselected state instead of bouncing.
    const preview = await resolveEmployerAdminPreview();
    if (!preview || preview.actorId !== user.id) {
      return (
        <PlatformShell user={shellUser} role="employer">
          <EmployerPortalUnselected />
        </PlatformShell>
      );
    }
  }

  return (
    <PlatformShell user={shellUser} role="employer">
      {children}
    </PlatformShell>
  );
}
