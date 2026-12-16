import { Metadata } from 'next';
import { requireRole } from '@/lib/auth/require-role';
import { requireAdminClient } from '@/lib/supabase/admin';
import Link from 'next/link';
import AdvancedVideoUploader from '@/components/admin/AdvancedVideoUploader';

export const dynamic = 'force-dynamic';

export const metadata: Metadata = {
  alternates: { canonical: 'https://admin.elevateforhumanity.org/files' },
  title: 'File Manager | Elevate For Humanity',
  description: 'Manage uploaded files and media.',
};

export default async function FilesPage() {
  await requireRole(['admin']);
  const supabase = await requireAdminClient();
  const { data: documents, error: documentsError } = await supabase
    .from('documents')
    .select('id, file_name, file_url, mime_type, file_size_bytes, document_type, created_at')
    .order('created_at', { ascending: false })
    .limit(500);
  const files = documents ?? [];
  const imageCount = files.filter((f) => (f.mime_type ?? '').startsWith('image/')).length;
  const documentCount = files.length - imageCount;
  const totalBytes = files.reduce((sum, f) => sum + Number(f.file_size_bytes ?? 0), 0);
  const storageLabel = totalBytes >= 1024 * 1024
    ? `${(totalBytes / (1024 * 1024)).toFixed(1)} MB`
    : `${Math.ceil(totalBytes / 1024)} KB`;

  return (
    <div className="min-h-screen bg-white">
      {/* Hero Image */}
      <div className="max-w-7xl mx-auto px-4 py-8">
        <div className="mb-8">
          <nav className="text-sm mb-4">
            <ol className="flex items-center space-x-2 text-slate-700">
              <li>
                <Link href="/" className="hover:text-primary">
                  Admin
                </Link>
              </li>
              <li>/</li>
              <li className="text-slate-900 font-medium">Files</li>
            </ol>
          </nav>
          <div className="flex justify-between items-center">
            <div>
              <h1 className="text-3xl font-bold text-slate-900">File Manager</h1>
              <p className="text-slate-700 mt-2">Manage uploaded files and media</p>
            </div>
            <Link href="/document-center" className="bg-brand-blue-600 text-white px-4 py-2 rounded-lg hover:bg-brand-blue-700">
              Open Document Center
            </Link>
          </div>
        </div>
        <div className="grid grid-cols-1 md:grid-cols-4 gap-6 mb-8">
          <div className="bg-white rounded-lg shadow-sm border p-6">
            <h3 className="text-sm font-medium text-slate-700">Total Files</h3>
            <p className="text-3xl font-bold text-slate-900 mt-2">{documentsError ? 'Unavailable' : files.length}</p>
          </div>
          <div className="bg-white rounded-lg shadow-sm border p-6">
            <h3 className="text-sm font-medium text-slate-700">Images</h3>
            <p className="text-3xl font-bold text-brand-blue-600 mt-2">{documentsError ? 'Unavailable' : imageCount}</p>
          </div>
          <div className="bg-white rounded-lg shadow-sm border p-6">
            <h3 className="text-sm font-medium text-slate-700">Documents</h3>
            <p className="text-3xl font-bold text-brand-green-600 mt-2">{documentsError ? 'Unavailable' : documentCount}</p>
          </div>
          <div className="bg-white rounded-lg shadow-sm border p-6">
            <h3 className="text-sm font-medium text-slate-700">Storage Used</h3>
            <p className="text-3xl font-bold text-brand-blue-600 mt-2">{documentsError ? 'Unavailable' : storageLabel}</p>
          </div>
        </div>
        <div className="bg-white rounded-lg shadow-sm border p-6">
          <h2 className="text-lg font-semibold mb-4">Recent Files</h2>
          {documentsError ? (
            <p className="text-slate-700 text-center py-4">File records could not be loaded.</p>
          ) : files.length === 0 ? (
            <p className="text-slate-700 text-center py-4">No files uploaded yet</p>
          ) : (
            <ul className="divide-y">
              {files.slice(0, 20).map((file) => (
                <li key={file.id} className="flex items-center justify-between py-3 text-sm">
                  <span className="font-medium">{file.file_name || file.document_type || 'File'}</span>
                  <span className="text-slate-500">{file.created_at ? new Date(file.created_at).toLocaleDateString() : ''}</span>
                  {file.file_url ? <a href={file.file_url} target="_blank" rel="noopener noreferrer" className="text-brand-blue-600 hover:underline">Open</a> : <span className="text-slate-400">No link stored</span>}
                </li>
              ))}
            </ul>
          )}
        </div>

        {/* Advanced Video Uploader */}
        <div className="mt-8">
          <h2 className="text-xl font-semibold mb-4">Video Upload</h2>
          <AdvancedVideoUploader />
        </div>
      </div>
    </div>
  );
}
