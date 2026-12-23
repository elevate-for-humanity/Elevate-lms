/**
 * Credentialing State Workforce API
 * Credential Engine - Credential Framework Publishing
 * 
 * Organization: Elevate for Humanity
 * Organization ID: #34772
 * CTID: ce-6e3defc7-c349-4d16-aadb-35f02c998758
 * 
 * Status: Pending approval
 * When approved: Will receive API key for publishing/consuming
 */

import { NextRequest, NextResponse } from 'next/server';
import { apiRequireDevStudio } from '@/lib/devstudio/api-auth';
import { getAdminClient } from '@/lib/supabase/admin';

const CREDENTIAL_ENGINE_API = 'https://credentialengine.org/api/';

export async function GET(request: NextRequest) {
  const auth = await apiRequireDevStudio(request);
  if (auth.error) return auth.error;

  const apiKey = process.env.CREDENTIAL_ENGINE_API_KEY;
  const db = await getAdminClient();
  if (!db) {
    return NextResponse.json(
      { error: 'Credential Engine configuration is unavailable' },
      { status: 503 },
    );
  }

  const { data, error } = await db
    .from('platform_settings')
    .select('value')
    .eq('key', 'CREDENTIAL_ENGINE_STATUS')
    .maybeSingle();

  if (error) {
    return NextResponse.json(
      { error: 'Credential Engine configuration could not be read' },
      { status: 503 },
    );
  }

  let stored: Record<string, unknown> = {};
  if (data?.value) {
    try {
      const parsed = JSON.parse(data.value);
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        stored = parsed as Record<string, unknown>;
      }
    } catch {
      stored = {};
    }
  }

  const configured = Boolean(apiKey);
  const status = typeof stored.status === 'string'
    ? stored.status
    : configured ? 'configured' : 'pending_approval';
  const capabilities = stored.capabilities && typeof stored.capabilities === 'object'
    ? stored.capabilities
    : {
        publishing: configured ? 'configured' : 'Pending approval',
        consuming: configured ? 'configured' : 'Pending approval',
        competencyFrameworks: {
          published: 0,
          limit: configured ? 'Unlimited' : 'Unlimited when approved',
        },
      };
  const organization = stored.organization && typeof stored.organization === 'object'
    ? stored.organization
    : {
        name: 'Elevate for Humanity',
        id: '34772',
        website: 'https://www.elevateforhumanity.org',
        description: 'CREDENTILING STATE WORKFORCE PROGRAMS',
        ctid: 'ce-6e3defc7-c349-4d16-aadb-35f02c998758',
      };

  return NextResponse.json({
    status,
    organization,
    capabilities,
    apiKeyConfigured: configured,
    endpoints: {
      credentialSearch: 'https://credentialengine.org/credentialregistry/',
      frameworkPublishing: 'https://credentialengine.org/publisher/',
      documentation: 'https://credentialengine.org/developers/',
    },
    nextSteps: configured ? null : [
      '1. Wait for organization approval',
      '2. Receive API key via email',
      '3. Add CREDENTIAL_ENGINE_API_KEY to secrets',
      '4. Start publishing competency frameworks',
    ],
  });
}

export async function POST(request: NextRequest) {
  const auth = await apiRequireDevStudio(request);
  if (auth.error) return auth.error;

  const { credentialCtdlId, competencyFramework, publish } = await request.json();
  const apiKey = process.env.CREDENTIAL_ENGINE_API_KEY;

  if (!apiKey) {
    return NextResponse.json({
      error: 'CREDENTIAL_ENGINE_API_KEY not configured',
      status: 'pending_approval',
      message: 'Add API key once your organization is approved',
    }, { status: 503 });
  }

  try {
    if (publish && competencyFramework) {
      // Publish a competency framework
      const res = await fetch(`${CREDENTIAL_ENGINE_API}publish`, {
        method: 'POST',
        headers: {
          'Authorization': `Bearer ${apiKey}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          ctid: 'ce-6e3defc7-c349-4d16-aadb-35f02c998758',
          framework: competencyFramework,
        }),
      });

      if (!res.ok) {
        return NextResponse.json(
          { error: 'Credential Engine rejected the publish request', upstreamStatus: res.status },
          { status: 502 },
        );
      }

      return NextResponse.json({
        success: true,
        published: await res.json(),
        organization: 'Elevate for Humanity',
      });
    }

    // Search credentials
    const searchRes = await fetch(
      `${CREDENTIAL_ENGINE_API}search?q=${encodeURIComponent(credentialCtdlId || '')}`,
      {
        headers: { 'Authorization': `Bearer ${apiKey}` },
      }
    );

    if (!searchRes.ok) {
      return NextResponse.json(
        { error: 'Credential Engine rejected the search request', upstreamStatus: searchRes.status },
        { status: 502 },
      );
    }

    return NextResponse.json({
      results: await searchRes.json(),
      attribution: 'Credential Engine Registry',
    });
  } catch (error) {
    return NextResponse.json({ error: 'Credential Engine API error' }, { status: 500 });
  }
}
