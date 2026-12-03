import { describe, expect, it } from 'vitest';
import { studioHostRedirect } from '@/lib/pwa/studio-host';

describe('dedicated Dev Studio host', () => {
  const studio = 'studio.elevateforhumanity.org';
  it('opens the same Studio workspace on either exact owned host', () => {
    expect(studioHostRedirect(studio, '/', '?mode=work', 'GET')?.href).toBe(
      'https://studio.elevateforhumanity.org/studio?mode=work',
    );
    expect(studioHostRedirect('DEV-STUDIO.ELEVATEFORHUMANITY.ORG:443', '/', '', 'HEAD')?.pathname).toBe('/studio');
  });

  it('keeps Admin, foreign hostname and non-navigation behavior unchanged', () => {
    for (const hostname of ['admin.elevateforhumanity.org', studio + '.example.com', studio + ',example.com']) {
      expect(studioHostRedirect(hostname, '/', '', 'GET')).toBeNull();
    }
    expect(studioHostRedirect(studio, '/', '', 'POST')).toBeNull();
    for (const path of ['/studio', '/studio/install', '/login', '/api/auth/admin-login', '/api/admin/dev-studio/run']) {
      expect(studioHostRedirect(studio, path, '', 'GET')).toBeNull();
    }
  });

  it('sends Admin and Phone shortcuts to the canonical Admin origin', () => {
    for (const path of ['/dashboard', '/admin/dashboard', '/phone']) {
      const target = studioHostRedirect(studio, path, '?keep=1', 'GET');
      expect(target?.origin).toBe('https://admin.elevateforhumanity.org');
      expect(target?.search).toBe('?keep=1');
    }
  });
});
