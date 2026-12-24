import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ResumeBuilder } from '@/components/career/ResumeBuilder';
const mocks = vi.hoisted(() => ({ createClient: vi.fn(), getUser: vi.fn(), read: vi.fn() }));
vi.mock('@/lib/auth/require-role', () => ({ requireRole: async () => ({ user: { id: 'learner' } }) }));
vi.mock('@/lib/supabase/server', () => ({ createClient: mocks.createClient }));
vi.mock('@/lib/supabase/client', () => ({ createClient: mocks.createClient }));
// The server page now loads through careerReadContext (#3455): mock its
// session/preview seams and the admin client it requires.
vi.mock('@/lib/auth/resolve-session', () => ({ getVerifiedUser: async () => ({ status: 'ok', user: { id: 'learner' } }) }));
vi.mock('@/lib/admin/portal-preview', () => ({ resolvePortalPreviewSubject: async () => ({ previewing: false, userId: 'learner' }) }));
vi.mock('@/lib/supabase/admin', () => ({ requireAdminClient: async () => mocks.createClient() }));
afterEach(cleanup);
beforeEach(() => {
  vi.clearAllMocks();
  mocks.getUser.mockResolvedValue({ data: { user: { id: 'learner' } }, error: null });
  mocks.createClient.mockImplementation(() => ({
    auth: { getUser: mocks.getUser },
    from: () => {
      const q: any = { select: () => q, eq: () => q, order: () => q, limit: () => q, maybeSingle: mocks.read };
      return q;
    },
  }));
});
const savedData = {
  personal_info: { full_name: 'Saved Learner', email: 'saved@example.invalid', phone: '', location: '' },
  summary: 'Saved summary', work_experience: [], education: [], skills: [], certifications: [],
};

describe('resume editor hydration and initial draft lifecycle', () => {
  it('renders disabled server controls until React owns the controlled fields', () => {
    const html = renderToStaticMarkup(<ResumeBuilder initialData={{}} onSave={vi.fn()} />);
    expect(html).toMatch(/<fieldset[^>]*aria-label="Resume editor"[^>]*aria-busy="true"[^>]*disabled=""/);
    expect(html).toContain('Loading your saved resume');
  });
  it('keeps fields and Save disabled during a delayed saved-draft read, then preserves edits in the save', async () => {
    let finish: (value: any) => void = () => {};
    mocks.read.mockReturnValue(new Promise((resolve) => { finish = resolve; }));
    const save = vi.fn(async () => {});
    render(<ResumeBuilder onSave={save} />);
    await waitFor(() => expect(mocks.read).toHaveBeenCalledOnce());
    expect(screen.getByPlaceholderText('Full Name')).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Save Resume' })).toBeDisabled();
    await act(async () => finish({ data: { resume_data: savedData }, error: null }));
    expect(screen.getByPlaceholderText('Full Name')).toBeEnabled();
    expect(screen.getByPlaceholderText('Full Name')).toHaveValue('Saved Learner');
    fireEvent.change(screen.getByPlaceholderText('Full Name'), { target: { value: 'Edited Learner' } });
    fireEvent.change(screen.getByPlaceholderText('Email'), { target: { value: 'edited@example.invalid' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save Resume' }));
    await waitFor(() => expect(save).toHaveBeenCalledWith(expect.objectContaining({ personal_info: expect.objectContaining({ full_name: 'Edited Learner', email: 'edited@example.invalid' }), summary: 'Saved summary' })));
  });
  it('does not start a second client load after a completed empty server read', () => {
    render(<ResumeBuilder initialData={{}} onSave={vi.fn()} />);
    expect(screen.getByPlaceholderText('Full Name')).toBeEnabled();
    expect(mocks.createClient).not.toHaveBeenCalled();
  });
  it('marks the actual server page empty read as completed rather than triggering a second client load', async () => {
    mocks.read.mockResolvedValue({ data: null, error: null });
    const { default: Page } = await import('@/apps/lms/app/lms/(app)/resume-builder/page');
    const page = await Page();
    expect(page.props.initialData).toEqual({});
  });
  it('keeps existing data protected on read failure and provides a real retry', async () => {
    mocks.read.mockResolvedValueOnce({ data: null, error: new Error('Resume connection unavailable') })
      .mockResolvedValueOnce({ data: { resume_data: savedData }, error: null });
    render(<ResumeBuilder onSave={vi.fn()} />);
    expect(await screen.findByRole('alert')).toHaveTextContent('Resume connection unavailable');
    expect(screen.getByRole('button', { name: 'Save Resume' })).toBeDisabled();
    fireEvent.click(screen.getByRole('button', { name: 'Retry loading resume' }));
    await waitFor(() => expect(screen.getByPlaceholderText('Full Name')).toHaveValue('Saved Learner'));
    expect(screen.getByPlaceholderText('Full Name')).toBeEnabled();
    expect(screen.queryByRole('alert')).toBeNull();
    expect(mocks.read).toHaveBeenCalledTimes(2);
  });
});
