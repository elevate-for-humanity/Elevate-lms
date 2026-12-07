import { fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import GrokSettingsClient from '@/apps/admin/app/settings/grok/GrokSettingsClient';

const statusUrl = '/api/admin/ai-provider-status?view=settings';
const actionUrl = '/api/admin/ai-provider-status/test';
const fetcher = vi.fn<typeof fetch>();
const response = (value: unknown, status = 200) => Response.json(value, { status });
const snapshot = (activeProvider: string | null = null) =>
  response({
    activeProvider, canActivate: true,
    keys: { XAI_API_KEY: { set: true }, ANTHROPIC_API_KEY: { set: false } },
  });
const grok = () => within(screen.getByRole('region', { name: 'Grok / xAI' }));
const claude = () => within(screen.getByRole('region', { name: 'Anthropic / Claude' }));

beforeEach(() => {
  fetcher.mockReset();
  vi.stubGlobal('fetch', fetcher);
});
afterEach(() => vi.unstubAllGlobals());

it('distinguishes an in-flight read, an unavailable status service, and confirmed absence after refresh', async () => {
  let finish!: (value: Response) => void;
  fetcher
    .mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finish = resolve;
        }),
    )
    .mockResolvedValueOnce(snapshot());
  render(<GrokSettingsClient />);
  expect(grok().getByRole('status')).toHaveTextContent('Checking status');
  expect(screen.queryByText('No credential in this runtime')).toBeNull();
  finish(response({ error: 'unavailable' }, 503));
  expect(await grok().findByText('Status unavailable')).toBeVisible();
  expect(screen.getByRole('alert')).toHaveTextContent('Refresh');
  fireEvent.click(screen.getByRole('button', { name: 'Refresh status' }));
  expect(await grok().findByText('Credential present')).toBeVisible();
  expect(claude().getByText('No credential in this runtime')).toBeVisible();
});

it('does not report absence or offer connection/activation for an omitted key', async () => {
  fetcher.mockResolvedValueOnce(response({ keys: { ANTHROPIC_API_KEY: { set: true } } }));
  render(<GrokSettingsClient />);
  expect(await grok().findByText('Status unavailable')).toBeVisible();
  expect(grok().queryByRole('button', { name: 'Test connection' })).toBeNull();
  expect(claude().getByText('Credential present')).toBeVisible();
  expect(screen.getByRole('alert')).toHaveTextContent('incomplete');
});

it('saves the supplied credential, clears the input, and only refreshes metadata', async () => {
  fetcher
    .mockResolvedValueOnce(snapshot())
    .mockResolvedValueOnce(response({ saved: 1, runtimeSynced: true }))
    .mockResolvedValueOnce(snapshot());
  render(<GrokSettingsClient />);
  await grok().findByText('Credential present');
  const input = grok().getByLabelText('Grok / xAI API key');
  fireEvent.change(input, { target: { value: ' example-test-fixture ' } });
  fireEvent.click(grok().getByRole('button', { name: 'Save credential' }));
  expect(await screen.findByText('Credential saved.')).toBeVisible();
  expect(input).toHaveValue('');
  expect(fetcher.mock.calls.map(([url]) => url)).toEqual([
    statusUrl,
    '/api/admin/env-vars',
    statusUrl,
  ]);
  expect(JSON.parse(String(fetcher.mock.calls[1][1]?.body))).toEqual({
    entries: [{ key: 'XAI_API_KEY', value: 'example-test-fixture' }],
  });
});

it('sends test and activation as separate explicit actions and only marks selection after confirmation', async () => {
  fetcher
    .mockResolvedValueOnce(snapshot())
    .mockResolvedValueOnce(response({ provider: 'xai', action: 'test', valid: true }))
    .mockResolvedValueOnce(
      response({
        provider: 'xai',
        action: 'activate',
        valid: true,
        active: true,
        google: { synchronized: true },
      }),
    )
    .mockResolvedValueOnce(snapshot('xai'));
  render(<GrokSettingsClient />);
  fireEvent.click(await grok().findByRole('button', { name: 'Test connection' }));
  expect(await screen.findByText('Grok / xAI connection verified.')).toBeVisible();
  expect(grok().getByRole('status')).not.toHaveTextContent('Selected');
  fireEvent.click(grok().getByRole('button', { name: 'Activate for Admin runtime' }));
  expect(await grok().findByText(/Credential present.*Selected/)).toBeVisible();
  expect(grok().queryByRole('button', { name: 'Activate for Admin runtime' })).toBeNull();
  expect(
    fetcher.mock.calls
      .filter(([url]) => url === actionUrl)
      .map(([, init]) => JSON.parse(String(init?.body))),
  ).toEqual([
    { provider: 'xai', action: 'test' },
    { provider: 'xai', action: 'activate' },
  ]);
});

it('does not claim activation on an unconfirmed or mismatched provider response', async () => {
  fetcher.mockResolvedValueOnce(snapshot()).mockResolvedValueOnce(
    response({
      action: 'test',
      provider: 'anthropic',
      valid: true,
    }),
  );
  render(<GrokSettingsClient />);
  fireEvent.click(await grok().findByRole('button', { name: 'Activate for Admin runtime' }));
  expect(await screen.findByRole('alert')).toHaveTextContent('did not return a confirmation');
  expect(fetcher).toHaveBeenCalledTimes(2);
});

it('reports a persisted credential separately from a failed runtime synchronization', async () => {
  fetcher
    .mockResolvedValueOnce(snapshot())
    .mockResolvedValueOnce(response({ saved: 1, settingsSaved: true, runtimeSynced: false }, 503))
    .mockResolvedValueOnce(snapshot());
  render(<GrokSettingsClient />);
  await grok().findByText('Credential present');
  const input = grok().getByLabelText('Grok / xAI API key');
  fireEvent.change(input, { target: { value: 'example-test-fixture' } });
  fireEvent.click(grok().getByRole('button', { name: 'Save credential' }));
  expect(await screen.findByRole('alert')).toHaveTextContent(
    'Credential saved. Admin runtime synchronization could not be verified.',
  );
  expect(input).toHaveValue('');
  expect(fetcher.mock.calls.map(([url]) => url)).toEqual([
    statusUrl,
    '/api/admin/env-vars',
    statusUrl,
  ]);
});

it('keeps testing available to staff without activation authority', async () => {
  fetcher.mockResolvedValue(response({ canActivate: false, keys: { XAI_API_KEY: { set: true }, ANTHROPIC_API_KEY: { set: false } } }));
  render(<GrokSettingsClient />);
  expect(await grok().findByRole('button', { name: 'Test connection' })).toBeEnabled();
  expect(grok().queryByRole('button', { name: 'Activate for Admin runtime' })).toBeNull();
});
