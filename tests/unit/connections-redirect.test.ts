/**
 * OAuth callbacks are registered, byte-stable URLs. Production's
 * request origin is the internal Cloud Run listener
 * (https://0.0.0.0:3000), so these helpers must derive every callback
 * from the canonical surface origin selected by the callback path —
 * for both providers that share the customer and Dev Studio flows.
 */
import { describe, expect, it } from 'vitest';
import {
  connectionCallbackOrigin,
  connectionRedirectUri,
  connectionReturnUrl,
} from '@/lib/connections/redirect';

const INVICTA_GITHUB_CALLBACK = '/api/apps/invicta/connections/github/callback';
const INVICTA_SUPABASE_CALLBACK = '/api/apps/invicta/connections/supabase/callback';

describe('connectionRedirectUri', () => {
  it('builds the public Invicta GitHub callback, never an internal request origin', () => {
    expect(connectionRedirectUri('github', INVICTA_GITHUB_CALLBACK)).toBe(
      'https://www.elevateforhumanity.org/api/apps/invicta/connections/github/callback',
    );
  });

  it('builds the public Invicta Supabase callback from the same canonical origin', () => {
    expect(connectionRedirectUri('supabase', INVICTA_SUPABASE_CALLBACK)).toBe(
      'https://www.elevateforhumanity.org/api/apps/invicta/connections/supabase/callback',
    );
  });

  it('keeps the default Dev Studio callbacks on the canonical Admin origin', () => {
    expect(connectionRedirectUri('github')).toBe(
      'https://admin.elevateforhumanity.org/api/admin/dev-studio/connections/github/callback',
    );
    expect(connectionRedirectUri('supabase')).toBe(
      'https://admin.elevateforhumanity.org/api/admin/dev-studio/connections/supabase/callback',
    );
  });
});

describe('connectionReturnUrl', () => {
  it('returns the browser to the public Invicta studio after a customer callback', () => {
    expect(
      connectionReturnUrl(INVICTA_GITHUB_CALLBACK, '/apps/invicta/studio?connected=github#workspace'),
    ).toBe('https://www.elevateforhumanity.org/apps/invicta/studio?connected=github#workspace');
  });

  it('selects the Admin origin for the default Dev Studio surface', () => {
    expect(connectionCallbackOrigin()).toBe('https://admin.elevateforhumanity.org');
    expect(connectionReturnUrl(undefined, '/integrations?connected=supabase')).toBe(
      'https://admin.elevateforhumanity.org/integrations?connected=supabase',
    );
  });
});
