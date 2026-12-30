// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { PDFDocument } from 'pdf-lib';
import { nativeCardPdf } from '@/lib/testing/native-card-pdf';
describe('synthetic wallet card rendering', () => {
  it('renders two wallet-size pages using deployed fonts without issuing a credential', async () => {
    const bytes = await nativeCardPdf(
      {
        issuer: 'SYNTHETIC PROGRAM — NOT AN APPROVAL',
        candidate_name: 'SYNTHETIC CANDIDATE',
        exam_type: 'universal',
        approvalDate: '2000-01-01',
        certificate_issued_at: '2000-01-02T00:00:00Z',
        certificate_number: 'SPECIMEN-NOT-VALID',
      },
      { specimen: true },
    );
    const pdf = await PDFDocument.load(bytes);
    expect(pdf.getPageCount()).toBe(2);
    for (const page of pdf.getPages()) {
      expect(page.getWidth()).toBe(243);
      expect(page.getHeight()).toBe(153);
    }
  });
  it('rejects an unsupported certification type', async () => {
    await expect(
      nativeCardPdf(
        {
          issuer: 'Synthetic',
          candidate_name: 'Synthetic',
          exam_type: 'invented',
          approvalDate: '2000-01-01',
          certificate_issued_at: '2000-01-02',
          certificate_number: 'SPECIMEN',
        },
        { specimen: true },
      ),
    ).rejects.toThrow('Invalid certification type');
  });
});
