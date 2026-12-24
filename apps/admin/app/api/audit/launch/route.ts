// Only the authenticated launch monitor may run these fixed-origin checks.
import { PLATFORM_DEFAULTS } from '@/lib/config/platform-config';

import { NextRequest, NextResponse } from 'next/server';
import { headers } from 'next/headers';
import { applyRateLimit } from '@/lib/api/withRateLimit';
import { withApiAudit } from '@/lib/audit/withApiAudit';
import { withRuntime } from '@/lib/api/withRuntime';

export const runtime = 'nodejs';
export const maxDuration = 60;

/**
 * Launch Audit Endpoint
 * Comprehensive pre-launch readiness check
 *
 * Auth: Requires x-audit-secret header
 * Mode: GET or POST with options
 */

interface AuditOptions {
  mode: 'quick' | 'full';
  maxRoutes: number;
  sample: 'top' | 'all';
}

interface Finding {
  id: string;
  severity: 'blocker' | 'warning' | 'info';
  title: string;
  detail: string;
  evidence: {
    route?: string;
    component?: string;
    file?: string;
    error?: string;
    httpStatus?: number;
    notes?: string[];
  };
  fix: {
    action: string;
    steps: string[];
    owner: 'autopilot' | 'dev' | 'ops' | 'content';
  };
}

async function _GET(request: NextRequest) {
  const rateLimited = await applyRateLimit(request, 'api');
  if (rateLimited) return rateLimited;
  return handleAudit(request, {
    mode: 'quick',
    maxRoutes: 200,
    sample: 'top',
  });
}

async function _POST(request: NextRequest) {
  const rateLimited = await applyRateLimit(request, 'api');
  if (rateLimited) return rateLimited;

  const body = await request.json().catch(() => ({}));
  const options: AuditOptions = {
    mode: body.mode || 'quick',
    maxRoutes: body.maxRoutes || 200,
    sample: body.sample || 'top',
  };
  return handleAudit(request, options);
}

async function handleAudit(request: NextRequest, options: AuditOptions) {
  const AUDIT_SECRET = process.env.AUDIT_SECRET;

  if (!AUDIT_SECRET) {
    return NextResponse.json({ error: 'Audit endpoint disabled' }, { status: 503 });
  }

  const headersList = await headers();
  const auditSecret = headersList.get('x-audit-secret');

  if (!auditSecret || auditSecret !== AUDIT_SECRET) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  try {
    const audit = await runAudit(options);
    return NextResponse.json(audit, {
      status: 200,
      headers: {
        'Content-Type': 'application/json',
        'Cache-Control': 'no-store',
      },
    });
  } catch (error) {
    return NextResponse.json(
      {
        error: 'Audit failed',
        message: 'Internal server error',
      },
      { status: 500 },
    );
  }
}

async function runAudit(options: AuditOptions) {
  const startTime = Date.now();

  // Meta information
  const meta = {
    timestamp: new Date().toISOString(),
    environment: process.env.NODE_ENV || 'production',
    appVersion: process.env.npm_package_version || '2.0.0',
    build: {
      commitSha: process.env.GIT_SHA || process.env.NEXT_PUBLIC_GIT_SHA || process.env.COMMIT_REF || 'unknown',
      buildId: process.env.BUILD_ID || 'local',
      nodeVersion: process.version,
      nextVersion: 'unknown',
    },
    request: options,
  };

  const pages = await measureNavigation(options);
  const errors = pages.filter(p=>!p.ok);
  const missingCritical = criticalPages.filter(path=>!pages.some(p=>p.path===path && p.ok));
  const home=pages.find(p=>p.path==='/');
  const checks = {
    env: await checkEnvironment(),
    routing: {status:errors.length?'fail':'pass',sample:pages,errors},
    navigation: {status:missingCritical.length?'fail':'pass',headerLinks:pages.length,missingCritical},
    brokenLinks: {status:errors.length?'fail':'pass',checked:pages.length,broken:errors,scope:'sampled internal navigation'},
    clientStability: {status:'unverified',hydrationRisks:[],runtimeErrors:[],notes:['Requires browser results for the serving revision.']},
    performance: {status:errors.length?'unverified':pages.some(p=>p.elapsedMs>3000)?'degraded':'pass',
      measurements:pages.map(({path,elapsedMs})=>({path,elapsedMs})),scope:'HTTP response headers'},
    security: {
      status:home?.hasHsts && home.hasCsp && home.hasXfo ? 'pass':'unverified',
      headers:{hasHsts:home?.hasHsts,hasCsp:home?.hasCsp,hasXfo:home?.hasXfo},
      rateLimit:{mode:process.env.REDIS_URL?'redis-configured':'unverified'},
    },
    features: {status:'unverified',notes:['Email, booking and payment require independent provider receipts.']},
  };

  // Collect findings
  const blockers: Finding[] = [];
  const warnings: Finding[] = [];

  // Analyze checks and generate findings
  analyzeChecks(checks, blockers, warnings);

  // Calculate LaunchGate score
  const launchGate = calculateLaunchGate(blockers, warnings, checks);

  // Generate summary
  const summary = generateSummary(checks, blockers, warnings);

  const executionTime = Date.now() - startTime;

  return {
    meta: {
      ...meta,
      executionTimeMs: executionTime,
    },
    launchGate,
    summary,
    blockers,
    warnings,
    checks,
  };
}

// ============================================================================══════════════════════════════════════════════════════════════════════════
// CHECK FUNCTIONS
// ============================================================================══════════════════════════════════════════════════════════════════════════

async function checkEnvironment() {
  const required = ['NEXT_PUBLIC_SUPABASE_URL', 'NEXT_PUBLIC_SUPABASE_ANON_KEY'];

  const missing = required.filter((key) => !process.env[key]);

  const notes: string[] = [];
  // Billing is QuickBooks + PayPal only (Stripe retired and erased
  // Dec 24, 2026). Report the real providers; never infer "configured"
  // from a retired provider's leftover env presence.
  if (process.env.QB_CLIENT_ID && process.env.QB_CLIENT_SECRET)
    notes.push('QuickBooks configured');
  if (process.env.PAYPAL_CLIENT_ID && process.env.PAYPAL_CLIENT_SECRET)
    notes.push('PayPal configured');
  if (process.env.SENDGRID_API_KEY) notes.push('SendGrid email configured');
  if (process.env.NEXT_PUBLIC_GA_MEASUREMENT_ID) notes.push('Google Analytics configured');
  if (process.env.NEXT_PUBLIC_FACEBOOK_PIXEL_ID) notes.push('Facebook Pixel configured');

  return {
    status: missing.length === 0 ? 'pass' : 'fail',
    required,
    missing,
    notes,
  };
}

const criticalPages=['/','/programs','/apply','/contact','/login'];
async function measureNavigation(options:AuditOptions) {
  const {headerNav}=await import('@/config/navigation');
  const origin=new URL(PLATFORM_DEFAULTS.siteUrl).origin;
  const candidates=headerNav.flatMap(group=>(group.items ?? []).map(item=>item.href))
    .filter((href):href is string=>typeof href==='string' && /^\/[a-zA-Z0-9_/-]+$/.test(href) &&
      !href.startsWith('//') && !/^\/(api|auth|logout|signout)(\/|$)/.test(href));
  const cap=Math.min(options.mode==='full'?24:10,Math.max(5,Number(options.maxRoutes)||5));
  const paths=[...new Set([...criticalPages,...candidates])].slice(0,cap);
  async function measure(path:string) {
    const start=Date.now();
    try {
      const target=new URL(path,origin);
      if(target.origin!==origin) throw new Error('Invalid origin');
      const response=await fetch(target,{redirect:'manual',cache:'no-store',signal:AbortSignal.timeout(4000)});
      const elapsedMs=Date.now()-start;
      await response.body?.cancel();
      return {path,elapsedMs,httpStatus:response.status,ok:response.ok && response.headers.get('content-type')?.includes('text/html')===true,
        hasHsts:response.headers.has('strict-transport-security'),hasCsp:response.headers.has('content-security-policy'),
        hasXfo:response.headers.has('x-frame-options')};
    } catch {
      return {path,elapsedMs:Date.now()-start,httpStatus:null,ok:false,hasHsts:null,hasCsp:null,hasXfo:null};
    }
  }
  const pages:Awaited<ReturnType<typeof measure>>[]=[];
  for(let i=0;i<paths.length;i+=4) pages.push(...await Promise.all(paths.slice(i,i+4).map(measure)));
  return pages;
}

function analyzeChecks(checks: any, blockers: Finding[], warnings: Finding[]) {
  // Environment check
  if (checks.env.missing.length > 0) {
    blockers.push({
      id: 'env-missing-required',
      severity: 'blocker',
      title: 'Missing Required Environment Variables',
      detail: `${checks.env.missing.length} required environment variables are missing`,
      evidence: {
        notes: checks.env.missing,
      },
      fix: {
        action: 'Add missing environment variables',
        steps: checks.env.missing.map((key: string) => `Set ${key} in the Google Secret Manager bindings`),
        owner: 'ops',
      },
    });
  }

  // Client stability check
  for (const [name,check] of Object.entries(checks) as [string,{status:string}][]) {
    if (name==='env' || check.status==='pass') continue;
    blockers.push({id:name,severity:'blocker',title:`${name} is ${check.status}`,
      detail:'A passing measurement for this release is required.',evidence:{component:name},
      fix:{owner:'ops',action:'Verify the deployed revision',steps:[`Inspect ${name} checks and repeat acceptance.`]}});
  }
}

function calculateLaunchGate(blockers: Finding[], warnings: Finding[], checks: any) {
  let score = 100;

  // Deduct points
  score -= blockers.length * 15;
  score -= warnings.length * 5;
  score = Math.max(0, score);

  // Determine grade
  let grade: 'A' | 'B' | 'C' | 'D' | 'F';
  if (score >= 90) grade = 'A';
  else if (score >= 80) grade = 'B';
  else if (score >= 70) grade = 'C';
  else if (score >= 60) grade = 'D';
  else grade = 'F';

  // Determine readiness
  const ready =
    blockers.length === 0 &&
    Object.values(checks).every((check:any)=>check.status==='pass');

  return {
    ready,
    score,
    grade,
    blockerCount: blockers.length,
    warningCount: warnings.length,
  };
}

function generateSummary(checks: any, blockers: Finding[], warnings: Finding[]) {
  const highlights: string[] = [];
  const topRisks: string[] = [];

  // Highlights
  if (checks.navigation.headerLinks > 50) {
    highlights.push(`${checks.navigation.headerLinks} navigation links sampled`);
  }
  if (checks.clientStability.status === 'pass') {
    highlights.push('All hydration issues resolved');
  }
  if (checks.env.status === 'pass') {
    highlights.push('All required environment variables configured');
  }
  if (checks.security.headers.hasCsp) {
    highlights.push('Security headers configured');
  }

  // Top risks
  blockers.forEach((b) => topRisks.push(b.title));
  warnings.slice(0, 3).forEach((w) => topRisks.push(w.title));

  return {
    highlights,
    topRisks,
  };
}
export const GET = withRuntime(withApiAudit('/api/audit/launch', _GET));
export const POST = withRuntime(withApiAudit('/api/audit/launch', _POST));
