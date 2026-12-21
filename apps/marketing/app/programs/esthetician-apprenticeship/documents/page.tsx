'use client';
export const dynamic = 'force-dynamic';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { Upload, FileText, CheckCircle, AlertCircle, X } from 'lucide-react';
import DocumentAIPrefillPanel from '@/components/documents/DocumentAIPrefillPanel';

interface UploadedFile {
  name: string;
  type: string;
  status: 'uploading' | 'complete' | 'error';
}

export default function EstheticianDocumentsPage() {
  const router = useRouter();
  const [governmentId, setGovernmentId] = useState<UploadedFile | null>(null);
  const [submitError, setSubmitError] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [documentId, setDocumentId] = useState<string | null>(null);
  const [prefill, setPrefill] = useState<{ documentId: string; documentType: string } | null>(null);

  const handleFileUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    setGovernmentId({ name: file.name, type: 'government-id', status: 'uploading' });

    try {
      const formData = new FormData();
      formData.append('file', file);
      formData.append('documentType', 'government-id');
      formData.append('program', 'esthetician-apprenticeship');
      const response = await fetch('/api/enrollment/upload-document', {
        method: 'POST',
        body: formData,
      });

      if (response.ok) {

        const result = await response.json().catch(() => ({}));
        if (!result.document?.id) throw new Error('Upload unconfirmed');
        setGovernmentId({ name: file.name, type: 'government-id', status: 'complete' });
        if (result.document?.id) {
            setDocumentId(result.document.id);
          setPrefill({ documentId: result.document.id, documentType: 'government_id' });
        }
      } else {
        setGovernmentId({ name: file.name, type: 'government-id', status: 'error' });
      }
    } catch {
      setGovernmentId({ name: file.name, type: 'government-id', status: 'error' });
    }
  };

  const handleSubmit = async () => {
    if (!governmentId || governmentId.status !== 'complete') return;
    setSubmitting(true);
    try {
      setSubmitError('');
      const response = await fetch('/api/enrollment/submit-documents', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ documentId, program: 'esthetician-apprenticeship' }),
      });
      if (!response.ok || !(await response.json()).enrollmentId) throw new Error('Submission unconfirmed');
      router.push('https://app.elevateforhumanity.org/apprentice');
    } catch {
      setSubmitting(false);
      setSubmitError('Unable to confirm submission. Please try again.');
    }
  };

  const canSubmit = governmentId?.status === 'complete';

  return (
    <div className="min-h-screen bg-slate-100">
      <div className="bg-slate-900 text-white py-8">
        <div className="max-w-2xl mx-auto px-6">
          <h1 className="text-3xl font-black mb-2">Required Documents</h1>
          <p className="text-slate-300">
            Upload your documents to complete enrollment and access your program.
          </p>
        </div>
      </div>

      <div className="max-w-2xl mx-auto px-6 py-8">
        <div className="bg-white rounded-2xl shadow-lg overflow-hidden mb-6">
          <div className="bg-red-600 px-6 py-3">
            <h2 className="text-lg font-bold text-white">Required</h2>
          </div>
          <div className="p-6">
            <div className="mb-4">
              <div className="flex items-start justify-between mb-2">
                <div>
                  <h3 className="font-bold text-slate-900">Government-Issued ID</h3>
                  <p className="text-sm text-slate-500">Driver's license, state ID, or passport</p>
                </div>
                {governmentId?.status === 'complete' && (
                  <CheckCircle className="w-6 h-6 text-brand-green-500" />
                )}
              </div>

              {governmentId ? (
                <div className="flex items-center gap-3 p-3 bg-slate-50 rounded-lg">
                  <FileText className="w-5 h-5 text-slate-400" />
                  <span className="flex-1 text-sm text-slate-700 truncate">
                    {governmentId.name}
                  </span>
                  {governmentId.status === 'uploading' && (
                    <span className="text-sm text-blue-600">Uploading...</span>
                  )}
                  {governmentId.status === 'complete' && (
                    <button
                      onClick={() => setGovernmentId(null)}
                      className="text-slate-400 hover:text-red-500"
                    >
                      <X className="w-4 h-4" />
                    </button>
                  )}
                </div>
              ) : (
                <label className="flex items-center justify-center gap-2 p-4 border-2 border-dashed border-slate-300 rounded-lg cursor-pointer hover:border-blue-500 hover:bg-blue-50 transition">
                  <Upload className="w-5 h-5 text-slate-400" />
                  <span className="text-slate-600">Click to upload</span>
                  <input
                    type="file"
                    accept="image/*,.pdf"
                    onChange={handleFileUpload}
                    className="hidden"
                  />
                </label>
              )}
            </div>
          </div>
        </div>

        {submitError && <p role="alert">{submitError}</p>}
        {prefill && (
          <DocumentAIPrefillPanel
            documentId={prefill.documentId}
            documentType={prefill.documentType}
            onConfirmed={() => setPrefill(null)}
            onDismiss={() => setPrefill(null)}
          />
        )}

        <button
          onClick={handleSubmit}
          disabled={!canSubmit || submitting}
          className="w-full py-4 bg-blue-600 text-white font-bold text-lg rounded-xl disabled:opacity-50 disabled:cursor-not-allowed hover:bg-blue-700 transition"
        >
          {submitting ? 'Submitting...' : 'Submit Documents'}
        </button>

        {!canSubmit && (
          <p className="text-center text-red-600 text-sm mt-4 flex items-center justify-center gap-2">
            <AlertCircle className="w-4 h-4" />
            Please upload your government-issued ID to continue.
          </p>
        )}

        <p className="text-center text-slate-500 text-sm mt-4">
          Your documents are encrypted and stored securely.
        </p>
      </div>
    </div>
  );
}
