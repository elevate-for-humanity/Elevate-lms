import React from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor, cleanup } from '@testing-library/react';
const state = vi.hoisted(() => ({ query: '', replace: vi.fn() }));
vi.mock('next/navigation', () => ({ useSearchParams: () => new URLSearchParams(state.query), useRouter: () => ({ replace: state.replace }) }));
import TrialPage from '@/apps/marketing/app/store/trial/page';
import StarterTrialPage from '@/apps/marketing/app/store/licenses/starter-license/trial/page';
import { saveTrialSetupDraft, readTrialSetupDraft, TRIAL_SETUP_DRAFT_KEY } from '@/lib/store/trial-setup-draft';
const draft = { orgName: 'Example Training', adminName: 'Mailbox Owner', adminEmail: 'owner@example.com', websiteMode: 'new' as const, existingUrl: '', programs: 'HVAC', query: 'demo=demo-token&product=website-builder' };
beforeEach(() => { cleanup(); localStorage.clear(); state.query = ''; state.replace.mockReset(); vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: true, json: async () => ({ ok: true, requiresEmailVerification: true, onboardingComplete: false }) })); });

describe('trial email verification user flow', () => {
  it('shows check-inbox rather than a ready workspace before mailbox ownership is proven', async () => {
    render(<TrialPage />);
    fireEvent.change(screen.getByLabelText('Organization name'), { target: { value: draft.orgName } });
    fireEvent.change(screen.getByLabelText('Your name'), { target: { value: draft.adminName } });
    fireEvent.change(screen.getByLabelText('Work email'), { target: { value: draft.adminEmail } });
    fireEvent.click(screen.getByRole('button', { name: 'Start Free Trial' }));
    expect(await screen.findByRole('heading', { name: 'Check your email' })).toBeVisible();
    expect(screen.queryByRole('heading', { name: 'Your organization trial is ready' })).not.toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Continue after verifying email' })).toHaveAttribute('href', '/store/trial?resume=1');
    expect(readTrialSetupDraft(localStorage)).toMatchObject({ orgName: draft.orgName, adminEmail: draft.adminEmail });
  });
  it('restores setup and demo intent after the existing native Auth callback returns', async () => {
    saveTrialSetupDraft(localStorage, draft); state.query = 'resume=1'; render(<TrialPage />);
    await waitFor(() => expect(screen.getByLabelText('Organization name')).toHaveValue(draft.orgName));
    expect(screen.getByLabelText('Your name')).toHaveValue(draft.adminName);
    expect(screen.getByLabelText('Work email')).toHaveValue(draft.adminEmail);
    expect(state.replace).toHaveBeenCalledWith('/store/trial?demo=demo-token&product=website-builder&resume=1');
  });
  it('opens the actual private builder after verified setup without requiring a public preview', async () => {
    vi.mocked(fetch).mockResolvedValue({ ok: true, json: async () => ({ ok: true, requiresEmailVerification: false, onboardingComplete: true, dashboardUrl: '/apps/website-builder', publicPreviewUrl: null }) } as any);
    render(<TrialPage />);
    fireEvent.change(screen.getByLabelText('Organization name'), { target: { value: draft.orgName } });
    fireEvent.change(screen.getByLabelText('Your name'), { target: { value: draft.adminName } });
    fireEvent.change(screen.getByLabelText('Work email'), { target: { value: draft.adminEmail } });
    fireEvent.click(screen.getByRole('button', { name: 'Start Free Trial' }));
    expect(await screen.findByRole('heading', { name: 'Your organization trial is ready' })).toBeVisible();
    expect(screen.getByRole('link', { name: 'Open Website Builder' })).toHaveAttribute('href', '/apps/website-builder');
    expect(screen.queryByRole('link', { name: 'Open Public Preview' })).not.toBeInTheDocument();
    expect(localStorage.getItem(TRIAL_SETUP_DRAFT_KEY)).toBeNull();
  });
  it('keeps the starter-license customer on a check-inbox flow instead of redirecting before verification', async () => {
    render(<StarterTrialPage />);
    fireEvent.change(screen.getByPlaceholderText('Full name'), { target: { value: draft.adminName } });
    fireEvent.change(screen.getByPlaceholderText('john@company.com'), { target: { value: draft.adminEmail } });
    fireEvent.change(screen.getByPlaceholderText('Acme Training Inc.'), { target: { value: draft.orgName } });
    fireEvent.click(screen.getByRole('button', { name: /Start 14-day free trial/ }));
    expect(await screen.findByRole('status')).toHaveTextContent('Check your email');
    expect(screen.getByRole('link', { name: 'continue your trial setup' })).toHaveAttribute('href', '/store/trial?resume=1');
  });
});
