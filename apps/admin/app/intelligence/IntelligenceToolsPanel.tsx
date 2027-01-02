'use client';

import { useState } from 'react';
import { BookOpenText, Loader2, Palette, Table2 } from 'lucide-react';

type ToolKey = 'knowledge' | 'tabular' | 'visual';

type KnowledgeResult = {
  answer: string;
  citations: Array<{ sourceId: string; title: string }>;
  provider?: string;
  model?: string;
};

type TabularResult = { value: string; mode: string };

type VisualSpec = {
  title?: string;
  subtitle?: string;
  narrative?: string;
  layout: string;
  hierarchy: string[];
  copy: Array<{ role: string; text: string }>;
  visualPrompt?: string;
  dataPoints?: Array<{ label: string; value: string }>;
  refinements?: string[];
};

const inputCls =
  'w-full rounded-lg border border-slate-700 bg-slate-800 px-3 py-2 text-sm text-slate-100 placeholder:text-slate-500 focus:border-slate-500 focus:outline-none';
const labelCls = 'block text-xs font-medium text-slate-400 mb-1';
const cardCls = 'bg-slate-900 border border-slate-800 rounded-xl p-5 mb-6';

function parseCsv(text: string): Record<string, unknown>[] {
  const lines = text.split('\n').map((l) => l.trim()).filter(Boolean);
  if (lines.length < 2) return [];
  const headers = lines[0].split(',').map((h) => h.trim());
  return lines.slice(1, 101).map((line) => {
    const cells = line.split(',');
    const row: Record<string, unknown> = {};
    headers.forEach((h, i) => {
      row[h] = (cells[i] ?? '').trim();
    });
    return row;
  });
}

export default function IntelligenceToolsPanel() {
  const [tool, setTool] = useState<ToolKey>('knowledge');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Knowledge state
  const [kMode, setKMode] = useState('answer');
  const [kQuestion, setKQuestion] = useState('');
  const [kSourceTitle, setKSourceTitle] = useState('');
  const [kSourceContent, setKSourceContent] = useState('');
  const [kResult, setKResult] = useState<KnowledgeResult | null>(null);

  // Tabular state
  const [tMode, setTMode] = useState('summarize');
  const [tInstruction, setTInstruction] = useState('');
  const [tCsv, setTCsv] = useState('');
  const [tCategories, setTCategories] = useState('');
  const [tResults, setTResults] = useState<TabularResult[] | null>(null);

  // Visual state
  const [vMode, setVMode] = useState('create');
  const [vTarget, setVTarget] = useState('hero');
  const [vInstruction, setVInstruction] = useState('');
  const [vCurrent, setVCurrent] = useState('');
  const [vSpec, setVSpec] = useState<VisualSpec | null>(null);

  async function post(url: string, body: unknown) {
    const res = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      throw new Error(
        (data as { error?: string }).error ?? `Request failed (${res.status})`,
      );
    }
    return data as Record<string, unknown>;
  }

  async function runKnowledge(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    setKResult(null);
    try {
      const data = await post('/api/admin/intelligence/knowledge', {
        mode: kMode,
        question: kQuestion,
        sources: [
          {
            id: 'source-1',
            title: kSourceTitle || 'Pasted source',
            content: kSourceContent,
            type: 'pasted',
          },
        ],
      });
      setKResult((data.result as KnowledgeResult) ?? null);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Knowledge analysis failed');
    } finally {
      setBusy(false);
    }
  }

  async function runTabular(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    setTResults(null);
    try {
      const rows = parseCsv(tCsv);
      if (!rows.length) throw new Error('Paste CSV with a header row and at least one data row.');
      const data = await post('/api/admin/intelligence/tabular', {
        rows,
        mode: tMode,
        instruction: tInstruction,
        categories:
          tMode === 'categorize' && tCategories.trim()
            ? tCategories.split(',').map((c) => c.trim()).filter(Boolean)
            : undefined,
      });
      setTResults((data.results as TabularResult[]) ?? []);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Tabular analysis failed');
    } finally {
      setBusy(false);
    }
  }

  async function runVisual(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    setVSpec(null);
    try {
      let current: Record<string, unknown> | undefined;
      if (vMode !== 'create') {
        try {
          current = JSON.parse(vCurrent) as Record<string, unknown>;
        } catch {
          throw new Error('Current composition must be valid JSON for refine/beautify/infographic.');
        }
      }
      const data = await post('/api/admin/intelligence/visual', {
        mode: vMode,
        instruction: vInstruction,
        target: vTarget,
        current,
      });
      setVSpec((data.spec as VisualSpec) ?? null);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Visual composition failed');
    } finally {
      setBusy(false);
    }
  }

  const tabBtn = (key: ToolKey, label: string, Icon: typeof BookOpenText) => (
    <button
      key={key}
      type="button"
      onClick={() => {
        setTool(key);
        setError(null);
      }}
      className={`inline-flex items-center gap-2 rounded-full px-4 py-2 text-xs font-medium ${
        tool === key ? 'bg-slate-100 text-slate-900' : 'bg-slate-800 text-slate-300 hover:bg-slate-700'
      }`}
    >
      <Icon className="h-3.5 w-3.5" /> {label}
    </button>
  );

  return (
    <section className={cardCls}>
      <div className="mb-1 flex items-center justify-between">
        <h2 className="text-base font-semibold text-slate-100">Intelligence tools</h2>
      </div>
      <p className="mb-4 text-xs text-slate-400">
        Knowledge Q&amp;A over your own sources, batch analysis over pasted rows, and visual composition specs.
      </p>
      <div className="mb-5 flex flex-wrap gap-2">
        {tabBtn('knowledge', 'Knowledge Q&A', BookOpenText)}
        {tabBtn('tabular', 'Tabular batch', Table2)}
        {tabBtn('visual', 'Visual composer', Palette)}
      </div>

      {error && (
        <div className="mb-4 rounded-lg border border-red-800 bg-red-950/50 px-3 py-2 text-xs text-red-300">
          {error}
        </div>
      )}

      {tool === 'knowledge' && (
        <form onSubmit={runKnowledge} className="space-y-3">
          <div className="grid gap-3 sm:grid-cols-2">
            <div>
              <label className={labelCls}>Mode</label>
              <select className={inputCls} value={kMode} onChange={(e) => setKMode(e.target.value)}>
                <option value="answer">Answer</option>
                <option value="summarize">Summarize</option>
                <option value="compare">Compare</option>
                <option value="actions">Extract actions</option>
                <option value="risks">Identify risks</option>
              </select>
            </div>
            <div>
              <label className={labelCls}>Source title</label>
              <input className={inputCls} value={kSourceTitle} onChange={(e) => setKSourceTitle(e.target.value)} placeholder="e.g. Program handbook 2026" />
            </div>
          </div>
          <div>
            <label className={labelCls}>Source text</label>
            <textarea className={inputCls} rows={6} value={kSourceContent} onChange={(e) => setKSourceContent(e.target.value)} required placeholder="Paste the document text the answer must come from…" />
          </div>
          <div>
            <label className={labelCls}>Question</label>
            <input className={inputCls} value={kQuestion} onChange={(e) => setKQuestion(e.target.value)} required placeholder="Ask about the source…" />
          </div>
          <button type="submit" disabled={busy} className="inline-flex items-center gap-2 rounded-lg bg-slate-100 px-4 py-2 text-sm font-medium text-slate-900 hover:bg-white disabled:opacity-50">
            {busy && <Loader2 className="h-4 w-4 animate-spin" />} Ask
          </button>
          {kResult && (
            <div className="rounded-lg border border-slate-800 bg-slate-950 p-4">
              <p className="whitespace-pre-wrap text-sm text-slate-200">{kResult.answer}</p>
              {kResult.citations?.length > 0 && (
                <p className="mt-3 text-xs text-slate-500">
                  Sources: {kResult.citations.map((c) => c.title).join(' · ')}
                  {kResult.model ? ` · ${kResult.model}` : ''}
                </p>
              )}
            </div>
          )}
        </form>
      )}

      {tool === 'tabular' && (
        <form onSubmit={runTabular} className="space-y-3">
          <div className="grid gap-3 sm:grid-cols-2">
            <div>
              <label className={labelCls}>Mode</label>
              <select className={inputCls} value={tMode} onChange={(e) => setTMode(e.target.value)}>
                <option value="generate">Generate</option>
                <option value="summarize">Summarize</option>
                <option value="categorize">Categorize</option>
                <option value="sentiment">Sentiment</option>
                <option value="extract">Extract</option>
              </select>
            </div>
            {tMode === 'categorize' && (
              <div>
                <label className={labelCls}>Categories (comma-separated)</label>
                <input className={inputCls} value={tCategories} onChange={(e) => setTCategories(e.target.value)} placeholder="urgent, routine, follow-up" />
              </div>
            )}
          </div>
          <div>
            <label className={labelCls}>Rows (CSV, header row first, max 100)</label>
            <textarea className={inputCls} rows={6} value={tCsv} onChange={(e) => setTCsv(e.target.value)} required placeholder={'name,program,status\nJordan Lee,Barber,active'} />
          </div>
          <div>
            <label className={labelCls}>Instruction</label>
            <input className={inputCls} value={tInstruction} onChange={(e) => setTInstruction(e.target.value)} required placeholder="What should happen to each row…" />
          </div>
          <button type="submit" disabled={busy} className="inline-flex items-center gap-2 rounded-lg bg-slate-100 px-4 py-2 text-sm font-medium text-slate-900 hover:bg-white disabled:opacity-50">
            {busy && <Loader2 className="h-4 w-4 animate-spin" />} Run batch
          </button>
          {tResults && (
            <div className="overflow-x-auto rounded-lg border border-slate-800">
              <table className="w-full text-xs">
                <thead className="bg-slate-800">
                  <tr>
                    <th className="px-3 py-2 text-left font-medium text-slate-400">Row</th>
                    <th className="px-3 py-2 text-left font-medium text-slate-400">Result</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-800">
                  {tResults.map((r, i) => (
                    <tr key={i}>
                      <td className="px-3 py-2 text-slate-500">{i + 1}</td>
                      <td className="px-3 py-2 text-slate-200">{r.value}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </form>
      )}

      {tool === 'visual' && (
        <form onSubmit={runVisual} className="space-y-3">
          <div className="grid gap-3 sm:grid-cols-2">
            <div>
              <label className={labelCls}>Mode</label>
              <select className={inputCls} value={vMode} onChange={(e) => setVMode(e.target.value)}>
                <option value="create">Create</option>
                <option value="refine">Refine</option>
                <option value="beautify">Beautify</option>
                <option value="infographic">Infographic</option>
              </select>
            </div>
            <div>
              <label className={labelCls}>Target</label>
              <select className={inputCls} value={vTarget} onChange={(e) => setVTarget(e.target.value)}>
                <option value="slide">Slide</option>
                <option value="section">Section</option>
                <option value="hero">Hero</option>
                <option value="program-card">Program card</option>
                <option value="infographic">Infographic</option>
                <option value="course-visual">Course visual</option>
              </select>
            </div>
          </div>
          <div>
            <label className={labelCls}>Instruction</label>
            <textarea className={inputCls} rows={3} value={vInstruction} onChange={(e) => setVInstruction(e.target.value)} required placeholder="Describe the visual to compose…" />
          </div>
          {vMode !== 'create' && (
            <div>
              <label className={labelCls}>Current composition (JSON spec)</label>
              <textarea className={inputCls} rows={5} value={vCurrent} onChange={(e) => setVCurrent(e.target.value)} placeholder='Paste the spec returned by a previous run…' />
            </div>
          )}
          <button type="submit" disabled={busy} className="inline-flex items-center gap-2 rounded-lg bg-slate-100 px-4 py-2 text-sm font-medium text-slate-900 hover:bg-white disabled:opacity-50">
            {busy && <Loader2 className="h-4 w-4 animate-spin" />} Compose
          </button>
          {vSpec && (
            <div className="space-y-3 rounded-lg border border-slate-800 bg-slate-950 p-4 text-sm text-slate-200">
              {vSpec.title && <p className="text-base font-semibold">{vSpec.title}</p>}
              {vSpec.subtitle && <p className="text-slate-400">{vSpec.subtitle}</p>}
              {vSpec.narrative && <p className="whitespace-pre-wrap">{vSpec.narrative}</p>}
              <p><span className="text-slate-500">Layout:</span> {vSpec.layout}</p>
              {vSpec.hierarchy?.length > 0 && (
                <p><span className="text-slate-500">Hierarchy:</span> {vSpec.hierarchy.join(' → ')}</p>
              )}
              {vSpec.copy?.length > 0 && (
                <ul className="space-y-1">
                  {vSpec.copy.map((c, i) => (
                    <li key={i}><span className="text-slate-500">{c.role}:</span> {c.text}</li>
                  ))}
                </ul>
              )}
              {vSpec.visualPrompt && <p><span className="text-slate-500">Image prompt:</span> {vSpec.visualPrompt}</p>}
              {vSpec.dataPoints && vSpec.dataPoints.length > 0 && (
                <ul className="space-y-1">
                  {vSpec.dataPoints.map((d, i) => (
                    <li key={i}><span className="text-slate-500">{d.label}:</span> {d.value}</li>
                  ))}
                </ul>
              )}
              <details>
                <summary className="cursor-pointer text-xs text-slate-500">Full spec (JSON) — copy into “Current composition” to refine</summary>
                <pre className="mt-2 overflow-auto rounded bg-slate-900 p-3 text-[11px] text-slate-300">{JSON.stringify(vSpec, null, 2)}</pre>
              </details>
            </div>
          )}
        </form>
      )}
    </section>
  );
}
