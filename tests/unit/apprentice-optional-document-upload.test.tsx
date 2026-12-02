import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import UploadDocuments from '@/apps/lms/app/apprentice/documents/UploadDocuments';

const refresh = vi.hoisted(() => vi.fn());
vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh }) }));

const programs = [
  'barber-apprenticeship',
  'cosmetology-apprenticeship',
  'esthetician-apprenticeship',
  'nail-technician-apprenticeship',
];
// Optional items deliberately precede required ones in the response. Display
// order must never make a learner choose an inapplicable upload by default.
const documentTypes = [
  {
    id: 'transfer-id',
    document_type: 'transfer_hours_documentation',
    name: 'Transfer Hours Documentation (if applicable)',
    description: 'Evidence for claimed transfer hours.',
    is_required: false,
  },
  {
    id: 'itin-id',
    document_type: 'itin_documentation',
    name: 'ITIN Documentation (if no SSN)',
    description: 'An ITIN letter if applicable.',
    is_required: false,
  },
  {
    id: 'government-id',
    document_type: 'government_id',
    name: 'Government-Issued Photo ID',
    is_required: true,
  },
  {
    id: 'ssn-id',
    document_type: 'social_security_card',
    name: 'Social Security Card or ITIN Letter',
    is_required: true,
  },
];

let fetchMock: ReturnType<typeof vi.fn>;

beforeEach(() => {
  window.history.replaceState({}, '', '/apprentice/documents');
  // The deep-link scroll animation is unrelated to document eligibility.
  vi.stubGlobal(
    'requestAnimationFrame',
    vi.fn(() => 1),
  );
  fetchMock = vi.fn(async (_url: string, options?: RequestInit) => ({
    ok: true,
    json: async () =>
      options?.method === 'POST'
        ? { success: true, document: { id: 'saved-document' } }
        : { documentTypes, uploadedDocuments: [] },
  }));
  vi.stubGlobal('fetch', fetchMock);
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.clearAllMocks();
  window.history.replaceState({}, '', '/');
});

describe.each(programs)('%s optional document uploads', (programSlug) => {
  it('shows required choices first without transfer or duplicate ITIN prompts', async () => {
    render(<UploadDocuments programSlug={programSlug} />);

    const selector = await screen.findByRole('combobox', { name: 'Document type' });
    expect(selector).toHaveValue('government-id');
    expect(screen.getAllByRole('option').map((option) => option.textContent)).toEqual([
      'Government-Issued Photo ID',
      'Social Security Card or ITIN Letter',
    ]);
    expect(screen.queryByRole('option', { name: /Transfer Hours Documentation/ })).toBeNull();
    expect(screen.queryByRole('option', { name: /^ITIN Documentation/ })).toBeNull();
    expect(screen.queryByRole('alert')).toBeNull();
    expect(fetchMock).toHaveBeenCalledWith(
      `/api/apprentice/documents?program=${encodeURIComponent(programSlug)}`,
      { cache: 'no-store' },
    );
  });

  it('allows an optional document to be selected and uploaded after an explicit choice', async () => {
    render(<UploadDocuments programSlug={programSlug} />);
    const selector = await screen.findByRole('combobox', { name: 'Document type' });

    fireEvent.click(screen.getByRole('button', { name: 'Show optional uploads' }));
    expect(
      screen.getByRole('option', { name: /Transfer Hours Documentation.*\(optional\)/ }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole('option', { name: /ITIN Documentation.*\(optional\)/ }),
    ).toBeInTheDocument();
    fireEvent.change(selector, { target: { value: 'transfer-id' } });
    expect(selector).toHaveValue('transfer-id');
    expect(screen.getByText('Evidence for claimed transfer hours.')).toBeInTheDocument();

    const file = new File(['transfer evidence'], 'prior-hours.pdf', { type: 'application/pdf' });
    fireEvent.drop(screen.getByText('Click to upload or drag and drop').parentElement!, {
      dataTransfer: { files: [file] },
    });
    await waitFor(() =>
      expect(fetchMock).toHaveBeenCalledWith(
        '/api/apprentice/documents',
        expect.objectContaining({ method: 'POST' }),
      ),
    );
    const upload = fetchMock.mock.calls.find(([, options]) => options?.method === 'POST');
    const body = upload?.[1]?.body as FormData;
    expect(body.get('documentTypeId')).toBe('transfer-id');
    expect(body.get('programSlug')).toBe(programSlug);
    expect(body.get('file')).toBe(file);
    await waitFor(() => expect(refresh).toHaveBeenCalledOnce(), { timeout: 2000 });
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it.each([
    ['transfer-id', 'transfer-id'],
    ['itin_documentation', 'itin-id'],
  ])('honors an explicit optional-document link for %s', async (requestedType, selectedId) => {
    window.history.replaceState(
      {},
      '',
      `/apprentice/documents?documentType=${encodeURIComponent(requestedType)}`,
    );
    render(<UploadDocuments programSlug={programSlug} />);

    const selector = await screen.findByRole('combobox', { name: 'Document type' });
    expect(selector).toHaveValue(selectedId);
    expect(
      screen.getByRole('option', { name: /Transfer Hours Documentation.*\(optional\)/ }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole('option', { name: /ITIN Documentation.*\(optional\)/ }),
    ).toBeInTheDocument();
    expect(screen.queryByRole('alert')).toBeNull();
  });
});
