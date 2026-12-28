'use client';

import { useRef, useState } from 'react';
import { useRouter } from 'next/navigation';

export type TenantContact = {
  id: string;
  name: string;
  email: string | null;
  phone: string | null;
  company: string | null;
  notes: string | null;
  origin: string;
  origin_detail: string | null;
  created_at: string;
};

const ORIGIN_LABELS: Record<string, string> = {
  website: 'From your website',
  import: 'Imported',
  manual: 'Added by you',
};

type ImportResult = {
  imported: number;
  duplicates: number;
  failed: number;
  errors: string[];
};

export function OwnerContacts({
  websiteId,
  initialContacts,
}: {
  websiteId: string;
  initialContacts: TenantContact[];
}) {
  const router = useRouter();
  const [contacts, setContacts] = useState<TenantContact[]>(initialContacts);
  const [form, setForm] = useState({ name: '', email: '', phone: '', company: '', notes: '' });
  const [adding, setAdding] = useState(false);
  const [addError, setAddError] = useState<string | null>(null);
  const [addNote, setAddNote] = useState<string | null>(null);
  const [importing, setImporting] = useState(false);
  const [importError, setImportError] = useState<string | null>(null);
  const [importResult, setImportResult] = useState<ImportResult | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);

  function setField(field: keyof typeof form) {
    return (event: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => {
      setForm((prev) => ({ ...prev, [field]: event.target.value }));
    };
  }

  async function addContact(event: React.FormEvent) {
    event.preventDefault();
    if (adding) return;
    setAdding(true);
    setAddError(null);
    setAddNote(null);
    try {
      const response = await fetch('/api/tenant-sites/contacts', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ websiteId, ...form }),
      });
      const body = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(body.error || 'Could not save the contact. Try again.');
      if (body.contact) {
        setContacts((prev) =>
          prev.some((c) => c.id === body.contact.id) ? prev : [body.contact, ...prev],
        );
      }
      setAddNote(
        body.deduped
          ? 'That person is already in your contacts — no duplicate was added.'
          : 'Contact added.',
      );
      setForm({ name: '', email: '', phone: '', company: '', notes: '' });
      router.refresh();
    } catch (err) {
      setAddError(err instanceof Error ? err.message : 'Could not save the contact. Try again.');
    } finally {
      setAdding(false);
    }
  }

  async function importCsv(event: React.ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file || importing) return;
    setImporting(true);
    setImportError(null);
    setImportResult(null);
    try {
      const formData = new FormData();
      formData.set('websiteId', websiteId);
      formData.set('file', file);
      const response = await fetch('/api/tenant-sites/contacts/import', {
        method: 'POST',
        body: formData,
      });
      const body = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(body.error || 'The import could not be read. Try again.');
      setImportResult({
        imported: body.imported ?? 0,
        duplicates: body.duplicates ?? 0,
        failed: body.failed ?? 0,
        errors: Array.isArray(body.errors) ? body.errors : [],
      });
      router.refresh();
    } catch (err) {
      setImportError(err instanceof Error ? err.message : 'The import could not be read. Try again.');
    } finally {
      setImporting(false);
    }
  }

  const inputClass =
    'w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 placeholder:text-slate-400';

  return (
    <div>
      {!contacts.length ? (
        <p className="mt-4 text-sm text-slate-500">
          No contacts yet. Add somebody by hand below, import a list you already have, or save an
          inquiry as a contact — your book grows from all three.
        </p>
      ) : (
        <div className="mt-4 divide-y divide-slate-100">
          {contacts.map((contact) => (
            <article key={contact.id} className="py-3">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div>
                  <h3 className="font-black text-slate-950">{contact.name}</h3>
                  <div className="mt-1 flex flex-wrap gap-3 text-sm text-slate-600">
                    {contact.email ? (
                      <a href={`mailto:${contact.email}`} className="font-bold text-brand-red-700 hover:underline">
                        {contact.email}
                      </a>
                    ) : null}
                    {contact.phone ? (
                      <a href={`tel:${contact.phone}`} className="font-semibold hover:underline">
                        {contact.phone}
                      </a>
                    ) : null}
                    {contact.company ? <span>{contact.company}</span> : null}
                    <span className="text-slate-400">
                      {ORIGIN_LABELS[contact.origin] || contact.origin} ·{' '}
                      {new Date(contact.created_at).toLocaleDateString('en-US', {
                        month: 'short',
                        day: 'numeric',
                        year: 'numeric',
                      })}
                    </span>
                  </div>
                  {contact.notes ? (
                    <p className="mt-1 max-w-3xl text-sm text-slate-700">{contact.notes}</p>
                  ) : null}
                </div>
              </div>
            </article>
          ))}
        </div>
      )}

      <div className="mt-6 grid gap-6 lg:grid-cols-2">
        <form onSubmit={addContact} className="rounded-xl bg-slate-50 p-4">
          <h3 className="font-black text-slate-950">Add a contact</h3>
          <div className="mt-3 grid gap-3">
            <input
              className={inputClass}
              placeholder="Name"
              value={form.name}
              onChange={setField('name')}
              required
            />
            <input
              className={inputClass}
              placeholder="Email"
              type="email"
              value={form.email}
              onChange={setField('email')}
            />
            <input
              className={inputClass}
              placeholder="Phone"
              value={form.phone}
              onChange={setField('phone')}
            />
            <input
              className={inputClass}
              placeholder="Company (optional)"
              value={form.company}
              onChange={setField('company')}
            />
            <textarea
              className={inputClass}
              placeholder="Notes (optional)"
              rows={3}
              value={form.notes}
              onChange={setField('notes')}
            />
          </div>
          {addError ? <p className="mt-2 text-xs font-semibold text-red-700">{addError}</p> : null}
          {addNote ? <p className="mt-2 text-xs font-semibold text-emerald-700">{addNote}</p> : null}
          <button
            type="submit"
            disabled={adding}
            className="mt-3 rounded-lg bg-slate-950 px-4 py-2 text-sm font-bold text-white disabled:opacity-60"
          >
            {adding ? 'Adding…' : 'Add contact'}
          </button>
        </form>

        <div className="rounded-xl bg-slate-50 p-4">
          <h3 className="font-black text-slate-950">Import your contacts</h3>
          <p className="mt-2 text-sm text-slate-600">
            Upload a CSV file from a spreadsheet — one person per row, with columns for name, email,
            phone, and (if you have them) company and notes. Anyone already in your book is skipped,
            never duplicated. Up to 10 MB and 25,000 rows.
          </p>
          <input ref={fileRef} type="file" accept=".csv,text/csv" className="hidden" onChange={importCsv} />
          <button
            type="button"
            disabled={importing}
            onClick={() => fileRef.current?.click()}
            className="mt-3 rounded-lg border border-slate-300 bg-white px-4 py-2 text-sm font-bold text-slate-800 disabled:opacity-60"
          >
            {importing ? 'Importing…' : 'Choose a CSV file'}
          </button>
          {importError ? <p className="mt-2 text-xs font-semibold text-red-700">{importError}</p> : null}
          {importResult ? (
            <div className="mt-3 text-sm text-slate-700">
              <p className="font-semibold">
                Imported {importResult.imported} · Skipped {importResult.duplicates} already in your
                book · {importResult.failed} could not be read
              </p>
              {importResult.errors.length ? (
                <ul className="mt-2 list-disc space-y-1 pl-5 text-xs text-slate-600">
                  {importResult.errors.slice(0, 10).map((message, idx) => (
                    <li key={idx}>{message}</li>
                  ))}
                </ul>
              ) : null}
            </div>
          ) : null}
        </div>
      </div>
    </div>
  );
}
