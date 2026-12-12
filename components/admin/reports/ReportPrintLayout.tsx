import type { ReactNode } from 'react';
import { ReportPrintButton } from './ReportPrintButton';
import './report-print.css';

export function ReportPrintLayout({ children }: { children: ReactNode }) {
  return (
    <>
      <div className="mx-auto flex max-w-7xl justify-end px-4 pt-4 print:hidden">
        <ReportPrintButton />
      </div>
      <div data-admin-print-report>{children}</div>
    </>
  );
}
