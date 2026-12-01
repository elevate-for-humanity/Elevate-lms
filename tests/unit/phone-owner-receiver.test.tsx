import { act, cleanup, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { ProgramHolderPhoneReceiver } from '@/components/program-holder/ProgramHolderPhoneReceiver';
const mock = vi.hoisted(() => ({ path: '/host-shop/dashboard/apprentices', create: vi.fn(), handlers: {} as Record<string, (...args:any[])=>void> }));
vi.mock('next/navigation', () => ({ usePathname: () => mock.path }));
vi.mock('@/components/communications/DashboardVideoCalls', () => ({ DashboardVideoCalls: () => null }));
vi.mock('@/lib/phone/browser-client', () => ({ createPhoneClient: mock.create }));
beforeEach(() => {
  // Exercise the automatic receiver as a phone, not the default desktop jsdom.
  vi.stubGlobal('matchMedia', vi.fn((query: string) => ({ matches: query === '(pointer: coarse)' })));
  localStorage.removeItem('elevate-phone-desktop-auto-ring');
  mock.path = '/host-shop/dashboard/apprentices'; mock.handlers = {}; mock.create.mockReset();
  localStorage.setItem('elevate-program-holder-phone-device','12345678901234567890123456789012');
  mock.create.mockResolvedValue({ on: (event:string, callback:any) => { mock.handlers[event] = callback; }, connect: async () => mock.handlers.ready(), disconnect: vi.fn().mockResolvedValue(undefined) });
  vi.stubGlobal('fetch', vi.fn(async (_url, options) => Response.json(options?.method === 'POST' ? { provider:'asterisk' } : { readOnly:false, extension:{ringMode:'ring'} })));
});
afterEach(() => { cleanup(); localStorage.removeItem('elevate-phone-desktop-auto-ring'); vi.unstubAllGlobals(); });
it('connects a host shop receiver and reports online only after its heartbeat succeeds', async () => {
 render(<ProgramHolderPhoneReceiver phoneHref="/host-shop/dashboard/phone" />);
 expect((await screen.findByRole('link',{name:'Work phone online'})).getAttribute('href')).toBe('/host-shop/dashboard/phone');
 expect(fetch).toHaveBeenCalledWith('/api/program-holder/phone/token',expect.objectContaining({body:JSON.stringify({deviceId:'12345678901234567890123456789012_receiver',deviceKind:'mobile'})}));
});
it('does not enroll a device or send heartbeats in administrator previews', async () => {
 vi.mocked(fetch).mockResolvedValue(Response.json({readOnly:true,extension:{ringMode:'ring'}}));
 render(<ProgramHolderPhoneReceiver />);
 await waitFor(()=>expect(fetch).toHaveBeenCalledTimes(1));
 expect(mock.create).not.toHaveBeenCalled();
});
it('leaves the host shop dial pad as the only phone client on its phone page', () => {
 mock.path='/host-shop/dashboard/phone'; render(<ProgramHolderPhoneReceiver phoneHref="/host-shop/dashboard/phone" />);
 expect(fetch).not.toHaveBeenCalled();
});
it('does not promote a disconnected client with a late heartbeat', async () => {
 let reply!:(value:Response)=>void;
 vi.mocked(fetch).mockImplementation(async (_url, options) => {
  if(options?.method==='PATCH') return new Promise<Response>(resolve=>{reply=resolve;});
  return Response.json(options?.method==='POST'?{}:{readOnly:false,extension:{ringMode:'ring'}});
 });
 render(<ProgramHolderPhoneReceiver />);
 await waitFor(()=>expect(reply).toBeTypeOf('function'));
 await act(async()=>{mock.handlers.offline(); reply(Response.json({}));});
 expect(screen.queryByText('Work phone online')).toBeNull();
});
it('mounts activation once at each app root instead of recreating it per portal', () => {
 for (const path of ['apps/lms/app/layout.tsx','apps/admin/app/layout.tsx']) expect(readFileSync(path,'utf8')).toContain('<AutomaticPhone');
 for (const path of ['apps/lms/app/program-holder/layout.tsx','apps/lms/app/host-shop/dashboard/layout.tsx']) expect(readFileSync(path,'utf8')).not.toContain('ProgramHolderPhoneReceiver');
});

it('stops automatic phone enrollment on sign-in and recovery pages',()=>{mock.path='/login';render(<ProgramHolderPhoneReceiver/>);expect(fetch).not.toHaveBeenCalled();});

it('does not auto-enroll an ordinary desktop browser', () => {
  vi.stubGlobal('matchMedia', vi.fn(() => ({ matches: false })));
  render(<ProgramHolderPhoneReceiver />);
  expect(fetch).not.toHaveBeenCalled();
  expect(mock.create).not.toHaveBeenCalled();
});
it('auto-enrolls an explicitly enabled desktop as a secondary device', async () => {
  vi.stubGlobal('matchMedia', vi.fn(() => ({ matches: false })));
  localStorage.setItem('elevate-phone-desktop-auto-ring', '1');
  render(<ProgramHolderPhoneReceiver phoneHref="/host-shop/dashboard/phone" />);
  expect(await screen.findByRole('link', { name: 'Work phone online' })).toBeTruthy();
  expect(fetch).toHaveBeenCalledWith('/api/program-holder/phone/token', expect.objectContaining({
    body: JSON.stringify({ deviceId: '12345678901234567890123456789012_receiver', deviceKind: 'desktop' }),
  }));
});
