import { getWorkforceDocuments } from '@/lib/workforce/funding';
import { documentTypeLabel } from '@/lib/program-holder/status-labels';

export const dynamic = 'force-dynamic';
export const metadata = {
  title: 'Documents | Workforce Portal',
  robots: { index: false, follow: false },
};

export default async function WorkforceDocumentsPage() {
  const { documents, profileById, partner } = await getWorkforceDocuments();
  return (
    <div className="mx-auto max-w-6xl space-y-6 px-4 py-8">
      <div>
        <h1 className="text-3xl font-black text-slate-950">Documents</h1>
        <p className="mt-2 max-w-3xl text-slate-700">
          Documents on file for the participants in your scope — enrollment paperwork, funding
          authorizations (including FAA forms, which are stored under the document type they were
          uploaded with), and voucher records.
          {partner ? (
            <>
              {' '}
              You are viewing as <strong>{partner.name}</strong>.
            </>
          ) : null}
        </p>
      </div>

      <section className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm">
        {documents.length ? (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead>
                <tr className="border-b border-slate-100 bg-slate-50 text-xs uppercase tracking-wide text-slate-500">
                  <th className="px-6 py-3">Participant</th>
                  <th className="px-6 py-3">Document</th>
                  <th className="px-6 py-3">Type</th>
                  <th className="px-6 py-3">Status</th>
                  <th className="px-6 py-3">Filed</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {documents.map((document: any) => (
                  <tr key={document.id}>
                    <td className="px-6 py-3 font-semibold text-slate-900">
                      {profileById.get(document.user_id) || 'Participant'}
                    </td>
                    <td className="px-6 py-3 text-slate-700">{document.file_name || 'Document'}</td>
                    <td className="px-6 py-3 text-slate-700">
                      {documentTypeLabel(document.document_type)}
                    </td>
                    <td className="px-6 py-3 capitalize text-slate-700">
                      {String(document.status || '').replace(/_/g, ' ') || '—'}
                    </td>
                    <td className="px-6 py-3 text-slate-700">
                      {document.created_at
                        ? new Date(document.created_at).toLocaleDateString('en-US')
                        : '—'}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <p className="px-6 py-5 text-sm font-semibold text-slate-700">
            No documents are on file for the participants in your scope yet. Documents appear here
            as participants upload them and staff file funding paperwork.
          </p>
        )}
      </section>
    </div>
  );
}
