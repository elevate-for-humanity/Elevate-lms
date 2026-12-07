import Link from 'next/link';
import { Building2 } from 'lucide-react';

/**
 * Neutral unselected state for the Employer portal, shown to platform
 * admins who have not selected an employer. The portal used to redirect
 * every admin session back to the admin employers directory, so it
 * could not be entered at all (Dec 7, 2026 sweep). Like the Program
 * Holder portal's neutral preview, this renders the portal frame with
 * an honest explanation and the way in — no employer data is shown.
 */
export function EmployerPortalUnselected() {
  return (
    <div className="flex min-h-[60vh] items-center justify-center px-4 py-10">
      <div className="w-full max-w-md rounded-2xl border border-slate-200 bg-white p-8 text-center shadow-sm">
        <Building2 className="mx-auto mb-4 h-12 w-12 text-slate-500" />
        <h1 className="mb-2 text-2xl font-bold text-slate-900">No employer selected</h1>
        <p className="mb-6 text-slate-600">
          You are signed in as a platform administrator. The Employer portal shows one
          employer&apos;s own dashboard, so pick the employer first — the selection is bound to
          this browser for one hour, the same way Host Shop previews work.
        </p>
        <Link
          href="https://admin.elevateforhumanity.org/portals"
          className="inline-flex items-center justify-center rounded-lg bg-brand-blue-600 px-6 py-3 font-semibold text-white hover:bg-brand-blue-700"
        >
          Choose an employer in the Portal Switcher
        </Link>
        <p className="mt-4 text-sm text-slate-500">
          Employer accounts sign in directly and never see this screen.
        </p>
      </div>
    </div>
  );
}
