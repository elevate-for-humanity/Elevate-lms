// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';

const state = vi.hoisted(() => ({
  returnJson: {} as Record<string, unknown>,
  uploads: [] as string[],
  events: [] as Record<string, unknown>[],
  updates: [] as Record<string, unknown>[],
}));

vi.mock('@/lib/api/withRateLimit', () => ({ applyRateLimit: async () => null }));
vi.mock('@/lib/tax-software/server/return-access', () => ({
  requireOwnedTaxReturn: async (returnId: unknown) => {
    if (returnId !== 'return-1') {
      const { NextResponse } = await import('next/server');
      return { error: NextResponse.json({ error: 'Return not found' }, { status: 404 }) };
    }
    const query = (table: string) => {
      const q: Record<string, unknown> = {};
      q.select = () => q;
      q.eq = () => q;
      q.order = () => q;
      q.limit = async () => ({ data: [], error: null });
      q.maybeSingle = async () =>
        table === 'tax_returns'
          ? { data: { id: 'return-1' }, error: null }
          : { data: null, error: null };
      q.single = async () => ({
        data: {
          id: 'doc-1',
          category: 'w2',
          file_name: 'w2.pdf',
          mime_type: 'application/pdf',
          file_size_bytes: 20,
          created_at: '2026-12-12T00:00:00.000Z',
        },
        error: null,
      });
      q.insert = (value: Record<string, unknown>) => {
        if (table === 'tax_return_events') state.events.push(value);
        return q;
      };
      q.update = (value: Record<string, unknown>) => {
        state.updates.push(value);
        return q;
      };
      q.delete = () => q;
      q.then = (resolve: (v: unknown) => unknown) =>
        Promise.resolve({ data: [], error: null }).then(resolve);
      return q;
    };
    return {
      user: { id: 'user-1' },
      taxReturn: {
        id: 'return-1',
        tax_year: 2026,
        filing_status: 'single',
        status: 'in_progress',
        return_json: state.returnJson,
        updated_at: 'version-1',
      },
      supabase: {
        from: (table: string) => query(table),
        storage: {
          from: () => ({
            upload: async (path: string) => {
              state.uploads.push(path);
              return { error: null };
            },
            remove: async () => ({ error: null }),
            createSignedUrl: async () => ({
              data: { signedUrl: 'https://example.invalid/signed' },
              error: null,
            }),
          }),
        },
      },
    };
  },
  recordTaxReturnEvent: async (
    _supabase: unknown,
    event: Record<string, unknown>,
  ) => {
    state.events.push(event);
  },
}));

import { POST as uploadDocument } from '@/apps/marketing/app/api/tax/returns/documents/route';
import { POST as reportTracker } from '@/apps/marketing/app/api/tax/returns/tracker/route';
import { GET as downloadPacket } from '@/apps/marketing/app/api/tax/returns/packet/route';

beforeEach(() => {
  state.returnJson = {};
  state.uploads = [];
  state.events = [];
  state.updates = [];
});

describe('secure document upload route', () => {
  it('stores a dummy PDF privately under the owner path and audits it', async () => {
    const form = new FormData();
    form.set('returnId', 'return-1');
    form.set('category', 'w2');
    form.set(
      'file',
      new File(['%PDF-1.4 fictional'], 'w2.pdf', { type: 'application/pdf' }),
    );
    const response = await uploadDocument(
      new NextRequest('https://www.elevateforhumanity.org/api/tax/returns/documents', {
        method: 'POST',
        body: form,
      }),
    );
    expect(response.status).toBe(201);
    expect(state.uploads[0]).toMatch(/^user-1\/return-1\/.+-w2\.pdf$/);
    expect(state.events).toContainEqual(
      expect.objectContaining({ eventType: 'document_uploaded' }),
    );
  });

  it('rejects a non-document file even with a PDF name', async () => {
    const form = new FormData();
    form.set('returnId', 'return-1');
    form.set('category', 'w2');
    form.set('file', new File(['MZ executable'], 'w2.pdf', { type: 'application/pdf' }));
    const response = await uploadDocument(
      new NextRequest('https://www.elevateforhumanity.org/api/tax/returns/documents', {
        method: 'POST',
        body: form,
      }),
    );
    expect(response.status).toBe(400);
    expect(state.uploads).toEqual([]);
  });
});

describe('tracker route', () => {
  const request = (trackerState: string) =>
    new NextRequest('https://www.elevateforhumanity.org/api/tax/returns/tracker', {
      method: 'POST',
      body: JSON.stringify({ returnId: 'return-1', state: trackerState }),
    });

  it('blocks reporting a refund before any filing step', async () => {
    const response = await reportTracker(request('refund_received'));
    expect(response.status).toBe(422);
  });

  it('blocks taxpayer-setting system states', async () => {
    state.returnJson = { tracker: { state: 'calculated', history: [] } };
    const response = await reportTracker(request('signed'));
    expect(response.status).toBe(422);
  });

  it('records a mailed report from packet_ready', async () => {
    state.returnJson = { tracker: { state: 'packet_ready', history: [] } };
    const response = await reportTracker(request('mailed_to_irs'));
    expect(response.status).toBe(200);
    expect(state.updates[0].return_json).toMatchObject({
      tracker: { state: 'mailed_to_irs' },
    });
  });
});

describe('completion packet route', () => {
  const request = (kind: string) =>
    new NextRequest(
      `https://www.elevateforhumanity.org/api/tax/returns/packet?returnId=return-1&kind=${kind}`,
    );
  const calculation = {
    taxYear: 2026,
    filingStatus: 'single',
    totalIncome: 50510,
    adjustedGrossIncome: 50510,
    taxableIncome: 34410,
    totalTax: 3883,
    totalPayments: 10268,
    refundAmount: 6385,
    amountOwed: 0,
    lines: { '1a': 50510, '35a': 6385, '37': 0 },
  };

  it('requires a calculation before any packet', async () => {
    const response = await downloadPacket(request('mail'));
    expect(response.status).toBe(422);
  });

  it('requires signature authorization before the Form 8879 handoff', async () => {
    state.returnJson = { calculation };
    const response = await downloadPacket(request('form8879'));
    expect(response.status).toBe(422);
  });

  it('serves the mail packet as not-submitted with the full review', async () => {
    state.returnJson = { calculation, privateProfileComplete: true };
    const response = await downloadPacket(request('mail'));
    expect(response.status).toBe(200);
    expect(response.headers.get('x-tax-transmission-status')).toBe('not-submitted');
    const text = await response.text();
    expect(text).toContain('PRINT, SIGN AND MAIL PACKET');
    expect(text).toContain('$6,385.00');
  });
});
