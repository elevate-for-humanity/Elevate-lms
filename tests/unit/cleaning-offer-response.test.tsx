import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { TenantCleaningOffer } from '@/components/tenant/TenantCleaningNetwork';

const fetchMock = vi.fn();
const response = (data: unknown) => ({ ok: true, json: async () => data });
beforeEach(() => {
  window.history.replaceState(null, '', '/accept-job?offer=abc#token='+'a'.repeat(64));
  fetchMock.mockReset().mockResolvedValueOnce(response({job:{
    service:'standard',zip:'46204',summary:'Office',cleaner_hours:2,provider_pay_cents:6000,
    starts_at:'2030-01-01T10:00:00Z',
  }}));
  vi.stubGlobal('fetch', fetchMock);
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  window.history.replaceState(null, '', '/');
});
it('requires a separate confirmation to decline and never submits acceptance', async () => {
  render(<TenantCleaningOffer/>);
  fireEvent.click(await screen.findByText('Decline this job'));
  fireEvent.click(screen.getByText('Keep reviewing'));
  expect(fetchMock).toHaveBeenCalledTimes(1);
  fireEvent.click(screen.getByText('Decline this job'));
  fetchMock.mockResolvedValueOnce(response({declined:true}));
  fireEvent.click(screen.getByText('Confirm decline'));
  await screen.findByText(/You declined this job/);
  expect(screen.queryByText('Accept this job')).toBeNull();
  expect(fetchMock).toHaveBeenCalledTimes(2);
  expect(JSON.parse(fetchMock.mock.calls[1][1].body)).toEqual({action:'decline',confirmDecline:true});
});
it('keeps the original acceptance flow and shows private details only on success', async () => {
  render(<TenantCleaningOffer/>);
  fireEvent.click(await screen.findByRole('checkbox'));
  fetchMock.mockResolvedValueOnce(response({accepted:true,job:{private_details:'Assigned address'}}));
  fireEvent.click(screen.getByText('Accept this job'));
  await waitFor(()=>expect(screen.getByText('Assigned address')).toBeTruthy());
  expect(JSON.parse(fetchMock.mock.calls[1][1].body)).toEqual({action:'accept',confirm:true});
});
