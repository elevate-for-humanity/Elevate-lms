'use client';

import { useId, useState } from 'react';
import { Download, Loader2 } from 'lucide-react';
import { exportEnrollmentCSV } from '../actions';

export default function ExportButton() {
  const [exporting, setExporting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const errorId = useId();

  const handleExport = async () => {
    setExporting(true);
    setError(null);
    let objectUrl: string | undefined;
    try {
      const csv = await exportEnrollmentCSV();
      const blob = new Blob([csv], { type: 'text/csv' });
      objectUrl = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = objectUrl;
      a.download = `enrollment-report-${new Date().toISOString().split('T')[0]}.csv`;
      a.click();
    } catch {
      setError('The enrollment report could not be exported. Please try again.');
    } finally {
      if (objectUrl) URL.revokeObjectURL(objectUrl);
      setExporting(false);
    }
  };

  return (
    <div className="flex flex-col items-start gap-2">
    <button
      onClick={handleExport}
      disabled={exporting}
      aria-describedby={error ? errorId : undefined}
      className="inline-flex items-center gap-2 px-4 py-2 bg-white border rounded-lg text-sm font-medium text-slate-900 hover:bg-slate-50 disabled:opacity-50"
    >
      {exporting ? <Loader2 className="w-4 h-4 animate-spin" /> : <Download className="w-4 h-4" />}
      {exporting ? 'Exporting...' : 'Export CSV'}
    </button>
    {error && <p id={errorId} role="alert" className="max-w-sm text-sm text-red-700">{error}</p>}
    </div>
  );
}
