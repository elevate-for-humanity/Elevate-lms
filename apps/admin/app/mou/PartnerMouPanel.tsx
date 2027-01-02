'use client';

import { useCallback, useEffect, useState } from 'react';

type Partner = {
  id: string;
  name: string;
  contact_name: string | null;
  contact_email: string | null;
  mou_signed: boolean | null;
  mou_signed_at: string | null;
  city: string | null;
  state: string | null;
};

/**
 * Partner MOU generation: the built /api/admin/mou/employer and
 * /api/admin/mou/cdl routes (partner lists + signed MOU PDF generation via
 * the lib/documents generators) had no caller — the MOU admin UI only did
 * draft CRUD through the generic route. This panel lists employer and CDL
 * partners, collects the signer, generates the signed MOU PDF for download,
 * and the route marks the partner signed.
 */
export function PartnerMouPanel() {
  const [employers, setEmployers] = useState<Partner[] | null>(null);
  const [cdlPartners, setCdlPartners] = useState<Partner[] | null>(null);
  const [signers, setSigners] = useState<Record<string, { name: string; title: string }>>({});
  const [busyId, setBusyId] = useState<string | null>(null);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  const load = useCallback(async () => {
    try {
      const [empRes, cdlRes] = await Promise.all([
        fetch('/api/admin/mou/employer', { cache: 'no-store' }),
        fetch('/api/admin/mou/cdl', { cache: 'no-store' }),
      ]);
      if (empRes.ok) setEmployers((await empRes.json()).partners ?? []);
      if (cdlRes.ok) setCdlPartners((await cdlRes.json()).partners ?? []);
    } catch {
      setError('Could not load partner lists.');
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  async function generate(kind: 'employer' | 'cdl', partner: Partner) {
    const signer = signers[partner.id] ?? { name: partner.contact_name ?? '', title: '' };
    if (!signer.name.trim() || !signer.title.trim()) {
      setError('Enter the signer name and title before generating the MOU.');
      return;
    }
    setBusyId(partner.id);
    setError('');
    setNotice('');
    try {
      const body =
        kind === 'employer'
          ? {
              partner_id: partner.id,
              employer_name: partner.name,
              signer_name: signer.name.trim(),
              signer_title: signer.title.trim(),
              contact_email: partner.contact_email ?? undefined,
              city: partner.city ?? undefined,
              state: partner.state ?? 'IN',
            }
          : {
              partner_id: partner.id,
              company_name: partner.name,
              signer_name: signer.name.trim(),
              signer_title: signer.title.trim(),
              contact_email: partner.contact_email ?? undefined,
            };
      const res = await fetch(`/api/admin/mou/${kind}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      });
      if (!res.ok) {
        const errBody = await res.json().catch(() => ({}));
        throw new Error(errBody.error || `Generation failed (HTTP ${res.status}).`);
      }
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `${kind === 'employer' ? 'Employer' : 'CDL'}-MOU-${partner.name.replace(/\s+/g, '-')}.pdf`;
      a.click();
      URL.revokeObjectURL(url);
      setNotice(`Signed MOU generated for ${partner.name}.`);
      await load();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Generation failed.');
    } finally {
      setBusyId(null);
    }
  }

  function renderList(kind: 'employer' | 'cdl', partners: Partner[] | null, label: string) {
    return (
      <div>
        <h3 className="font-semibold text-slate-900">{label}</h3>
        {partners === null && <p className="mt-2 text-sm text-slate-500">Loading…</p>}
        {partners !== null && partners.length === 0 && (
          <p className="mt-2 text-sm text-slate-600">No {label.toLowerCase()} on record.</p>
        )}
        {partners !== null && partners.length > 0 && (
          <ul className="mt-2 divide-y divide-slate-100">
            {partners.map((p) => {
              const signer = signers[p.id] ?? { name: p.contact_name ?? '', title: '' };
              return (
                <li key={p.id} className="py-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <p className="font-medium text-slate-900">
                      {p.name}
                      {p.city ? <span className="font-normal text-slate-500"> · {p.city}, {p.state ?? ''}</span> : null}
                    </p>
                    <span className="text-xs font-semibold text-slate-500">
                      {p.mou_signed
                        ? `MOU signed${p.mou_signed_at ? ` ${new Date(p.mou_signed_at).toLocaleDateString()}` : ''}`
                        : 'MOU not signed'}
                    </span>
                  </div>
                  <div className="mt-2 flex flex-wrap items-center gap-2">
                    <input
                      aria-label={`Signer name for ${p.name}`}
                      value={signer.name}
                      onChange={(e) =>
                        setSigners((s) => ({ ...s, [p.id]: { ...signer, name: e.target.value } }))
                      }
                      placeholder="Signer name"
                      className="min-h-11 rounded-lg border border-slate-300 px-3 text-sm"
                    />
                    <input
                      aria-label={`Signer title for ${p.name}`}
                      value={signer.title}
                      onChange={(e) =>
                        setSigners((s) => ({ ...s, [p.id]: { ...signer, title: e.target.value } }))
                      }
                      placeholder="Signer title"
                      className="min-h-11 rounded-lg border border-slate-300 px-3 text-sm"
                    />
                    <button
                      type="button"
                      disabled={busyId === p.id}
                      onClick={() => void generate(kind, p)}
                      className="inline-flex min-h-11 items-center rounded-lg bg-slate-900 px-4 py-2 text-sm font-semibold text-white disabled:opacity-60"
                    >
                      {busyId === p.id ? 'Generating…' : 'Generate signed MOU PDF'}
                    </button>
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </div>
    );
  }

  return (
    <section aria-label="Partner MOU generation" className="mb-6 rounded-xl border border-slate-200 bg-white p-5">
      <h2 className="font-bold text-slate-900">Partner MOU generation</h2>
      <p className="mt-1 text-sm text-slate-600">
        Generate the signed employer or CDL partner MOU as a PDF. Generating marks the partner as
        signed with today&apos;s date.
      </p>
      {error && (
        <p role="alert" className="mt-3 text-sm font-medium text-red-700">
          {error}
        </p>
      )}
      {notice && <p className="mt-3 text-sm font-medium text-slate-800">{notice}</p>}
      <div className="mt-4 grid gap-6 lg:grid-cols-2">
        {renderList('employer', employers, 'Employer partners')}
        {renderList('cdl', cdlPartners, 'CDL partners')}
      </div>
    </section>
  );
}
