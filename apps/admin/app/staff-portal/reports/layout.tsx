import type { ReactNode } from 'react';
import { ReportPrintLayout } from '@/components/admin/reports/ReportPrintLayout';

export default function Layout({ children }: { children: ReactNode }) {
  return <ReportPrintLayout>{children}</ReportPrintLayout>;
}
