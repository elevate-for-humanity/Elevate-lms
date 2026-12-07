import { requireProgramHolder } from '@/lib/auth/require-program-holder';

export async function ProgramHolderSectionLayout({ children }: { children: React.ReactNode }) {
  // Preserve the section's full approval gate; the parent owns the single navigation shell.
  await requireProgramHolder();
  return <ProgramHolderSection>{children}</ProgramHolderSection>;
}

export async function ProgramHolderOnboardingSectionLayout({ children }: { children: React.ReactNode }) {
  await requireProgramHolder({ allowPendingApproval: true });
  return <ProgramHolderSection>{children}</ProgramHolderSection>;
}

function ProgramHolderSection({ children }: { children: React.ReactNode }) {
  // Portal design rule (Elizabeth, Dec 7, 2026): everything lives in the
  // navigation and opens only as needed — a section page renders its own
  // tools, not a repeated per-tab "Your assignment" guide above them. The
  // guided walkthrough stays available on the Start Here page, where the
  // holder opens it on demand.
  return (
    <div className="p-4 sm:p-6">
      <div id="holder-task-tools" className="scroll-mt-24">
        {children}
      </div>
    </div>
  );
}
