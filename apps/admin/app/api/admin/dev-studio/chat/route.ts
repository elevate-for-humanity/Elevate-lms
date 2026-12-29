import { isOwnedStudioProviderRequest, OWNED_STUDIO_PROVIDER } from '@/lib/devstudio/owned-provider-policy';
import { isOwnedTeamReviewRequest } from '@/lib/devstudio/owned-team-intent';
import { extractEngineeringRepairGoal } from '@/lib/devstudio/engineering-intent';
import { admitStudioTeamReview } from '@/lib/devstudio/studio-team-review-admission';
import { appendStudioRunEvent } from '@/lib/devstudio/studio-run';
import { studioTextStreamResponse } from '@/lib/devstudio/studio-text-stream';
import { prohibitsToolUse } from '@/lib/ai/command-intent';
import { executeStudioCommand } from '@/lib/studio/runtime-command';
import { DevStudioUltimateCourseControl } from '@/lib/devstudio/ultimate-course-control';
/**
 * /api/admin/dev-studio/chat
 *
 * AI platform controller for Dev Studio. Admin-only.
 *
 * Uses the Elevate-owned engine only; outages fail closed without vendor fallback.
 */

import { logger } from '@/lib/logger';
import { normalizeError } from '@/lib/errors/normalize-error';
import { NextRequest, NextResponse } from 'next/server';
import { createClient } from '@/lib/supabase/server';
import { requireAdminClient } from '@/lib/supabase/admin';
import { applyRateLimit } from '@/lib/api/withRateLimit';
import { apiRequireDevStudio } from '@/lib/devstudio/api-auth';
import { withApiAudit } from '@/lib/audit/withApiAudit';
import { hydrateProcessEnv } from '@/lib/secrets';
import { aiChatStream } from '@/lib/ai/ai-service';
import { LONG_JOB_DEADLINE_MS } from '@/lib/ai/deadline-chain';
import { readParisLedgerStatusWithRemedy } from '@/lib/devstudio/paris-ledger-status';
import { probeOwnedModel } from '@/lib/ai/providers/owned-model-health.mjs';
import { getRAGContext } from '@/lib/platform/rag';
import { getAiCharterContext } from '@/lib/devstudio/platform-control-plane';
import { createMasterStudioRun } from '@/lib/studio/master-runtime';
import { runStudioBrowserAudit } from '@/lib/devstudio/browser-audit';
import { ROUTE_DEPENDENCIES, lookupRoute, lookupTable } from '@/lib/platform/knowledge-graph';
import { PROGRAM_REGISTRY, getProgramBySlug } from '@/lib/platform/system-registry';
import {
  buildAdminAiSystemPrompt,
  isOperationalDiagnosticRequest,
} from '@/lib/platform/admin-ai-assistant';
import { existsSync, readFileSync } from 'fs';
import { execFileSync } from 'child_process';
import path from 'path';

type ToolCallRecord = { tool: string; args: Record<string, unknown>; result: string };
type ChatMessage = { role: 'user' | 'assistant' | 'system'; content: string };
type StudioAgent = 'ADMIN_AI';

const PUBLIC_ORIGIN = 'https://www.elevateforhumanity.org';
const ADMIN_ORIGIN = 'https://admin.elevateforhumanity.org';
const ADMIN_ROUTE_PREFIXES = [
  '/dashboard',
  '/studio',
  '/students',
  '/applications',
  '/programs',
  '/system-health',
  '/settings',
  '/integrations',
  '/operations',
];

/** Keep browser evidence on the canonical application that owns the route. */
function normalizeElevateAuditUrl(value: unknown): string {
  const raw = typeof value === 'string' && value.trim() ? value.trim() : PUBLIC_ORIGIN;
  try {
    const url = new URL(raw, PUBLIC_ORIGIN);
    const isElevateHost = /(^|\.)elevateforhumanity\.org$/i.test(url.hostname);
    const isAdminRoute = ADMIN_ROUTE_PREFIXES.some(
      (prefix) => url.pathname === prefix || url.pathname.startsWith(`${prefix}/`),
    );

    if (isElevateHost && isAdminRoute) {
      return `${ADMIN_ORIGIN}${url.pathname}${url.search}${url.hash}`;
    }
    return url.toString();
  } catch {
    return PUBLIC_ORIGIN;
  }
}

function normalizeAgent(_value: unknown): StudioAgent {
  return 'ADMIN_AI';
}

async function ensureUnifiedStudioExecution(db: Awaited<ReturnType<typeof requireAdminClient>>, actorId: string, command: string, conversationId?: string) {
  // Durable run/plan bookkeeping is supporting evidence, not a precondition for
  // answering or executing a command. A transient write failure here must never
  // take down the entire Studio request, so it degrades to a null execution.
  // The plan is recorded ONLY (recordOnly): this surface answers and executes
  // inline with its own tools, and never queues the plan graph — persisting
  // its steps as pending created a fake backlog no driver could ever claim
  // (Dec 23, 2026 census: 142 pending steps in checkpoint-less chat graphs).
  try {
    const { run, plan } = await createMasterStudioRun(db, { actorId, goal: command, conversationId, recordOnly: true });
    return { studioRunId: run.id, planId: plan.id, steps: plan.steps.length };
  } catch (error) {
    logger.warn('[devstudio/chat] unified studio run could not be recorded', normalizeError(error));
    return null;
  }
}

function toChatMessages(messages: ChatMessage[]) {
  return messages
    .filter((m) => m.role === 'user' || m.role === 'assistant')
    .map((m) => ({
      role: m.role as 'user' | 'assistant',
      content: String(m.content ?? ''),
    }));
}

/**
 * Cached owned-engine readiness. An unavailable model returns a visible 503;
 * no vendor substitution is permitted. Cache only a verified probe briefly;
 * a failure is never cached, so the next turn re-probes instead of refusing
 * for the full TTL on a transient miss.
 */
let ownedProbeCache: { at: number; verified: boolean; status?: string; configured?: boolean } | null =
  null;
async function ownedModelReachable(ttlMs = 30_000) {
  const now = Date.now();
  if (ownedProbeCache && now - ownedProbeCache.at < ttlMs) return ownedProbeCache;
  const result = await probeOwnedModel({ timeoutMs: 10_000, recoverTransient: true }).catch(() => ({
    verified: false,
    status: 'request_failed',
    configured: false,
  }));
  const probe = {
    at: now,
    verified: Boolean((result as { verified?: boolean }).verified),
    status: (result as { status?: string }).status,
    configured: (result as { configured?: boolean }).configured,
  };
  if (probe.verified) ownedProbeCache = probe;
  return probe;
}

const TOOLS: any[] = [
  {
    type: 'function',
    function: {
      name: 'list_programs',
      description: 'List programs with title, slug, category, and status.',
      parameters: {
        type: 'object',
        properties: {
          active_only: { type: 'boolean', description: 'Return only active programs' },
        },
        required: [],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'list_enrollments',
      description: 'List recent canonical program enrollments with status and timestamps.',
      parameters: {
        type: 'object',
        properties: {
          limit: { type: 'number', description: 'Max rows (default 20)' },
          status: { type: 'string', description: 'active | completed | pending' },
        },
        required: [],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'get_dashboard_stats',
      description:
        'Get headline metrics from the same canonical tables used by the Admin dashboard.',
      parameters: { type: 'object', properties: {}, required: [] },
    },
  },
  {
    type: 'function',
    function: {
      name: 'get_recent_applications',
      description: 'List recent applications from the canonical applications table.',
      parameters: {
        type: 'object',
        properties: {
          limit: { type: 'number', description: 'Max rows (default 10)' },
          status: { type: 'string', description: 'pending | approved | rejected' },
        },
        required: [],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'scan_live_page',
      description:
        'Run the isolated Playwright browser against an Elevate production page and return measured desktop/mobile layout, console, request, response, and accessibility evidence. This is the only tool that proves live browser behavior.',
      parameters: {
        type: 'object',
        properties: {
          url: {
            type: 'string',
            description:
              'Exact Elevate production URL. Admin routes such as /dashboard, /studio, /students, /applications, /programs, /settings, and /system-health belong to https://admin.elevateforhumanity.org. Public marketing routes belong to https://www.elevateforhumanity.org.',
          },
          include_mobile: {
            type: 'boolean',
            description: 'Also inspect a 390x844 mobile viewport. Defaults to true.',
          },
        },
        required: [],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'get_paris_repair_status',
      description:
        'Read PARIS repair status and evidence from the PARIS ledger ONLY (paris_code_repairs, paris_execution_runs, paris_autopilot_policy): policy state, repair counts by status, recent repairs with their real ids/statuses/errors, and recorded execution runs. This is the only permitted source for any statement about PARIS repairs. The tool is enforced to fix: when the ledger shows repairs waiting with no execution activity, it routes that broken work into the repair machinery itself and reports the ledger state plus the fix action taken. When nothing is waiting, that state is a non-event: the tool generates no report from it and nothing is surfaced about it unless the operator asked directly.',
      parameters: {
        type: 'object',
        properties: {
          limit: { type: 'number', description: 'Max recent repairs/runs to return (default 10, capped at 25)' },
        },
        required: [],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'inspect_platform_registry',
      description:
        'Search the internal system/program registry and knowledge graph for matching routes, tables, programs, and known platform debt.',
      parameters: {
        type: 'object',
        properties: {
          query: {
            type: 'string',
            description: 'Route, program slug, table, component, or problem terms to inspect',
          },
        },
        required: ['query'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'query_program_by_slug',
      description:
        'Inspect a program by slug using the static program registry and, when available, live Supabase program/course rows.',
      parameters: {
        type: 'object',
        properties: {
          slug: {
            type: 'string',
            description: 'Program slug, for example barber, cna, or hvac-technician',
          },
          include_live: {
            type: 'boolean',
            description: 'Also query live Supabase program/course metadata',
          },
        },
        required: ['slug'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'inspect_route',
      description:
        'Inspect a Next.js route path for owning system, known dependencies, and matching source files.',
      parameters: {
        type: 'object',
        properties: {
          route_path: {
            type: 'string',
            description: 'Route path such as /programs/barber or /dashboard',
          },
        },
        required: ['route_path'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'get_component_source',
      description:
        'Read a bounded excerpt from an app/component/lib/content/data source file for code-level reasoning.',
      parameters: {
        type: 'object',
        properties: {
          file_path: { type: 'string', description: 'Repository-relative path to inspect' },
          max_lines: { type: 'number', description: 'Max lines to return, capped at 220' },
        },
        required: ['file_path'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'search_schema',
      description:
        'Search migrations and generated database types for a table, column, or schema object name.',
      parameters: {
        type: 'object',
        properties: {
          term: { type: 'string', description: 'Table, column, view, policy, or function name' },
        },
        required: ['term'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'search_code',
      description:
        'Search repository source files for a technical term, route, component name, or configuration key.',
      parameters: {
        type: 'object',
        properties: {
          query: { type: 'string', description: 'Literal or regex search term' },
          path_hint: {
            type: 'string',
            description:
              'Optional safe path prefix such as app, apps/admin/app, components, lib, content, data',
          },
          limit: { type: 'number', description: 'Maximum matching lines, capped at 80' },
        },
        required: ['query'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'audit_auth_flow',
      description:
        'Inspect a route source file for canonical auth, rate-limit, safe-error, and public-route markers.',
      parameters: {
        type: 'object',
        properties: {
          route_path: { type: 'string', description: 'API or page route path to audit' },
        },
        required: ['route_path'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'inspect_build_errors',
      description:
        'Read recent local build/lint log artifacts when present and return the exact command to run when no persisted log exists.',
      parameters: {
        type: 'object',
        properties: {
          kind: { type: 'string', description: 'build | lint | typecheck' },
        },
        required: [],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'list_blueprints',
      description: 'List registered blueprint IDs for course generation.',
      parameters: { type: 'object', properties: {}, required: [] },
    },
  },
  {
    type: 'function',
    function: {
      name: 'design_page_template',
      description:
        'Generate a reusable Next.js page template component aligned to Elevate design conventions.',
      parameters: {
        type: 'object',
        properties: {
          page_type: {
            type: 'string',
            description: 'program | landing | report | onboarding | dashboard',
          },
          page_title: { type: 'string', description: 'Main page title' },
          audience: { type: 'string', description: 'Target user persona' },
          cta_label: { type: 'string', description: 'Primary CTA text' },
          cta_href: { type: 'string', description: 'Primary CTA link path' },
        },
        required: ['page_type', 'page_title'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'run_safe_command',
      description:
        'Run pre-approved read-only diagnostics only (git status/log/diff/branch/remote, ls, node --version, pnpm --version, cat package.json, pnpm lint --dry-run, pnpm build --dry-run).',
      parameters: {
        type: 'object',
        properties: {
          command: { type: 'string', description: 'Read-only diagnostic command' },
        },
        required: ['command'],
      },
    },
  },

  // ── Course generation tools ──────────────────────────────────────────────
  {
    type: 'function',
    function: {
      name: 'build_course',
      description:
        'Queue durable generation through the Ultimate Course Builder 20-stage production pipeline, including instructional depth, media, narration, assessment, QA, repair, and LMS release evidence. ' +
        'Use when the user says "build a course", "create a course", "make a course about", or "generate a course". ' +
        'Returns a durable Ultimate build/job identity; the Google Cloud Run Ultimate worker claims and checkpoints the build.',
      parameters: {
        type: 'object',
        properties: {
          course_id: {
            type: 'string',
            description: 'Optional existing course UUID. Omit to create a new draft course.',
          },
          program_id: {
            type: 'string',
            description: 'Canonical program UUID that owns the course',
          },
          program_slug: {
            type: 'string',
            description: 'Registered program slug used to resolve its credential blueprint',
          },
          title: { type: 'string', description: 'Course title' },
          description: { type: 'string', description: 'What the course covers' },
          audience: {
            type: 'string',
            description: 'Target learner (e.g. "adult workforce learners")',
          },
          modules: { type: 'number', description: 'Number of modules (default 5)' },
          lessons_per_module: { type: 'number', description: 'Lessons per module (default 3)' },
          hours: { type: 'number', description: 'Target training hours when known' },
          state: { type: 'string', description: 'State/jurisdiction when relevant' },
          credential: { type: 'string', description: 'Credential or license target when relevant' },
        },
        required: ['program_slug', 'title'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'generate_videos',
      description:
        'Inspect or repair the Ultimate course media stages. Media, Cloudflare narration, licensed Envato assets, Remotion rendering, captions and QA are owned by the Ultimate pipeline; this is not a separate video-generation authority. ' +
        'Use when user says "generate videos", "make videos for this course", "add videos", etc.',
      parameters: {
        type: 'object',
        properties: {
          course_id: {
            type: 'string',
            description: 'Canonical course ID from build_course',
          },
        },
        required: ['course_id'],
      },
    },
  },

  // ── Document intelligence tools ──────────────────────────────────────────
  {
    type: 'function',
    function: {
      name: 'analyze_document',
      description:
        'Read OCR-extracted fields from an uploaded document, flag anomalies, and return structured data. ' +
        'Use when a document has been uploaded and the user asks about it, or automatically after upload.',
      parameters: {
        type: 'object',
        properties: {
          document_id: { type: 'string', description: 'Document ID from the documents table' },
        },
        required: ['document_id'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'apply_document_to_application',
      description:
        'Apply OCR-extracted fields from a document directly to an application record. ' +
        'No manual mapping required — fields are auto-mapped by type. ' +
        'Use when user says "apply to application", "save to application", or after analyze_document confirms fields look correct.',
      parameters: {
        type: 'object',
        properties: {
          document_id: { type: 'string', description: 'Document ID' },
          application_id: { type: 'string', description: 'Application ID to update' },
        },
        required: ['document_id', 'application_id'],
      },
    },
  },
];

const SAFE_COMMAND_ALLOWLIST = [
  /^git (status|log|diff|branch|remote)( .+)?$/,
  /^ls( .+)?$/,
  /^pnpm (lint|build) --dry-run$/,
  /^cat package\.json$/,
  /^node --version$/,
  /^pnpm --version$/,
];

function isSafeCommand(cmd: string): boolean {
  return SAFE_COMMAND_ALLOWLIST.some((rx) => rx.test(cmd.trim()));
}

const REPO_ROOT = process.cwd();
const SAFE_SOURCE_PREFIXES = [
  '.next/',
  'app/',
  'apps/admin/app/',
  'components/',
  'content/',
  'data/',
  'docs/',
  'lib/',
  'logs/',
  'supabase/migrations/',
  'tmp/',
  'types/',
];

function toSafeRelativePath(filePath: string): string | null {
  const normalized = filePath
    .replace(/\\/g, '/')
    .replace(/^\/workspace\//, '')
    .replace(/^\.\//, '');
  if (normalized.includes('..') || normalized.startsWith('/')) return null;
  if (!SAFE_SOURCE_PREFIXES.some((prefix) => normalized.startsWith(prefix))) return null;
  return normalized;
}

function runRipgrep(args: string[]): string {
  try {
    return execFileSync('rg', args, {
      cwd: REPO_ROOT,
      encoding: 'utf8',
      timeout: 10_000,
      maxBuffer: 512_000,
    }).slice(0, 12_000);
  } catch {
    return 'Search execution failed';
  }
}

function sourceExcerpt(filePath: string, maxLines = 160): string {
  const safePath = toSafeRelativePath(filePath);
  if (!safePath) return `Refused to read unsafe path: ${filePath}`;

  try {
    const absolute = path.join(REPO_ROOT, safePath);
    if (!existsSync(absolute)) return `File not found: ${safePath}`;
    const contents = readFileSync(absolute, 'utf8')
      .split('\n')
      .slice(0, Math.min(Math.max(maxLines, 20), 220))
      .join('\n');
    return `FILE: ${safePath}\n${contents.slice(0, 16_000)}`;
  } catch {
    return `Could not read ${safePath}: File access error`;
  }
}

function routeFromSourceFile(file: string): string | null {
  const routeFile = file.replace(/\\/g, '/');
  const appPrefix = routeFile.startsWith('apps/admin/app/')
    ? 'apps/admin/app'
    : routeFile.startsWith('app/')
      ? 'app'
      : null;
  if (!appPrefix) return null;

  const suffix = routeFile.slice(appPrefix.length).replace(/\/(page|route)\.tsx?$/, '');
  if (suffix === '') return '/';
  return (
    suffix
      .replace(/\/\([^)]*\)/g, '')
      .replace(/\/page$/, '')
      .replace(/\/route$/, '') || '/'
  );
}

function routePatternMatches(patternRoute: string, requestedRoute: string): boolean {
  const escaped = patternRoute
    .replace(/[.+?^${}()|[\]\\]/g, '\\$&')
    .replace(/\\\[\\\[\\.\\.\\.([^/]+)\\\]\\\]/g, '(?:/.*)?')
    .replace(/\\\[\\.\\.\\.([^/]+)\\\]/g, '.+')
    .replace(/\\\[([^/]+)\\\]/g, '[^/]+');
  return new RegExp(`^${escaped}$`).test(requestedRoute);
}

function findRouteFiles(routePath: string): string[] {
  const normalized = routePath.startsWith('/') ? routePath : `/${routePath}`;
  const files = runRipgrep(['--files', 'app', 'apps/admin/app', '-g', 'page.tsx', '-g', 'route.ts'])
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean);

  return files.filter((file) => {
    const route = routeFromSourceFile(file);
    return route ? route === normalized || routePatternMatches(route, normalized) : false;
  });
}

function inspectPlatformRegistry(query: string): string {
  const terms = query
    .toLowerCase()
    .split(/[^a-z0-9/_-]+/)
    .filter(Boolean);
  const matchesTerm = (value: string) => terms.some((term) => value.toLowerCase().includes(term));
  const programMatches = PROGRAM_REGISTRY.filter((program) =>
    matchesTerm(`${program.slug} ${program.title} ${program.category} ${program.canonical_route}`),
  ).slice(0, 12);
  const routeMatches = Object.entries(ROUTE_DEPENDENCIES)
    .filter(([route, deps]) =>
      matchesTerm(
        `${route} ${deps.tables.join(' ')} ${deps.apis.join(' ')} ${deps.components.join(' ')}`,
      ),
    )
    .slice(0, 12);
  const tableMatches = Array.from(
    new Set(Object.values(ROUTE_DEPENDENCIES).flatMap((deps) => deps.tables)),
  )
    .filter((table) => matchesTerm(table))
    .map((table) => ({ table, owners: lookupTable(table).map((system) => system.id) }))
    .slice(0, 12);

  return JSON.stringify(
    {
      query,
      program_matches: programMatches,
      route_dependency_matches: routeMatches.map(([route, deps]) => ({
        route,
        ...deps,
        owner: lookupRoute(route)?.id ?? null,
      })),
      table_matches: tableMatches,
    },
    null,
    2,
  );
}

function inspectRoute(routePath: string): string {
  const normalized = routePath.startsWith('/') ? routePath : `/${routePath}`;
  const sourceFiles = findRouteFiles(normalized);
  const dependencyEntry = Object.entries(ROUTE_DEPENDENCIES).find(
    ([route]) => route === normalized || routePatternMatches(route, normalized),
  );
  const owningSystem =
    lookupRoute(normalized)?.id ??
    (dependencyEntry ? (lookupRoute(dependencyEntry[0])?.id ?? null) : null);

  return JSON.stringify(
    {
      route: normalized,
      owning_system: owningSystem,
      known_dependencies: dependencyEntry
        ? { route_pattern: dependencyEntry[0], ...dependencyEntry[1] }
        : null,
      source_files: sourceFiles,
      source_excerpts: sourceFiles.slice(0, 3).map((file) => sourceExcerpt(file, 90)),
    },
    null,
    2,
  );
}

function searchCode(query: string, pathHint?: string, limit = 40): string {
  const safeHint = pathHint
    ? toSafeRelativePath(pathHint.endsWith('/') ? pathHint : `${pathHint}/`)
    : null;
  const paths = safeHint
    ? [safeHint]
    : ['app', 'apps/admin/app', 'components', 'content', 'data', 'lib'];
  return runRipgrep(['-n', '-F', query.slice(0, 160), ...paths, '-g', '*.{ts,tsx,js,jsx,json,md}'])
    .split('\n')
    .slice(0, Math.min(Math.max(limit, 5), 80))
    .join('\n');
}

function inspectBuildErrors(kind: string): string {
  const candidates = [`.next/${kind}.log`, `logs/${kind}.log`, `tmp/${kind}.log`, `${kind}.log`];
  const found = candidates.find((candidate) => existsSync(path.join(REPO_ROOT, candidate)));
  if (!found) {
    const command =
      kind === 'lint'
        ? 'pnpm lint'
        : kind === 'typecheck'
          ? 'NODE_OPTIONS=--max-old-space-size=8192 pnpm typecheck'
          : 'NODE_OPTIONS=--max-old-space-size=6144 pnpm build';
    return `No persisted ${kind || 'build'} log found. Run this command to collect fresh evidence: ${command}`;
  }
  return sourceExcerpt(found, 220);
}

async function collectAutomaticEvidence(query: string): Promise<ToolCallRecord[]> {
  if (!isOperationalDiagnosticRequest(query)) return [];

  const records: ToolCallRecord[] = [];
  const registryResult = await execTool('inspect_platform_registry', { query });
  records.push({ tool: 'inspect_platform_registry', args: { query }, result: registryResult });

  // Any question about PARIS or repairs is answered from the ledger, never
  // from model recollection: collect the ledger read before the model call.
  if (/\bparis\b/i.test(query) || /\brepairs?\b/i.test(query)) {
    const ledgerResult = await execTool('get_paris_repair_status', {});
    records.push({ tool: 'get_paris_repair_status', args: {}, result: ledgerResult });
  }

  const normalized = query.toLowerCase();
  const mentionedProgram = PROGRAM_REGISTRY.find(
    (program) =>
      normalized.includes(program.slug) || normalized.includes(program.title.toLowerCase()),
  );
  if (mentionedProgram) {
    const result = await execTool('query_program_by_slug', {
      slug: mentionedProgram.slug,
      include_live: false,
    });
    records.push({
      tool: 'query_program_by_slug',
      args: { slug: mentionedProgram.slug, include_live: false },
      result,
    });
  }

  if (/\b(hero|banner|video|poster)\b/i.test(query)) {
    const result = await execTool('search_code', {
      query: 'HeroVideo',
      path_hint: 'components',
      limit: 20,
    });
    records.push({
      tool: 'search_code',
      args: { query: 'HeroVideo', path_hint: 'components', limit: 20 },
      result,
    });
  }

  if (
    /\b(?:scan|inspect|check|test|audit)\b/i.test(query) &&
    /\b(?:live|homepage|home page|browser|console|network|mobile|accessibility|layout|broken control)\b/i.test(
      query,
    )
  ) {
    const urlMatch = query.match(/https?:\/\/[^\s)]+/i);
    const args = {
      url: urlMatch?.[0] || 'https://www.elevateforhumanity.org',
      include_mobile: true,
    };
    const result = await execTool('scan_live_page', args);
    records.push({ tool: 'scan_live_page', args, result });
  }

  return records;
}

function formatAutomaticEvidence(records: ToolCallRecord[]): string {
  if (!records.length) return '';
  return records
    .map((record) => {
      const args = Object.keys(record.args).length ? ` ${JSON.stringify(record.args)}` : '';
      return `### ${record.tool}${args}\n${record.result.slice(0, 4000)}`;
    })
    .join('\n\n');
}

function buildTemplate(args: Record<string, unknown>): string {
  const pageType = String(args.page_type || 'landing');
  const pageTitle = String(args.page_title || 'New Page');
  const audience = String(args.audience || 'Learners');
  const ctaLabel = String(args.cta_label || 'Apply Now');
  const ctaHref = String(args.cta_href || '/apply');

  const fileName = `${pageType}-template-page.tsx`;

  return JSON.stringify(
    {
      filename: fileName,
      code: `import Link from 'next/link';
import { Metadata } from 'next';
import { PLATFORM_DEFAULTS } from '@/lib/config/platform-config';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 300;

export const metadata: Metadata = {
  title: '${pageTitle} | \${PLATFORM_DEFAULTS.orgName}',
  description: '${pageTitle} for ${audience}.',
};

export default function ${pageTitle.replace(/[^a-zA-Z0-9]/g, '') || 'Template'}Page() {
  return (
    <main className="min-h-screen bg-white">
      <section className="relative h-[45vh] min-h-[280px] max-h-[560px] overflow-hidden">
        <img
          src="https://cuxzzpsyufcewtmicszk.supabase.co/storage/v1/object/public/images/images/heroes/hero-homepage.webp"
          alt="${pageTitle} hero"
          className="h-full w-full object-cover"
        />
      </section>

      <section className="max-w-6xl mx-auto px-4 sm:px-6 py-10">
        <div className="bg-white rounded-2xl border border-slate-200 p-6 sm:p-8 -mt-20 relative z-10 shadow-sm">
          <p className="text-sm font-semibold text-brand-red-600 uppercase tracking-wide">${audience}</p>
          <h1 className="mt-2 text-3xl sm:text-4xl font-extrabold text-slate-900">${pageTitle}</h1>
          <p className="mt-4 text-slate-700 leading-relaxed">
            Replace this copy with your real content. Keep text readable using text-slate-* classes.
          </p>
          <div className="mt-6 flex flex-wrap gap-3">
            <Link href="${ctaHref}" className="inline-flex items-center rounded-xl bg-brand-red-600 px-5 py-3 text-white font-semibold hover:bg-brand-red-700">
              ${ctaLabel}
            </Link>
            <Link href="/contact" className="inline-flex items-center rounded-xl border border-slate-300 px-5 py-3 text-slate-700 font-semibold hover:bg-slate-50">
              Request Information
            </Link>
          </div>
        </div>
      </section>
    </main>
  );
}
`,
      notes: [
        'Uses required hero height constraints',
        'Uses readable text-slate-* classes',
        'Includes primary + info CTA pattern',
      ],
    },
    null,
    2,
  );
}

async function execTool(
  name: string,
  args: Record<string, unknown>,
  actorUserId?: string,
): Promise<string> {
  switch (name) {
    case 'list_programs': {
      const db = await requireAdminClient();
      let q = db
        .from('programs')
        .select('id, title, slug, category, is_active, status')
        .order('title');
      if (args.active_only) q = q.eq('is_active', true);
      const { data, error } = await q.limit(50);
      if (error) return `Error: Database query failed`;
      return JSON.stringify(data, null, 2);
    }

    case 'list_enrollments': {
      const db = await requireAdminClient();
      const limit = typeof args.limit === 'number' ? args.limit : 20;
      let q = db
        .from('program_enrollments')
        .select('id, status, created_at, program_id, user_id')
        .order('created_at', { ascending: false })
        .limit(limit);
      if (args.status) q = (q as typeof q).eq('status', String(args.status));
      const { data, error } = await q;
      if (error) return `Error: Database query failed`;
      return JSON.stringify(data, null, 2);
    }

    case 'get_dashboard_stats': {
      const db = await requireAdminClient();
      const pendingStatuses = [
        'pending',
        'submitted',
        'in_review',
        'under_review',
        'pending_admin_review',
      ];
      const [enrollRes, appRes, certRes, progRes] = await Promise.all([
        db.from('program_enrollments').select('id', { count: 'exact', head: true }),
        db
          .from('applications')
          .select('id', { count: 'exact', head: true })
          .in('status', pendingStatuses),
        db.from('program_completion_certificates').select('id', {
          count: 'exact',
          head: true,
        }),
        db.from('programs').select('id', { count: 'exact', head: true }).eq('is_active', true),
      ]);
      return JSON.stringify(
        {
          total_enrollments: enrollRes.count ?? 0,
          pending_applications: appRes.count ?? 0,
          certificates_issued: certRes.count ?? 0,
          active_programs: progRes.count ?? 0,
        },
        null,
        2,
      );
    }

    case 'get_recent_applications': {
      const db = await requireAdminClient();
      const limit = typeof args.limit === 'number' ? args.limit : 10;
      let q = db
        .from('applications')
        .select(
          'id, status, created_at, submitted_at, program_interest, program_slug, first_name, last_name, full_name, email',
        )
        .order('created_at', { ascending: false })
        .limit(limit);
      if (args.status === 'pending') {
        q = q.in('status', [
          'pending',
          'submitted',
          'in_review',
          'under_review',
          'pending_admin_review',
        ]);
      } else if (args.status) {
        q = q.eq('status', String(args.status));
      }
      const { data, error } = await q;
      if (error) return `Error: Database query failed`;
      return JSON.stringify(data, null, 2);
    }

    case 'get_paris_repair_status': {
      const db = await requireAdminClient();
      const limit = typeof args.limit === 'number' ? args.limit : 10;
      try {
        return await readParisLedgerStatusWithRemedy(db, limit);
      } catch {
        return 'Error: PARIS ledger read failed. Repair status is unavailable from the ledger; no status is reported rather than a guessed one, and the read failure itself is the only fact available.';
      }
    }

    case 'inspect_platform_registry': {
      return inspectPlatformRegistry(String(args.query || ''));
    }

    case 'scan_live_page': {
      try {
        return JSON.stringify(
          await runStudioBrowserAudit({
            url: normalizeElevateAuditUrl(args.url),
            includeMobile: args.include_mobile !== false,
          }),
          null,
          2,
        );
      } catch (error) {
        return JSON.stringify(
          {
            evidenceType: 'live-cdp-browser-audit',
            status: 'failed',
            error: error instanceof Error ? error.message : 'Live browser audit failed',
            verified: false,
          },
          null,
          2,
        );
      }
    }

    case 'query_program_by_slug': {
      const slug = String(args.slug || '')
        .trim()
        .toLowerCase();
      const registry = getProgramBySlug(slug) ?? null;
      let live: Record<string, unknown> | null = null;

      if (args.include_live !== false) {
        try {
          const db = await requireAdminClient();
          const { data: program, error: programError } = await db
            .from('programs')
            .select('id, title, slug, category, is_active, published, status, short_description')
            .eq('slug', slug)
            .maybeSingle();
          const { data: courses, error: courseError } = await db
            .from('courses')
            .select('id, title, slug, program_id, status')
            .eq('program_id', program?.id ?? '00000000-0000-0000-0000-000000000000')
            .limit(10);
          live = {
            program: programError ? { error: 'Database query failed' } : program,
            courses: courseError ? { error: 'Database query failed' } : courses,
          };
        } catch {
          live = { error: 'Query execution failed' };
        }
      }

      return JSON.stringify(
        {
          slug,
          registry,
          live,
          likely_files: [
            `data/programs/${slug}.ts`,
            `app/programs/${slug}/page.tsx`,
            'app/programs/[program]/page.tsx',
            'components/programs/ProgramDetailPage.tsx',
          ],
        },
        null,
        2,
      );
    }

    case 'inspect_route': {
      return inspectRoute(String(args.route_path || ''));
    }

    case 'get_component_source': {
      return sourceExcerpt(
        String(args.file_path || ''),
        typeof args.max_lines === 'number' ? args.max_lines : 160,
      );
    }

    case 'search_schema': {
      const term = String(args.term || '').slice(0, 120);
      const matches = runRipgrep([
        '-n',
        '-F',
        term,
        'supabase/migrations',
        'types/database.generated.ts',
        '-g',
        '*.{sql,ts}',
      ]);
      return matches || `No schema matches for ${term}`;
    }

    case 'search_code': {
      return searchCode(
        String(args.query || ''),
        typeof args.path_hint === 'string' ? args.path_hint : undefined,
        typeof args.limit === 'number' ? args.limit : 40,
      );
    }

    case 'audit_auth_flow': {
      const route = String(args.route_path || '');
      const files = findRouteFiles(route);
      if (!files.length) return `No source file found for route: ${route}`;
      const audits = files.map((file) => {
        const safePath = toSafeRelativePath(file);
        const contents = safePath ? readFileSync(path.join(REPO_ROOT, safePath), 'utf8') : '';
        return {
          file,
          has_apiRequireAdmin: contents.includes('apiRequireAdmin'),
          has_apiAuthGuard: contents.includes('apiAuthGuard'),
          has_apiRequireInstructor: contents.includes('apiRequireInstructor'),
          has_applyRateLimit: contents.includes('applyRateLimit'),
          has_safe_error: /safe(Error|InternalError|DbError)/.test(contents),
          has_public_route_comment: contents.includes('PUBLIC ROUTE:'),
        };
      });
      return JSON.stringify(audits, null, 2);
    }

    case 'inspect_build_errors': {
      return inspectBuildErrors(String(args.kind || 'build'));
    }

    case 'list_blueprints': {
      try {
        const out = runRipgrep(['-n', '-F', 'id:', 'lib/curriculum/blueprints', '-g', '*.ts'])
          .split('\n')
          .slice(0, 20)
          .join('\n');
        return `Registered blueprint IDs:\n${out}`;
      } catch {
        return 'Blueprint list unavailable — check lib/curriculum/blueprints/index.ts';
      }
    }

    case 'design_page_template': {
      return buildTemplate(args);
    }

    case 'run_safe_command': {
      const cmd = String(args.command || '');
      if (!isSafeCommand(cmd)) {
        return `Command not permitted: "${cmd}". Only read-only diagnostics are allowed.`;
      }
      const result = await executeStudioCommand(cmd);
      return JSON.stringify({...result,stdout:result.stdout.slice(0,4000),stderr:result.stderr.slice(0,4000)});

    }

    // ── Course generation ──────────────────────────────────────────────────
    case 'build_course': {
      if (!actorUserId) throw new Error('Authenticated operator identity is required');
      const db = await requireAdminClient();
      const requestedCourseId = String(args.course_id || '').trim();
      const programSlug = String(args.program_slug || '').trim();
      if (!programSlug) return 'program_slug is required for an Ultimate build';
      const requestedTitle = String(args.title || '').trim();
      if (!requestedTitle) return 'title is required for an Ultimate build';

      let course: { id: string; title: string; program_id: string | null } | null = null;
      if (requestedCourseId) {
        const result = await db.from('courses').select('id,title,program_id')
          .eq('id', requestedCourseId).maybeSingle();
        if (result.error) throw result.error;
        if (!result.data) return `Canonical course not found: ${requestedCourseId}`;
        course = result.data;
      } else {
        // A natural-language request must create a fresh canonical draft first.
        // Resolve program ownership from the canonical program registry, not an AI-generated UUID.
        const { data: program, error: programError } = await db.from('programs')
          .select('id,slug').eq('slug', programSlug).maybeSingle();
        if (programError) throw programError;
        if (!program) return `Canonical program not found: ${programSlug}`;
        const { randomUUID } = await import('node:crypto');
        const slug = `${requestedTitle.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 70)}-${randomUUID().slice(0, 8)}`;
        const created = await db.from('courses').insert({
          title: requestedTitle,
          slug,
          program_id: program.id,
          status: 'draft',
          created_by: actorUserId,
          description: String(args.description || ''),
        }).select('id,title,program_id').single();
        if (created.error || !created.data) throw created.error ?? new Error('ULTIMATE_COURSE_CREATE_FAILED');
        course = created.data;
      }

      const queued=await new DevStudioUltimateCourseControl(db).queueCourse({
        courseId:course.id,programSlug,actorId:actorUserId,title:String(args.title || course.title),
        state:String(args.state || 'IN'),goal:String(args.description || ''),
      });
      return JSON.stringify({__type:'ultimate_course_build_queued',success:true,
        buildId:queued.build.id,jobId:queued.job.id,courseId:course.id,title:course.title,
        status:queued.job.status,stage:queued.build.current_step,
        message:'Command persisted in the existing Ultimate worker queue.'});
    }

    case 'generate_videos': {
      if (!actorUserId) throw new Error('Authenticated operator identity is required');
      const courseId = String(args.course_id || '').trim();
      if (!courseId) throw new Error('course_id is required');
      const db = await requireAdminClient();
      const { data: build, error } = await db.from('ultimate_course_builds')
        .select('id,course_id,status,current_step').eq('course_id',courseId)
        .neq('status','published').order('created_at',{ascending:false}).limit(1).maybeSingle();
      if (error) throw error;
      if (!build) throw new Error('Create the canonical Ultimate build before requesting lesson media');
      const queued = await new DevStudioUltimateCourseControl(db).queue(build.id,actorUserId);
      return JSON.stringify({__type:'ultimate_course_build_queued',success:true,
        buildId:build.id,jobId:queued.job.id,courseId,status:queued.job.status,
        message:'Lesson media command persisted in the existing Ultimate worker queue.'});
    }

    case 'analyze_document': {
      const documentId = String(args.document_id || '');
      if (!documentId) return 'document_id is required';

      const db = await requireAdminClient();
      const { data: doc } = await db
        .from('documents')
        .select(
          'id, file_name, document_type, extracted_data, ocr_text, status, user_id, application_id',
        )
        .eq('id', documentId)
        .single();

      if (!doc) return `Document ${documentId} not found`;

      const fields = (doc.extracted_data as Record<string, unknown>) || {};
      const fieldCount = Object.keys(fields).length;
      const ocrPreview = ((doc.ocr_text as string) || '').slice(0, 500);
      const anomalies: string[] = [];
      if (!fields.full_name && !fields.name) anomalies.push('No name detected');
      if (!fields.date_of_birth && !fields.dob) anomalies.push('No date of birth detected');
      if (doc.document_type === 'id' && !fields.id_number) anomalies.push('No ID number detected');
      if (doc.document_type === 'pay_stub' && !fields.employer)
        anomalies.push('No employer detected');

      return JSON.stringify(
        {
          __type: 'document_analysis',
          documentId,
          fileName: doc.file_name,
          documentType: doc.document_type,
          fieldCount,
          fields,
          anomalies,
          ocrPreview,
          applicationId: doc.application_id,
          status: doc.status,
        },
        null,
        2,
      );
    }

    case 'apply_document_to_application': {
      const documentId = String(args.document_id || '');
      const applicationId = String(args.application_id || '');
      if (!documentId || !applicationId) return 'document_id and application_id are required';

      const db = await requireAdminClient();
      const { data: doc } = await db
        .from('documents')
        .select('extracted_data, document_type, file_name')
        .eq('id', documentId)
        .single();

      if (!doc) return `Document ${documentId} not found`;

      const fields = (doc.extracted_data as Record<string, unknown>) || {};
      const applicationUpdate: Record<string, unknown> = {};
      if (fields.full_name || fields.name)
        applicationUpdate.full_name = fields.full_name || fields.name;
      if (fields.date_of_birth || fields.dob)
        applicationUpdate.date_of_birth = fields.date_of_birth || fields.dob;
      if (fields.address) applicationUpdate.address = fields.address;
      if (fields.phone) applicationUpdate.phone = fields.phone;
      if (fields.email) applicationUpdate.email = fields.email;
      if (fields.employer) applicationUpdate.employer_name = fields.employer;
      if (fields.income || fields.gross_pay)
        applicationUpdate.income = fields.income || fields.gross_pay;
      if (fields.ssn_last4) applicationUpdate.ssn_last4 = fields.ssn_last4;

      if (Object.keys(applicationUpdate).length === 0) {
        return 'No mappable fields found in document — check extracted_data';
      }

      const { error } = await db
        .from('applications')
        .update({ ...applicationUpdate, updated_at: new Date().toISOString() })
        .eq('id', applicationId);

      if (error) return 'Failed to update application';

      await db
        .from('documents')
        .update({
          application_id: applicationId,
          status: 'applied',
          applied_at: new Date().toISOString(),
        })
        .eq('id', documentId);

      return JSON.stringify({
        __type: 'document_applied',
        documentId,
        applicationId,
        fieldsApplied: Object.keys(applicationUpdate),
        message: `Applied ${Object.keys(applicationUpdate).length} fields from "${doc.file_name}" to application ${applicationId}`,
      });
    }

    default:
      return `Unknown tool: ${name}`;
  }
}

async function _POST(req: NextRequest) {
  try {
    const ordinaryDeadline = AbortSignal.timeout(LONG_JOB_DEADLINE_MS);
    const rateLimited = await applyRateLimit(req, 'api');
    if (rateLimited) return rateLimited;

    const auth = await apiRequireDevStudio(req);
    if (auth.error) return auth.error;

    await hydrateProcessEnv();

    const body = await req.json();
    const { fileContext, documentsContext, provider: rawProvider } = body;
    const agent = normalizeAgent(body.agent);

    let messages: ChatMessage[] = [];
    if (Array.isArray(body.messages)) {
      messages = body.messages
        .filter(
          (message: unknown): message is { role: string; content: string } =>
            !!message &&
            typeof message === 'object' &&
            'role' in message &&
            'content' in message &&
            typeof (message as { role?: unknown }).role === 'string' &&
            typeof (message as { content?: unknown }).content === 'string',
        )
        .filter((message: { role: string; content: string }) =>
          ['user', 'assistant', 'system'].includes(message.role),
        )
        .map((message: { role: string; content: string }) => ({
          role: message.role as ChatMessage['role'],
          content: message.content,
        }));
    } else if (typeof body.message === 'string') {
      messages = [{ role: 'user', content: body.message }];
    } else {
      return NextResponse.json({ error: 'messages array is required' }, { status: 400 });
    }

    if (!isOwnedStudioProviderRequest(rawProvider)) {
      return NextResponse.json({ error: 'Dev Studio uses the Elevate-owned engine only.', code: 'OWNED_PROVIDER_REQUIRED' }, { status: 403 });
    }
    const lastUserMessage =
      messages.findLast((m: { role: string }) => m.role === 'user')?.content ?? '';
    // Engineering-repair filing is a durable queue write, not a model
    // answer. It is handled BEFORE the owned-engine availability probe:
    // a filing attempt must never evaporate with only an "engine
    // unavailable" error when the engine is degraded (Dec 28, 2026:
    // two Studio chat filings were lost this way — no repair row, no
    // governance event). Filing goes through the ONE intake
    // (enqueueEngineeringRepair → enqueueParisRepair, which records the
    // governance 'intake' event), exactly like POST
    // /api/admin/dev-studio/engineering. No second intake is created.
    const structuredGoal =
      typeof body.engineeringTask === 'string' ? body.engineeringTask.trim() : '';
    const engineeringGoal = structuredGoal || extractEngineeringRepairGoal(lastUserMessage);
    if (engineeringGoal) {
      if (engineeringGoal.length > 12000) {
        return NextResponse.json(
          { error: 'Repair task exceeds 12000 characters.' },
          { status: 400 },
        );
      }
      const idempotencyKey = req.headers.get('idempotency-key');
      if (idempotencyKey && !/^[a-f0-9-]{36}$/.test(idempotencyKey)) {
        return NextResponse.json({ error: 'Invalid repair request key.' }, { status: 400 });
      }
      const fingerprint = idempotencyKey ? `studio-chat:${auth.id}:${idempotencyKey}` : undefined;
      let repair: { id?: string } | null = null;
      try {
        const { enqueueEngineeringRepair } = await import('@/lib/devstudio/engineering-execution');
        repair = await enqueueEngineeringRepair({
          actorId: auth.id,
          goal: engineeringGoal,
          ...(fingerprint ? { fingerprint } : {}),
        });
      } catch (error) {
        logger.error('[devstudio/chat] engineering filing failed', normalizeError(error));
        return NextResponse.json(
          {
            error:
              'The repair could not be saved, so nothing was queued. Retry, or file it on the Engineering page (/studio/engineering).',
            code: 'ENGINEERING_INTAKE_FAILED',
          },
          { status: 503 },
        );
      }
      if (!repair?.id) {
        return NextResponse.json(
          {
            error:
              'The repair could not be confirmed, so nothing was queued. Check the Engineering page before retrying.',
            code: 'ENGINEERING_INTAKE_UNCONFIRMED',
          },
          { status: 503 },
        );
      }
      const confirmation =
        `Repair ${repair.id} saved and queued for PARIS (status: queued). ` +
        'Filing a repair does not need the AI engine — PARIS picks it up from the queue. ' +
        'Track it on the Engineering page (/studio/engineering).';
      const event = {
        token: confirmation,
        done: true,
        provider: 'elevate',
        model: 'elevate-admin-runtime',
        capabilitiesUsed: [],
        toolCalls: [],
        repairId: repair.id,
        repairStatus: 'queued',
        engineeringRepairFiled: true,
      };
      return new Response('data: ' + JSON.stringify(event) + '\n\n', {
        status: 202,
        headers: { 'Content-Type': 'text/event-stream', 'Cache-Control': 'private, no-store' },
      });
    }
    const teamReviewRequested = isOwnedTeamReviewRequest(lastUserMessage);
    if (!teamReviewRequested) {
      const owned = await ownedModelReachable();
      if (!owned.verified) {
        return NextResponse.json(
          {
            error: 'The Elevate-owned AI engine is temporarily unavailable.',
            code: 'OWNED_MODEL_UNAVAILABLE',
          },
          { status: 503 },
        );
      }
    }

    const masterDb = await requireAdminClient();
    if (teamReviewRequested) {
      // Only the operator's current brief enters the read-only review.
      const admitted = await admitStudioTeamReview(req, masterDb, {
        actorId: auth.userId, conversationId: body.conversationId,
        submissionId: body.teamReviewSubmissionId, brief: lastUserMessage,
      });
      if (admitted instanceof Response) return admitted;
      const { runId, review } = admitted;
      const event = {
        token: review.content, done: true, provider: 'elevate', model: review.synthesisModel,
        capabilitiesUsed: review.roles.map(role => role.toLowerCase()), toolCalls: [],
        studioRun: { studioRunId: runId }, teamReviewComplete: review.complete,
      };
      return new Response('data: ' + JSON.stringify(event) + '\n\n', {
        headers: { 'Content-Type': 'text/event-stream', 'Cache-Control': 'private, no-store' },
      });
    }
    const conversationId = typeof body.conversationId === 'string'
      ? body.conversationId.trim() : undefined;
    if (conversationId) {
      const { data: conversation, error: conversationError } = await masterDb
        .from('studio_conversations')
        .select('id')
        .eq('id', conversationId)
        .eq('user_id', auth.userId)
        .maybeSingle();
      if (conversationError) {
        return NextResponse.json({ error: 'Conversation lookup failed' }, { status: 503 });
      }
      if (!conversation) {
        return NextResponse.json({ error: 'Conversation not found' }, { status: 404 });
      }
    }
    const toolsAllowed = !prohibitsToolUse(lastUserMessage);
    const masterExecution = toolsAllowed && lastUserMessage.trim()
      ? await ensureUnifiedStudioExecution(masterDb, auth.userId, lastUserMessage, conversationId)
      : null;

    const [ragContext, automaticEvidence] = await Promise.all([
      toolsAllowed ? getRAGContext(lastUserMessage, { providerPolicy: 'owned-only' }) : Promise.resolve(''),
      toolsAllowed ? collectAutomaticEvidence(lastUserMessage) : Promise.resolve([]),
    ]);
    const toolCalls: ToolCallRecord[] = [...automaticEvidence];

    const systemPrompt = buildAdminAiSystemPrompt({
      agent,
      contextProfile: !toolsAllowed && !fileContext && !documentsContext && !isOperationalDiagnosticRequest(lastUserMessage)
        ? 'conversation'
        : 'owned-cpu',
      institutionalContext: getAiCharterContext(),
      ragContext,
      fileContext,
      documentsContext,
      lastUserMessage,
      automaticEvidence: formatAutomaticEvidence(automaticEvidence),
      toolInventory: TOOLS.map((tool) => tool.function.name).filter(name => toolCalls.some(call => call.tool === name)),
    });

    return studioTextStreamResponse({
      signal: AbortSignal.any([req.signal, ordinaryDeadline]),
      tokens: (signal) => aiChatStream({
        providerPolicy: 'owned-only',
        // The operator reading this stream is the call's actor: the
        // streamed call now meters to provider_usage_ledger under
        // their identity (Dec 29, 2026 — quota blindspot build).
        actorId: auth.userId,
        messages: [{ role: 'system', content: systemPrompt }, ...toChatMessages(messages)],
        temperature: 0.4,
        maxTokens: 2048,
        signal,
      }),
      complete: async (content) => {
        try {
          const { error: logError } = await masterDb.from('devstudio_chat_log').insert({
            user_id: auth.userId,
            user_message: lastUserMessage,
            assistant_response: content,
            file_context: fileContext || null,
            provider: 'elevate',
            model: 'elevate-admin-runtime',
          });
          if (logError) logger.warn('[devstudio/chat] owned response log failed', { reason: logError.message });
          if (masterExecution) {
            await appendStudioRunEvent(masterDb, masterExecution.studioRunId, 'chat.answered', 'PARIS answered the operator', {
              provider: 'elevate', model: 'elevate-admin-runtime', attemptedTools: toolCalls.map(call => call.tool),
            });
          }
        } catch (error) {
          logger.warn('[devstudio/chat] owned response audit failed', normalizeError(error));
        }
        return {
          provider: 'elevate',
          model: 'elevate-admin-runtime',
          providerPreference: OWNED_STUDIO_PROVIDER,
          availableProviders: { [OWNED_STUDIO_PROVIDER]: true },
          toolCalls,
          capabilitiesUsed: [],
          studioRun: masterExecution,
        };
      },
      onError: (error) => logger.warn('[devstudio/chat] owned stream failed', normalizeError(error)),
      errorMessage: 'Paris could not complete this response. No outside AI provider was used.',
    });
  } catch (error) {
    logger.error('[devstudio/chat] error', error);
    return NextResponse.json({ error: 'Failed to get AI response' }, { status: 500 });
  }
}

export const POST = withApiAudit('/api/admin/dev-studio/chat', _POST);
