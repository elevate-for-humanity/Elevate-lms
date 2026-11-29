import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
const mocks = vi.hoisted(() => ({ existing: null as any, receipt: null as any, savedPayload: null as any, refresh: vi.fn() }));
vi.mock('@/components/career/ResumeUploads', () => ({ ResumeUploads: () => null }));
vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh: mocks.refresh }) }));
vi.mock('@/lib/supabase/client', () => ({ createClient: () => ({
  auth: { getUser: async () => ({ data: { user: { id: 'learner' } } }) },
  from: () => {
    let write = false;
    const q: any = {
      select: () => q, eq: () => q, order: () => q, limit: () => q,
      update: (value: any) => { write = true; mocks.savedPayload = value; return q; },
      insert: (value: any) => { write = true; mocks.savedPayload = value; return q; },
      maybeSingle: async () => ({ data: write ? mocks.receipt : mocks.existing, error: null }),
    };
    return q;
  },
}) }));
import { ResumeBuilderPage } from '@/apps/lms/app/lms/(app)/resume-builder/ResumeBuilderPage';
afterEach(cleanup);
beforeEach(() => { vi.clearAllMocks(); mocks.existing = { id: 'resume' }; mocks.receipt = { id: 'resume', user_id: 'learner' }; mocks.savedPayload = null; });
const initial = { personal_info: { full_name: 'Saved Learner', email: 'learner@example.invalid', phone: '', location: '' }, summary: 'Keep my work' };

describe('resume save acknowledgment requires an authenticated row receipt', () => {
  it.each([true, false])('acknowledges a confirmed persisted row (existing=%s)', async (existing) => {
    if (!existing) mocks.existing = null;
    render(<ResumeBuilderPage initialData={initial} />);
    fireEvent.click(screen.getByRole('button', { name: 'Save Resume' }));
    expect(await screen.findByRole('status')).toHaveTextContent('Resume saved.');
    expect(mocks.savedPayload).toMatchObject({ user_id: 'learner', resume_data: expect.objectContaining({ summary: 'Keep my work', personal_info: initial.personal_info }) });
    expect(mocks.refresh).toHaveBeenCalledOnce();
  });
  it.each([null, { id: 'resume', user_id: 'another-user' }, { id: 'different-resume', user_id: 'learner' }])('does not claim a successful save for an absent or mismatched receipt (%j)', async (receipt) => {
    mocks.receipt = receipt;
    render(<ResumeBuilderPage initialData={initial} />);
    fireEvent.click(screen.getByRole('button', { name: 'Save Resume' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('save could not be confirmed');
    expect(screen.queryByRole('status')).toBeNull();
    expect(screen.getByPlaceholderText('Full Name')).toHaveValue('Saved Learner');
    expect(mocks.refresh).not.toHaveBeenCalled();
    mocks.receipt = { id: 'resume', user_id: 'learner' };
    fireEvent.click(screen.getByRole('button', { name: 'Save Resume' }));
    await waitFor(() => expect(screen.getByRole('status')).toHaveTextContent('Resume saved.'));
    expect(mocks.refresh).toHaveBeenCalledOnce();
  });
});
