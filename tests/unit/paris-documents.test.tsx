import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ParisDocuments } from '@/components/paris/ParisDocuments';

const props = { conversationId: 'conversation-a', surface: 'portal' as const, subjectId: 'verified-subject', page: '/host-shop' };
const doc = { id: 'doc-a', title: 'Interview plan', content: 'First version', version: 1, updatedAt: '2026-12-07T09:00:00Z' };
const entry = (name: string) => screen.getByRole('button', { name, exact: true });
const change = (name: string, value: string) => fireEvent.change(screen.getByLabelText(name), { target: { value } });
function mockRequests() {
  const fetcher = vi.fn<typeof fetch>();
  vi.stubGlobal('fetch', fetcher);
  return fetcher;
}
function json(data: unknown, status = 200) {
  return Response.json(data, { status });
}

afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

describe('signed-in PARIS document editor', () => {
  it('loads on demand, reviews a chat reply, saves edits and restores history as a new version', async () => {
    const fetcher = mockRequests();
    fetcher.mockResolvedValueOnce(json({ documents: [], nextOffset: null }));
    render(<ParisDocuments {...props} reply="Ask about work experience." />);
    expect(fetcher).not.toHaveBeenCalled();
    fireEvent.click(entry('Documents'));
    await screen.findByText('No saved documents in this conversation.');
    const listURL = new URL(String(fetcher.mock.calls[0][0]), 'https://lms.example');
    expect(listURL.pathname).toBe('/api/ai-chat/documents');
    expect(Object.fromEntries(listURL.searchParams)).toMatchObject(props);
    expect(fetcher.mock.calls[0][1]).toMatchObject({ credentials: 'same-origin', cache: 'no-store' });

    fireEvent.click(entry('New document'));
    change('Document title', doc.title);
    change('Document text', doc.content);
    fireEvent.click(entry('Review latest PARIS reply'));
    expect(screen.getByLabelText('Document text')).toHaveValue(doc.content);
    fireEvent.click(entry('Dismiss'));
    expect(screen.queryByText('Proposed addition')).toBeNull();
    fetcher.mockImplementationOnce(async (_url, opts) => {
      const body = JSON.parse(String(opts?.body));
      expect(body).toMatchObject({ ...props, title: doc.title, expectedVersion: 0, content: doc.content });
      expect(body.documentId).toMatch(/^[\da-f-]{36}$/);
      return json({ document: { ...doc, id: body.documentId } });
    });
    fireEvent.click(entry('Save document'));
    await screen.findByText('Saved version 1.');
    const created = JSON.parse(String(fetcher.mock.calls[1][1]?.body));
    fireEvent.click(entry('Review latest PARIS reply'));
    fireEvent.click(entry('Add reply to draft'));
    const text2 = doc.content + '\n\nAsk about work experience.';
    expect(screen.getByLabelText('Document text')).toHaveValue(text2);
    fetcher.mockResolvedValueOnce(json({ document: { ...doc, id: created.documentId, version: 2, content: text2 } }));
    fireEvent.click(entry('Save document'));
    await screen.findByText('Saved version 2.');
    expect(JSON.parse(String(fetcher.mock.calls[2][1]?.body))).toMatchObject({ expectedVersion: 1, documentId: created.documentId, content: text2 });

    fetcher.mockResolvedValueOnce(json({ document: { ...doc, id: created.documentId }, versions: [], nextHistoryOffset: null }));
    change('Version history', '1');
    await screen.findByRole('heading', { name: 'Version 1 · Interview plan' });
    expect(screen.getByLabelText('Document text')).toHaveValue(text2);
    fetcher.mockResolvedValueOnce(json({ document: { ...doc, id: created.documentId, version: 3 } }));
    fireEvent.click(entry('Restore as new version'));
    await screen.findByText('Restored version 1 as version 3.');
    expect(JSON.parse(String(fetcher.mock.calls[4][1]?.body))).toMatchObject({ expectedVersion: 2, content: doc.content, documentId: created.documentId });
  });

  it('preserves conflicting content and allows copying the draft into a fresh document', async () => {
    const fetcher = mockRequests();
    fetcher.mockResolvedValueOnce(json({ documents: [doc], nextOffset: null }));
    render(<ParisDocuments {...props} />);
    fireEvent.click(entry('Documents'));
    await screen.findByRole('option', { name: doc.title });
    fetcher.mockResolvedValueOnce(json({ document: doc, versions: [doc], nextHistoryOffset: null }));
    change('Saved documents', doc.id);
    await screen.findByDisplayValue(doc.content);
    change('Document text', 'My local changes');
    fetcher.mockResolvedValueOnce(json({}, 409));
    fireEvent.click(entry('Save document'));
    await screen.findByText(/A newer version exists/);
    expect(screen.getByLabelText('Document text')).toHaveValue('My local changes');
    expect(entry('Save document')).toBeDisabled();
    fireEvent.click(entry('Keep as new draft'));
    fetcher.mockImplementationOnce(async (_url, options) => {
      const body = JSON.parse(String(options?.body));
      expect(body.documentId).not.toBe(doc.id);
      expect(body.expectedVersion).toBe(0);
      expect(body.content).toBe('My local changes');
      return json({ document: { ...doc, id: body.documentId, content: body.content } });
    });
    fireEvent.click(entry('Save document'));
    await screen.findByText('Saved version 1.');
  });

  it('keeps the same operation on a lost response and does not reveal raw server errors', async () => {
    const fetcher = mockRequests();
    fetcher.mockResolvedValueOnce(json({ documents: [], nextOffset: null }));
    render(<ParisDocuments {...props} />);
    fireEvent.click(entry('Documents'));
    await screen.findByText('No saved documents in this conversation.');
    fireEvent.click(entry('New document'));
    change('Document title', 'Safe');
    change('Document text', 'Keep this text.');
    fetcher.mockRejectedValueOnce(Error('sensitive internal message'));
    fireEvent.click(entry('Save document'));
    await screen.findByText(/could not confirm/);
    expect(screen.queryByText(/sensitive internal/)).toBeNull();
    fetcher.mockResolvedValueOnce(json({}, 401));
    fireEvent.click(entry('Save document'));
    await screen.findByText(/session no longer has access/);
    expect(fetcher.mock.calls[1][1]?.body).toBe(fetcher.mock.calls[2][1]?.body);
    expect(screen.getByLabelText('Document text')).toHaveValue('Keep this text.');
  });

  it('paginates saved documents and history without replacing an in-progress draft', async () => {
    const fetcher = mockRequests();
    fetcher.mockResolvedValueOnce(json({ documents: [doc], nextOffset: 20 }));
    render(<ParisDocuments {...props} />);
    fireEvent.click(entry('Documents'));
    await screen.findByRole('button', { name: 'More documents' });
    fetcher.mockResolvedValueOnce(json({ documents: [{ ...doc, id: 'b', title: 'Second' }], nextOffset: null }));
    fireEvent.click(entry('More documents'));
    await screen.findByRole('option', { name: 'Second' });
    expect(String(fetcher.mock.calls[1][0])).toContain('offset=20');
    const latest = { ...doc, version: 51 };
    fetcher.mockResolvedValueOnce(json({ document: latest, versions: [latest], nextHistoryOffset: 50 }));
    change('Saved documents', doc.id);
    await screen.findByRole('button', { name: 'More versions' });
    change('Document text', 'Draft in progress');
    fetcher.mockResolvedValueOnce(json({ document: latest, versions: [doc], nextHistoryOffset: null }));
    fireEvent.click(entry('More versions'));
    await screen.findByRole('option', { name: 'Version 1' });
    expect(String(fetcher.mock.calls[3][0])).toContain('historyOffset=50');
    expect(screen.getByLabelText('Document text')).toHaveValue('Draft in progress');
    expect(screen.getByLabelText('Version history')).toBeDisabled();
  });

  it('aborts scoped requests on unmount', async () => {
    const fetcher = mockRequests();
    fetcher.mockReturnValueOnce(new Promise(() => {}));
    const { unmount } = render(<ParisDocuments {...props} />);
    fireEvent.click(entry('Documents'));
    const signal = fetcher.mock.calls[0][1]?.signal;
    unmount();
    await waitFor(() => expect(signal?.aborted).toBe(true));
  });
});
