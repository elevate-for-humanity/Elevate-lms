import { Metadata } from 'next';
import { requireRole } from '@/lib/auth/require-role';
import { createClient } from '@/lib/supabase/server';
import Link from 'next/link';
import { FileText, Upload, Clock, XCircle } from 'lucide-react';

export const dynamic = 'force-dynamic';

export const metadata: Metadata = {
  title: 'My Documents | Employer Portal',
  description: 'View and manage your documents',
  alternates: {
    canonical: 'https://www.elevateforhumanity.org/employer/documents',
  },
};

function employerDocumentType(type: string | null | undefined) {
  if (type === 'ein_letter') return 'ein_verification';
  if (type === 'workers_comp_insurance') return 'coi_workers_comp';
  return type;
}

export default async function EmployerDocumentsPage() {
  const { user } = await requireRole(['employer', 'admin']);
  const supabase = await createClient();

  const { data: documents, error: documentError } = await supabase
    .from('documents')
    .select('*')
    .eq('user_id', user.id)
    .order('created_at', { ascending: false });

  const { data: configuredRequirements, error: requirementError } = await supabase
    .from('document_requirements')
    .select('*')
    .eq('role', 'employer')
    .is('program_id', null)
    .eq('is_required', true)
    .order('document_type');

  if (documentError) throw new Error('Your documents could not be loaded. Please retry.');

  const requirementsByType = new Map<string, NonNullable<typeof configuredRequirements>[number]>();
  for (const requirement of configuredRequirements || []) {
    const type = employerDocumentType(requirement.document_type);
    if (!type || requirement.required === false) continue;
    if (!requirementsByType.has(type) || requirement.document_type === type) {
      requirementsByType.set(type, requirement);
    }
  }
  const requirements = [...requirementsByType.values()];

  const getStatusIcon = (status: string) => {
    switch (status) {
      case 'approved':
        return <span className="text-slate-500 flex-shrink-0">•</span>;
      case 'pending':
        return <Clock className="w-5 h-5 text-yellow-600" />;
      case 'rejected':
        return <XCircle className="w-5 h-5 text-brand-red-600" />;
      default:
        return <FileText className="w-5 h-5 text-slate-400" />;
    }
  };

  const getStatusBadge = (status: string) => {
    const styles = {
      approved: 'bg-brand-green-100 text-brand-green-800 border-brand-green-300',
      pending: 'bg-yellow-100 text-yellow-800 border-yellow-300',
      rejected: 'bg-brand-red-100 text-brand-red-800 border-brand-red-300',
    };
    return styles[status as keyof typeof styles] || 'bg-white text-black border-slate-300';
  };

  return (
    <div className="min-h-screen bg-white">
      <section className="border-b py-8">
        <div className="max-w-7xl mx-auto px-6">
          <h1 className="text-4xl font-bold text-black mb-2">My Documents</h1>
          <p className="text-lg text-black">Upload and manage your required documents</p>
        </div>
      </section>

      <div className="max-w-7xl mx-auto px-6 py-12">
        <Link href="/employer/setup" className="mb-6 inline-block text-blue-700 underline">Back to employer setup</Link>
        <div className="bg-white rounded-lg shadow-sm border p-6 mb-8">
          <div className="mb-4 flex flex-col items-start gap-4 sm:flex-row sm:items-center sm:justify-between">
            <h2 className="text-2xl font-bold text-black">Upload New Document</h2>
            <Link
              href="/employer/documents/upload"
              className="px-6 py-3 bg-brand-blue-600 text-white font-semibold rounded-lg hover:bg-brand-blue-700 transition flex items-center gap-2"
            >
              <Upload className="w-5 h-5" />
              Upload Document
            </Link>
          </div>
          <p className="text-black">
            Upload required documents to complete your profile and maintain compliance.
          </p>
        </div>

        {requirementError && (
          <p role="status" className="mb-6 text-slate-700">Required employer records could not be loaded.</p>
        )}
        {requirements.length > 0 && (
          <div className="bg-white rounded-lg shadow-sm border p-6 mb-8">
            <h2 className="text-2xl font-bold text-black mb-4">Required Documents</h2>
            <div className="space-y-3">
              {requirements.map((req) => {
                const documentsForRequirement = documents?.filter((doc) =>
                  employerDocumentType(doc.metadata?.original_type || doc.document_type) ===
                  employerDocumentType(req.document_type),
                );
                const uploaded = documentsForRequirement?.find((doc) =>
                  ['approved', 'verified', 'accepted'].includes(doc.status),
                ) || documentsForRequirement?.[0];
                return (
                  <div
                    key={req.id}
                    className="flex items-center justify-between p-4 bg-white rounded-lg"
                  >
                    <div className="flex min-w-0 flex-wrap items-center gap-3">
                      {uploaded ? (
                        getStatusIcon(uploaded.status)
                      ) : (
                        <FileText className="w-5 h-5 text-slate-400" />
                      )}
                      <div>
                        <h3 className="font-semibold text-black">
                          {req.name || req.description || req.document_type.replace(/_/g, " ")}
                        </h3>
                        <p className="text-sm text-black">{req.instructions}</p>
                      </div>
                    </div>
                    {uploaded && (
                      <span
                        className={`px-3 py-2 rounded-full text-xs font-semibold border ${getStatusBadge(uploaded.status)}`}
                      >
                        {uploaded.status.charAt(0).toUpperCase() + uploaded.status.slice(1)}
                      </span>
                    )}
                  </div>
                );
              })}
            </div>
          </div>
        )}

        <div className="bg-white rounded-lg shadow-sm border p-6">
          <h2 className="text-2xl font-bold text-black mb-4">Uploaded Documents</h2>
          {documents && documents.length > 0 ? (
            <div className="space-y-3">
              {documents.map((doc) => (
                <div
                  key={doc.id}
                  className="flex flex-col items-start gap-4 rounded-lg border p-4 transition hover:bg-white sm:flex-row sm:items-center sm:justify-between"
                >
                  <div className="flex min-w-0 flex-wrap items-center gap-3">
                    {getStatusIcon(doc.status)}
                    <div>
                      <h3 className="break-all font-semibold text-black">{doc.file_name}</h3>
                      <p className="text-sm text-black">
                        {String(doc.metadata?.original_type || doc.document_type || 'other')
                          .replace(/_/g, ' ')
                          .replace(/\b\w/g, (l) => l.toUpperCase())}{' '}
                        • Uploaded {new Date(doc.created_at).toLocaleDateString()}
                      </p>
                      {doc.status === 'rejected' && doc.rejection_reason && (
                        <p className="text-sm text-brand-red-600 mt-1">
                          <strong>Reason:</strong> {doc.rejection_reason}
                        </p>
                      )}
                    </div>
                  </div>
                  <div className="flex min-w-0 flex-wrap items-center gap-3">
                    <span
                      className={`px-3 py-2 rounded-full text-xs font-semibold border ${getStatusBadge(doc.status)}`}
                    >
                      {String(doc.status || 'pending').replace(/_/g, ' ')}
                    </span>
                    <a
                      href={`/employer/documents/${doc.id}/view`}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="text-brand-blue-600 hover:underline text-sm font-semibold"
                    >
                      View
                    </a>
                  </div>
                </div>
              ))}
            </div>
          ) : (
            <div className="text-center py-12">
              <FileText className="w-16 h-16 text-slate-300 mx-auto mb-4" />
              <p className="text-black mb-4">No documents uploaded yet</p>
              <Link
                href="/employer/documents/upload"
                className="inline-block px-6 py-3 bg-brand-blue-600 text-white font-semibold rounded-lg hover:bg-brand-blue-700 transition"
              >
                Upload Your First Document
              </Link>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
