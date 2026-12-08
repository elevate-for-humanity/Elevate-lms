import { loadPublishedWebsiteSnapshot } from '@/lib/tenant/published-website-snapshot';
import { canManageHostedWebsite } from '@/lib/websites/can-manage-hosted-website';
import { markWebsiteDraftAuthored } from '@/lib/website-builder/draft-authorship';
import { NextRequest, NextResponse } from 'next/server';
import { createClient } from '@/lib/supabase/server';
import { requireAdminClient } from '@/lib/supabase/admin';
import { getWebsiteBuilderAccess } from '@/lib/apps/website-builder-access';
import { getVerifiedUser } from '@/lib/auth/resolve-session';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

async function authorize(websiteId: string) {
  const supabase = await createClient();
  const verifiedSession = await getVerifiedUser(supabase);
  if (verifiedSession.status === 'verification_unavailable') {
    return {
      supabase,
      user: null,
      site: null,
      response: NextResponse.json(
        {
          error: 'AUTH_PROVIDER_UNAVAILABLE',
          message: 'Authentication verification is temporarily unavailable. Retry shortly.',
        },
        { status: 503, headers: { 'Retry-After': '30' } },
      ),
    };
  }
  const user = verifiedSession.user;
  if (!user?.id) return { supabase, user: null, site: null, response: NextResponse.json({ error: 'Authentication required' }, { status: 401 }) };

  const access = await getWebsiteBuilderAccess(user.id, supabase);
  if (!access.allowed) {
    return {
      supabase,
      user,
      site: null,
      response: NextResponse.json({ error: 'Website Builder subscription or active trial required' }, { status: 403 }),
    };
  }

  const admin = await requireAdminClient();
  const { data: site, error } = await admin
    .from('user_websites')
    .select('id, user_id, site_name, subdomain, site_config, is_published, updated_at')
    .eq('id', websiteId)
    .maybeSingle();
  if (error) return { supabase, user, site: null, response: NextResponse.json({ error: error.message }, { status: 500 }) };
  if (!site || !(await canManageHostedWebsite(admin, websiteId, user.id))) {
    return { supabase, user, site: null, response: NextResponse.json({ error: 'Website not found' }, { status: 404 }) };
  }
  return { supabase: admin, user, site, response: null };
}

export async function GET(
  _request: NextRequest,
  { params }: { params: Promise<{ websiteId: string }> },
) {
  const { websiteId } = await params;
  const auth = await authorize(websiteId);
  if (auth.response) return auth.response;
  if (!auth.user || !auth.site) return NextResponse.json({ error: 'Website authorization failed' }, { status: 500 });

  const { data, error } = await auth.supabase
    .from('website_revisions')
    .select('id, site_name, subdomain, is_published, reason, created_at')
    .eq('website_id', websiteId)
    .order('created_at', { ascending: false })
    .limit(30);

  if (error) return NextResponse.json({ error: error.message }, { status: 500 });
  return NextResponse.json({ revisions: data || [] });
}

export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ websiteId: string }> },
) {
  const { websiteId } = await params;
  const auth = await authorize(websiteId);
  if (auth.response) return auth.response;
  if (!auth.user || !auth.site) return NextResponse.json({ error: 'Website authorization failed' }, { status: 500 });

  const body = await request.json().catch(() => ({}));
  const revisionId = typeof body.revisionId === 'string' ? body.revisionId : '';
  if (!revisionId) return NextResponse.json({ error: 'revisionId is required' }, { status: 400 });

  const { data: revision, error: revisionError } = await auth.supabase
    .from('website_revisions')
    .select('id, site_name, subdomain, site_config, is_published')
    .eq('id', revisionId)
    .eq('website_id', websiteId)
    .maybeSingle();

  if (revisionError) return NextResponse.json({ error: revisionError.message }, { status: 500 });
  if (!revision) return NextResponse.json({ error: 'Revision not found' }, { status: 404 });
  if (!revision.site_config || typeof revision.site_config !== 'object' || Array.isArray(revision.site_config)) {
    return NextResponse.json({ error: 'This revision does not contain an editable website configuration.' }, { status: 422 });
  }

  const { data: backup, error: backupError } = await auth.supabase.from('website_revisions').insert({
    website_id: websiteId,
    user_id: auth.user.id,
    site_name: auth.site.site_name,
    subdomain: auth.site.subdomain,
    site_config: auth.site.site_config || {},
    is_published: Boolean(auth.site.is_published),
    reason: 'before_restore',
  }).select('id').single();

  // A restore must never discard the current draft without a durable rollback.
  if (backupError || !backup?.id) {
    return NextResponse.json({ error: 'Could not save the current version. Nothing was restored.' }, { status: 500 });
  }

  let restoreQuery = auth.supabase
    .from('user_websites')
    .update({
      site_name: revision.site_name,
      subdomain: revision.subdomain,
      site_config: markWebsiteDraftAuthored(revision.site_config, auth.site.site_config),
      updated_at: new Date().toISOString(),
    })
    .eq('id', websiteId);
  // Do not overwrite a save made while this request was preparing its backup.
  restoreQuery = auth.site.updated_at === null
    ? restoreQuery.is('updated_at', null)
    : restoreQuery.eq('updated_at', auth.site.updated_at);
  const { data: restored, error: restoreError } = await restoreQuery
    .select('id, site_name, subdomain, site_config, is_published')
    .maybeSingle();

  if (restoreError) return NextResponse.json({ error: 'Could not restore revision' }, { status: 500 });
  if (!restored) {
    return NextResponse.json({ error: 'The website changed. Refresh before restoring a version.' }, { status: 409 });
  }

  const published = restored.is_published ? await loadPublishedWebsiteSnapshot(auth.supabase, { websiteId }) : null;
  const publicUrl = published ? `/sites/${published.subdomain}` : null;
  return NextResponse.json({ website: restored, publicUrl, backupRevisionId: backup.id });
}
