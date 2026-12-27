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
  OWNER_AGENT_LANES,
  isOwnerAgentId,
  type OwnerAgentContext,
  type OwnerAgentId,
} from '@/lib/ai/owner-agent-lanes';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 60;

const HISTORY_LIMIT = 50;
const CONTEXT_LIMIT = 20;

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
 * Owner agent chats: one persistent conversation per agent (PARIS, ELLIE,
 * LIZZY, ZORA) inside a hosted website's owner dashboard.
 *
 * Access is exactly the owner boundary, twice over:
 *  1. canManageHostedWebsite — the site's owner account, a
 *     website_collaborators grant for this site, or platform staff for the
 *     site's organization. Nothing outside this one website is reachable.
 *  2. The site's platform tenant must carry the agent's feature
 *     (ai_paris / ai_ellie / ai_lizzy / ai_zora, granted by the ai-team
 *     addon) — the entitlement Elizabeth provisioned for the package.
 *
 * Replies run on the platform's own inference (aiChat, owned-only), with
 * the lane's customer-safe scope from lib/ai/owner-agent-lanes.ts. Threads
 * persist in tenant_agent_conversations / tenant_agent_messages, scoped to
 * (website, user, agent), so the owner can leave and come back.
 */

async function resolveOwner(request: NextRequest) {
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

async function authorizeAgentChat(websiteId: string, userId: string, agent: OwnerAgentId) {
  const admin = await requireAdminClient();
  const { data: site } = await admin
    .from('user_websites')
    .select('id, site_name, subdomain, organization_id, site_config')
    .eq('id', websiteId)
    .maybeSingle();
  if (!site || !(await canManageHostedWebsite(admin, websiteId, userId))) {
    return { error: NextResponse.json({ error: 'Website not found' }, { status: 404 }) };
  }

  // The agent must be in the package: the site's organization maps to a
  // platform tenant, and that tenant's entitlements must carry the lane's
  // feature. No tenant / no feature = the agent is not provisioned here.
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
  const lane = OWNER_AGENT_LANES[agent];
  if (!tenantId) {
    return {
      error: NextResponse.json(
        { error: `${lane.name} is not included in this website's package.` },
        { status: 403 },
      ),
    };
  }
  const entitlements = await getOrganizationFeatures(tenantId, admin);
  if (!organizationHasFeature(entitlements, lane.feature)) {
    return {
      error: NextResponse.json(
        { error: `${lane.name} is not included in this website's package.` },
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
): Promise<OwnerAgentContext> {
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

async function loadThread(admin: any, websiteId: string, userId: string, agent: OwnerAgentId) {
  const { data: conversation } = await admin
    .from('tenant_agent_conversations')
    .select('id')
    .eq('website_id', websiteId)
    .eq('user_id', userId)
    .eq('agent', agent)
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
  const resolved = await resolveOwner(request);
  if ('error' in resolved) return resolved.error;
  const user = resolved.user!;

  const websiteId = request.nextUrl.searchParams.get('websiteId') || '';
  const agentParam = request.nextUrl.searchParams.get('agent') || '';
  if (!websiteId || !isOwnerAgentId(agentParam)) {
    return NextResponse.json({ error: 'websiteId and a valid agent are required' }, { status: 400 });
  }
  const agent = agentParam;

  const authorized = await authorizeAgentChat(websiteId, user.id, agent);
  if ('error' in authorized) return authorized.error;

  const thread = await loadThread(authorized.admin, websiteId, user.id, agent);
  const lane = OWNER_AGENT_LANES[agent];
  return NextResponse.json({
    agent,
    name: lane.name,
    greeting: lane.greeting,
    conversationId: thread.conversationId,
    messages: thread.messages,
  });
}

export async function POST(request: NextRequest) {
  const resolved = await resolveOwner(request);
  if ('error' in resolved) return resolved.error;
  const user = resolved.user!;

  const body = await request.json().catch(() => ({}));
  const websiteId = typeof body.websiteId === 'string' ? body.websiteId : '';
  const agentParam = typeof body.agent === 'string' ? body.agent : '';
  const message = typeof body.message === 'string' ? body.message.trim().slice(0, 2000) : '';
  if (!websiteId || !isOwnerAgentId(agentParam) || !message) {
    return NextResponse.json(
      { error: 'websiteId, a valid agent and a message are required' },
      { status: 400 },
    );
  }
  const agent = agentParam;
  const lane = OWNER_AGENT_LANES[agent];

  const authorized = await authorizeAgentChat(websiteId, user.id, agent);
  if ('error' in authorized) return authorized.error;
  const { admin, site, tenantId, orgName } = authorized;

  // Load or create the thread, then persist the owner's message first so a
  // failed inference never loses what they said.
  let thread = await loadThread(admin, websiteId, user.id, agent);
  let conversationId = thread.conversationId;
  if (!conversationId) {
    const { data: created, error: createError } = await admin
      .from('tenant_agent_conversations')
      .insert({ website_id: websiteId, user_id: user.id, agent })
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

  let reply = '';
  try {
    await hydrateProcessEnv();
    const result = await aiChat({
      providerPolicy: 'owned-only',
      messages: [
        { role: 'system', content: lane.buildSystemPrompt(context) },
        ...history,
      ],
      temperature: 0.4,
      maxTokens: 900,
    });
    reply = (result.content || '').trim();
  } catch {
    return NextResponse.json(
      { error: `${lane.name} is temporarily unavailable. Your message was saved — try again in a moment.` },
      { status: 503 },
    );
  }
  if (!reply) {
    return NextResponse.json(
      { error: `${lane.name} did not answer just now. Your message was saved — try again in a moment.` },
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

  return NextResponse.json({ agent, conversationId, message: reply });
}
