'use client';

import React, { useState } from 'react';
import { useRouter } from 'next/navigation';
import { createClient } from '@/lib/supabase/client';

export function ExternalCertificateUpload({
  externalCourseId,
  programId,
  userId,
}: {
  externalCourseId: string;
  programId: string;
  userId: string;
}) {
  const router = useRouter();
  const [file, setFile] = useState<File | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (!file) { setError('Choose your certificate file first.'); return; }
    if (file.size > 15 * 1024 * 1024) { setError('Certificate files must be 15 MB or smaller.'); return; }
    setSaving(true);
    setError(null);
    setMessage(null);
    const supabase = createClient();
    const ext = (file.name.split('.').pop() || 'pdf').toLowerCase().replace(/[^a-z0-9]/g, '');
    const path = `external-course-certs/${userId}/${externalCourseId}/${Date.now()}.${ext}`;
    const { error: uploadError } = await supabase.storage
      .from('documents')
      .upload(path, file, { upsert: true, contentType: file.type || undefined });
    if (uploadError) {
      setSaving(false);
      setError('Your certificate could not be uploaded. Please try again.');
      return;
    }
    const { error: recordError } = await supabase.from('external_course_completions').upsert(
      {
        user_id: userId,
        external_course_id: externalCourseId,
        program_id: programId,
        certificate_url: path,
        completed_at: new Date().toISOString(),
      },
      { onConflict: 'user_id,external_course_id' },
    );
    setSaving(false);
    if (recordError) {
      setError('The file uploaded, but the completion record could not be saved. Please try again.');
      return;
    }
    setMessage('Certificate uploaded. Staff will review it and your dashboard will show the approval.');
    router.refresh();
  }

  return (
    <form onSubmit={submit} className="mt-6 rounded-2xl border border-slate-200 bg-white p-6">
      <label className="block font-semibold text-slate-900">
        Certificate file (PDF or image, up to 15 MB)
        <input
          required
          type="file"
          accept=".pdf,.png,.jpg,.jpeg,.webp,application/pdf,image/*"
          onChange={(e) => setFile(e.target.files?.[0] ?? null)}
          className="mt-3 block w-full rounded-lg border border-slate-300 px-3 py-2 font-normal"
        />
      </label>
      {error && <p role="alert" className="mt-3 text-sm text-red-700">{error}</p>}
      {message && <p role="status" className="mt-3 text-sm text-brand-green-700">{message}</p>}
      <button
        type="submit"
        disabled={saving}
        className="mt-5 rounded-lg bg-brand-blue-600 px-5 py-2.5 font-semibold text-white hover:bg-brand-blue-700 disabled:opacity-60"
      >
        {saving ? 'Uploading…' : 'Upload Certificate'}
      </button>
    </form>
  );
}
