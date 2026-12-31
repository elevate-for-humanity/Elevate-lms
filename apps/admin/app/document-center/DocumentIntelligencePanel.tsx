'use client';

import { useRef, useState } from 'react';
import { Loader2, ScanSearch } from 'lucide-react';

type AnalysisResult = {
  fileName: string;
  analysis: unknown;
  citations: Record<string, unknown>[];
  model: string;
};

/**
 * Document intelligence: posts a document to the built
 * /api/ai/document-intelligence route (workforce-document analysis with
 * citations, cost-metered, flagged for human review) and renders the result.
 * The route had no caller anywhere before this panel.
 */
export function DocumentIntelligencePanel() {
  const fileRef = useRef<HTMLInputElement>(null);
  const [file, setFile] = useState<File | null>(null);
  const [instructions, setInstructions] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [result, setResult] = useState<AnalysisResult | null>(null);

  async function analyze() {
    if (!file || busy) return;
    setBusy(true);
    setError('');
    setResult(null);
    try {
      const form = new FormData();
      form.set('file', file);
      if (instructions.trim()) form.set('instructions', instructions.trim());
      const res = await fetch('/api/ai/document-intelligence', { method: 'POST', body: form });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(body.error || `Analysis failed (HTTP ${res.status}).`);
      setResult({
        fileName: body.fileName ?? file.name,
        analysis: body.analysis,
        citations: Array.isArray(body.citations) ? body.citations : [],
        model: body.model ?? '',
      });
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Analysis failed.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <section aria-label="Document intelligence" className="mb-6 rounded-xl border border-slate-200 bg-white p-5">
      <h2 className="flex items-center gap-2 font-bold text-slate-900">
        <ScanSearch className="h-5 w-5 text-slate-500" />
        Analyze a document
      </h2>
      <p className="mt-1 text-sm text-slate-600">
        Run workforce-document analysis (PDF, DOCX, TXT, CSV, or image, up to 15 MB). Results are
        AI-generated and require human review before use.
      </p>
      <div className="mt-4 flex flex-wrap items-center gap-3">
        <button
          type="button"
          onClick={() => fileRef.current?.click()}
          className="rounded-lg border border-slate-300 px-4 py-2 text-sm font-semibold text-slate-800 hover:bg-slate-50"
        >
          {file ? file.name : 'Choose a document'}
        </button>
        <input
          ref={fileRef}
          type="file"
          accept=".pdf,.docx,.txt,.csv,.jpg,.jpeg,.png,.webp,.gif"
          className="hidden"
          onChange={(e) => setFile(e.target.files?.[0] ?? null)}
        />
        <input
          value={instructions}
          onChange={(e) => setInstructions(e.target.value)}
          placeholder="Optional: what should the analysis focus on?"
          className="min-h-11 flex-1 rounded-lg border border-slate-300 px-3 text-sm"
        />
        <button
          type="button"
          disabled={!file || busy}
          onClick={() => void analyze()}
          className="inline-flex min-h-11 items-center gap-2 rounded-lg bg-slate-900 px-4 py-2 text-sm font-semibold text-white disabled:opacity-60"
        >
          {busy && <Loader2 className="h-4 w-4 animate-spin" />}
          {busy ? 'Analyzing…' : 'Analyze'}
        </button>
      </div>
      {error && (
        <p role="alert" className="mt-3 text-sm font-medium text-red-700">
          {error}
        </p>
      )}
      {result && (
        <div className="mt-4 rounded-lg bg-slate-50 p-4">
          <p className="text-sm font-semibold text-slate-900">
            Analysis of {result.fileName}
            {result.model ? <span className="font-normal text-slate-500"> · {result.model}</span> : null}
          </p>
          {typeof result.analysis === 'string' ? (
            <p className="mt-2 whitespace-pre-wrap text-sm leading-6 text-slate-800">{result.analysis}</p>
          ) : (
            <pre className="mt-2 overflow-auto whitespace-pre-wrap text-sm leading-6 text-slate-800">
              {JSON.stringify(result.analysis, null, 2)}
            </pre>
          )}
          {result.citations.length > 0 && (
            <div className="mt-3 border-t border-slate-200 pt-3">
              <p className="text-xs font-bold uppercase tracking-wide text-slate-500">Citations</p>
              <ul className="mt-1 list-disc space-y-1 pl-5 text-sm text-slate-700">
                {result.citations.map((c, i) => (
                  <li key={i}>
                    {String(c.cited_text ?? c.title ?? c.document_title ?? JSON.stringify(c))}
                  </li>
                ))}
              </ul>
            </div>
          )}
        </div>
      )}
    </section>
  );
}
