import { NextResponse, type NextRequest } from 'next/server';
import { createClient } from '@/lib/supabase/server';
import { requireAdminClient } from '@/lib/supabase/admin';
import { getVerifiedUser } from '@/lib/auth/resolve-session';
import { canManageHostedWebsite } from '@/lib/websites/can-manage-hosted-website';
import { getOrganizationFeatures, organizationHasFeature } from '@/lib/platform/organization-features';
import { COURSE_BUILDER_CREDIT_COSTS } from '@/lib/course-builder/credits';
import { aiChat } from '@/lib/ai/ai-service';
import { hydrateProcessEnv } from '@/lib/secrets';
import {
  LANE_PASS_TOKEN,
  OWNER_TEAM_GREETING,
  OWNER_TEAM_LANES,
  OWNER_TEAM_LANE_IDS,
  buildFallbackMerge,
  buildTeamSynthesisPrompt,
  type OwnerTeamContext,
} from '@/lib/ai/owner-team';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 120;

const HISTORY_LIMIT = 50;
const CONTEXT_LIMIT = 16;
const TEAM_THREAD_AGENT = 'team';

const COST_LABELS: Record<string, string> = {
  generate: 'build a full course',
  integrated: 'build a full course (integrated build)',
  'generate-from-blueprint': 'build a course from a blueprint',
  repair: 'repair or complete a course',
  'generate-missing': 'fill in missing parts of a course',
  assessment: 'add an assessment',
  'queue-media': 'queue course media',
  'ai-write': 'AI writing help',
};

/**
 * The owner team chat: ONE conversation with the whole crew (PARIS, ELLIE,
 * LIZZY, ZORA) inside a hosted website's owner dashboard — Elizabeth's
 * ruling, Dec 27, 2026: the agents work as one team, not in separate boxes.
 *
 * Access is exactly the owner boundary, twice over:
 *  1. canManageHostedWebsite — the site's owner account, a
 *     website_collaborators grant for this site, or platform staff for the
 *     site's organization. Nothing outside this one website is reachable.
 *  2. The site's platform tenant must carry ALL FOUR ai-team features
 *     (ai_paris / ai_ellie / ai_lizzy / ai_zora, granted by the ai-team
 *     addon) — the crew is provisioned as a team or not at all.
 *
 * Each message runs the crew pattern: the four lanes answer concurrently,
 * each contributing only its own part (or PASS), and PARIS merges the
 * contributions into one unified reply. All inference is the platform's
 * own (aiChat, owned-only). The single thread persists in
 * tenant_agent_conversations / tenant_agent_messages under agent='team',
 * scoped to (website, user), so the owner can leave and come back.
 */

async function resolveOwner() {
  const supabase = await createClient();
  const verifiedSession = await getVerifiedUser(supabase);
  if (verifiedSession.status === 'verification_unavailable') {
    return {
      error: NextResponse.json(
        { error: 'Authentication verification is temporarily unavailable. Retry shortly.' },
        { status: 503, headers: { 'Retry-After': '30' } },
      ),
    };
  }
  const user = verifiedSession.user;
  if (!user?.id) {
    return { error: NextResponse.json({ error: 'Authentication required' }, { status: 401 }) };
  }
  return { user };
}

async function authorizeTeamChat(websiteId: string, userId: string) {
  const admin = await requireAdminClient();
  const { data: site } = await admin
    .from('user_websites')
    .select('id, site_name, subdomain, organization_id, site_config')
    .eq('id', websiteId)
    .maybeSingle();
  if (!site || !(await canManageHostedWebsite(admin, websiteId, userId))) {
    return { error: NextResponse.json({ error: 'Website not found' }, { status: 404 }) };
  }

  let tenantId: string | null = null;
  let orgName: string | null = null;
  if (site.organization_id) {
    const { data: org } = await admin
      .from('organizations')
      .select('tenant_id, name')
      .eq('id', site.organization_id)
      .maybeSingle();
    tenantId = org?.tenant_id || null;
    orgName = org?.name || null;
  }
  if (!tenantId) {
    return {
      error: NextResponse.json(
        { error: 'Your AI crew is not included in this website\'s package.' },
        { status: 403 },
      ),
    };
  }
  const entitlements = await getOrganizationFeatures(tenantId, admin);
  const missing = OWNER_TEAM_LANE_IDS.filter(
    (laneId) => !organizationHasFeature(entitlements, OWNER_TEAM_LANES[laneId].feature),
  );
  if (missing.length) {
    return {
      error: NextResponse.json(
        { error: 'Your AI crew is not included in this website\'s package.' },
        { status: 403 },
      ),
    };
  }
  return { admin, site, tenantId, orgName };
}

async function buildContext(
  admin: Awaited<ReturnType<typeof requireAdminClient>>,
  site: any,
  tenantId: string,
  orgName: string | null,
): Promise<OwnerTeamContext> {
  const { data: domains } = await admin
    .from('website_domains')
    .select('hostname')
    .eq('website_id', site.id)
    .eq('status', 'active');
  const publicHost =
    (domains || []).find((d: any) => typeof d.hostname === 'string' && d.hostname.startsWith('www.'))?.hostname ||
    (domains || [])[0]?.hostname ||
    null;

  const config = site.site_config && typeof site.site_config === 'object' ? site.site_config : {};
  const pages = Array.isArray((config as any).pages) ? (config as any).pages : [];
  const pagePaths = pages
    .map((page: any) => (typeof page?.slug === 'string' ? page.slug : ''))
    .filter(Boolean)
    .slice(0, 30);

  const { data: wallet } = await admin
    .from('tenant_course_builder_credit_wallets')
    .select('balance')
    .eq('tenant_id', tenantId)
    .eq('app_slug', 'course-creation-learning-platform')
    .maybeSingle();

  return {
    businessName: orgName || site.site_name || 'Your Business',
    siteName: site.site_name || 'Your Website',
    publicUrl: publicHost ? `https://${publicHost}/` : null,
    pagePaths,
    creditBalance: typeof wallet?.balance === 'number' ? wallet.balance : null,
    creditCosts: Object.entries(COURSE_BUILDER_CREDIT_COSTS).map(
      ([operation, cost]) => `${COST_LABELS[operation] || operation}: ${cost.toLocaleString('en-US')} credits`,
    ),
  };
}

/**
 * A lane contribution is usable only if it carries real content. Models
 * mostly honor the PASS contract exactly, but they also emit "PASS" with
 * trailing punctuation, or a PASS line followed by their actual part —
 * both shapes are normalized here instead of leaking crew mechanics into
 * the owner's reply.
 */
function normalizeContribution(raw: string): string | null {
  const text = raw.trim();
  if (!text) return null;
  if (/^pass[.!]?$/i.test(text)) return null;
  const lines = text.split('\n');
  if (lines.length > 1 && /^pass[.!]?$/i.test(lines[0].trim())) {
    const rest = lines.slice(1).join('\n').trim();
    return rest || null;
  }
  return text;
}

function isUsableReply(text: string): boolean {
  if (!text) return false;
  // A merged reply made only of PASS tokens is crew mechanics leaking,
  // never an answer.
  const stripped = text.replace(/pass/gi, '').replace(/[^a-z0-9]/gi, '');
  return stripped.length > 0;
}

async function loadThread(admin: any, websiteId: string, userId: string) {
  const { data: conversation } = await admin
    .from('tenant_agent_conversations')
    .select('id')
    .eq('website_id', websiteId)
    .eq('user_id', userId)
    .eq('agent', TEAM_THREAD_AGENT)
    .maybeSingle();
  if (!conversation) return { conversationId: null as string | null, messages: [] as any[] };
  const { data: messages } = await admin
    .from('tenant_agent_messages')
    .select('role, content, created_at')
    .eq('conversation_id', conversation.id)
    .order('created_at', { ascending: true })
    .limit(HISTORY_LIMIT);
  return { conversationId: conversation.id as string, messages: messages || [] };
}

export async function GET(request: NextRequest) {
  const resolved = await resolveOwner();
  if ('error' in resolved) return resolved.error;
  const user = resolved.user!;

  const websiteId = request.nextUrl.searchParams.get('websiteId') || '';
  if (!websiteId) {
    return NextResponse.json({ error: 'websiteId is required' }, { status: 400 });
  }

  const authorized = await authorizeTeamChat(websiteId, user.id);
  if ('error' in authorized) return authorized.error;

  const thread = await loadThread(authorized.admin, websiteId, user.id);
  return NextResponse.json({
    greeting: OWNER_TEAM_GREETING,
    conversationId: thread.conversationId,
    messages: thread.messages,
  });
}

export async function POST(request: NextRequest) {
  const resolved = await resolveOwner();
  if ('error' in resolved) return resolved.error;
  const user = resolved.user!;

  const body = await request.json().catch(() => ({}));
  const websiteId = typeof body.websiteId === 'string' ? body.websiteId : '';
  const message = typeof body.message === 'string' ? body.message.trim().slice(0, 2000) : '';
  if (!websiteId || !message) {
    return NextResponse.json({ error: 'websiteId and a message are required' }, { status: 400 });
  }

  const authorized = await authorizeTeamChat(websiteId, user.id);
  if ('error' in authorized) return authorized.error;
  const { admin, site, tenantId, orgName } = authorized;

  // Load or create the one team thread, then persist the owner's message
  // first so a failed inference never loses what they said.
  let thread = await loadThread(admin, websiteId, user.id);
  let conversationId = thread.conversationId;
  if (!conversationId) {
    const { data: created, error: createError } = await admin
      .from('tenant_agent_conversations')
      .insert({ website_id: websiteId, user_id: user.id, agent: TEAM_THREAD_AGENT })
      .select('id')
      .single();
    if (createError || !created) {
      return NextResponse.json({ error: 'Could not start the conversation.' }, { status: 500 });
    }
    conversationId = created.id;
    thread = { conversationId, messages: [] };
  }

  const { error: userMsgError } = await admin
    .from('tenant_agent_messages')
    .insert({ conversation_id: conversationId, role: 'user', content: message });
  if (userMsgError) {
    return NextResponse.json({ error: 'Could not save your message.' }, { status: 500 });
  }

  const context = await buildContext(admin, site, tenantId, orgName);
  const history = [...thread.messages, { role: 'user', content: message }]
    .slice(-CONTEXT_LIMIT)
    .map((entry: any) => ({
      role: entry.role === 'assistant' ? ('assistant' as const) : ('user' as const),
      content: String(entry.content || '').slice(0, 2000),
    }));

  // The crew pattern: every lane sees the same ask at the same time and
  // contributes only its own part (or PASS). Each stage carries its own
  // deadline so a slow stage can never hold the reply hostage, and the
  // merge has a deterministic fallback (signed sections) so a synthesis
  // failure can never eat contributions the lanes already produced.
  let reply = '';
  try {
    await hydrateProcessEnv();
    const laneSignal = AbortSignal.timeout(75_000);
    const contributions = await Promise.all(
      OWNER_TEAM_LANE_IDS.map(async (laneId) => {
        const lane = OWNER_TEAM_LANES[laneId];
        try {
          const result = await aiChat({
            providerPolicy: 'owned-only',
            // The owner is waiting on this reply: GPU tier (the owned
            // provider falls back to CPU with the fallback marked when
            // the GPU endpoint is unavailable).
            inferenceTier: 'gpu',
            signal: laneSignal,
            messages: [
              { role: 'system', content: lane.buildLanePrompt(context) },
              ...history,
            ],
            temperature: 0.4,
            maxTokens: 550,
          });
          const text = normalizeContribution(result.content || '');
          // A contribution must carry real content: a normalized text
          // that is still only PASS tokens (a multi-token PASS echo) is
          // crew mechanics, not an answer, and never reaches the merge.
          if (!text || !isUsableReply(text)) return null;
          return { laneName: lane.name, label: lane.label, text };
        } catch {
          return null;
        }
      }),
    );
    const usable = contributions.filter(
      (c): c is { laneName: string; label: string; text: string } => c !== null,
    );

    if (usable.length === 1) {
      // A single-lane answer needs no merge pass; it is already in the
      // owner's one thread and one voice.
      reply = usable[0].text;
    } else if (usable.length > 1) {
      try {
        const merged = await aiChat({
          providerPolicy: 'owned-only',
          inferenceTier: 'gpu',
          signal: AbortSignal.timeout(45_000),
          messages: [
            { role: 'system', content: buildTeamSynthesisPrompt(context, usable) },
            { role: 'user', content: message },
          ],
          temperature: 0.4,
          maxTokens: 1000,
        });
        const mergedText = (merged.content || '').trim();
        reply = isUsableReply(mergedText) ? mergedText : buildFallbackMerge(usable);
      } catch {
        reply = buildFallbackMerge(usable);
      }
    }
  } catch {
    reply = '';
  }
  // Final gate, whatever path produced the reply: a PASS-only text is
  // crew mechanics leaking, never an answer the owner should see. It is
  // treated exactly like an unavailable crew — the message stays saved
  // and the owner is asked to retry — instead of persisting junk.
  if (reply && !isUsableReply(reply)) {
    reply = '';
  }
  if (!reply) {
    return NextResponse.json(
      { error: 'Your crew is temporarily unavailable. Your message was saved — try again in a moment.' },
      { status: 503 },
    );
  }

  const { error: replyError } = await admin
    .from('tenant_agent_messages')
    .insert({ conversation_id: conversationId, role: 'assistant', content: reply });
  if (replyError) {
    return NextResponse.json({ error: 'Could not save the reply.' }, { status: 500 });
  }
  await admin
    .from('tenant_agent_conversations')
    .update({ updated_at: new Date().toISOString() })
    .eq('id', conversationId);

  return NextResponse.json({ conversationId, message: reply });
}
