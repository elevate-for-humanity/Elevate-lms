import 'server-only';

import { randomBytes } from 'node:crypto';
import type { SupabaseClient } from '@supabase/supabase-js';
import { logger } from '@/lib/logger';
import type { ConnectionProvider } from '@/lib/connections/types';

/**
 * Invicta auto-provisioning — strict isolation (Elizabeth Greene,
 * Dec 24, 2026).
 *
 * When a customer subscribes (or starts the trial), the system builds
 * out THEIR OWN GitHub repository and THEIR OWN Supabase project inside
 * the accounts THEY connected during onboarding. Elevate never hosts
 * customer code or artifacts: this module records only CRM pointers
 * (repo full name / URL, project ref / name) in
 * public.invicta_customer_workspaces plus one ledger row per step in
 * public.invicta_provisioning_events.
 *
 * Credentials come ONLY from the platform's existing connected-accounts
 * system (lib/connections/): the customer's OAuth grant is registered
 * in public.user_external_connections and the token itself lives in the
 * platform_secrets vault; lib/connections/service.ts
 * (getConnectionCredentialForUser) resolves it in memory. This module
 * never stores, logs, or persists a token.
 *
 * The ONLY manual step in the whole flow is the customer's own
 * authorization click connecting GitHub / Supabase. Until a provider is
 * connected its step is skipped (recorded, not faked) and the workspace
 * stays 'pending_connection'; a later ensure call — the next
 * subscription event, trial start, or studio visit — picks up exactly
 * where it left off.
 *
 * Failure contract: provisioning is best-effort and RECORDED. A failed
 * external call writes a 'failed' event, sets last_error / status
 * 'error' on the workspace, and NEVER throws into fulfillment — a paid
 * subscription activation must not roll back because GitHub is down.
 */

export const INVICTA_WORKSPACE_REPO_NAME = 'invicta-workspace';
export const INVICTA_WORKSPACE_PROJECT_NAME = 'invicta-workspace';
/** Supabase Management API region for a newly created customer project. */
export const INVICTA_SUPABASE_PROJECT_REGION = 'us-east-1';

export type InvictaProvisioningTrigger = 'subscription' | 'trial' | 'connection';
export type InvictaWorkspaceStatus = 'pending_connection' | 'provisioning' | 'ready' | 'error';

export interface InvictaCustomerWorkspace {
  id: string;
  user_id: string;
  status: InvictaWorkspaceStatus;
  github_connected: boolean;
  github_repo_full_name: string | null;
  github_repo_url: string | null;
  supabase_connected: boolean;
  supabase_project_ref: string | null;
  supabase_project_name: string | null;
  last_error: string | null;
  created_at: string;
  updated_at: string;
}

/** The customer's resolved credential for one provider. In-memory only. */
export interface CustomerCredential {
  token: string;
  /** GitHub: the user's account id. Supabase: the organization id. */
  externalAccountId: string;
  externalAccountLogin: string | null;
}

/**
 * The typed seam between the orchestrator and the customer's connected
 * accounts. The production implementation (below) binds to
 * lib/connections/ + the providers' public APIs; tests inject a fake.
 * `getCredential` returns null when the customer has not connected that
 * provider (or revoked it) — that is a normal state, not an error.
 */
export interface CustomerConnectionsProvider {
  getCredential(
    userId: string,
    provider: ConnectionProvider,
  ): Promise<CustomerCredential | null>;
  createGitHubRepository(
    credential: CustomerCredential,
    repoName: string,
  ): Promise<{ fullName: string; url: string }>;
  createSupabaseProject(
    credential: CustomerCredential,
    projectName: string,
  ): Promise<{ ref: string; name: string }>;
}

export interface EnsureInvictaWorkspaceDeps {
  connections?: CustomerConnectionsProvider;
  fetchFn?: typeof fetch;
}

// ─── Production CustomerConnections provider ────────────────────────────────
// Bound lazily to lib/connections/service so importing this module (e.g.
// from fulfillment, which unit tests exercise with fakes) never drags the
// admin-client / vault wiring in until provisioning actually runs.

function isNotConnectedError(cause: unknown): boolean {
  const code = (cause as { code?: unknown })?.code;
  return code === 'CONNECTION_NOT_FOUND' || code === 'CONNECTION_REVOKED';
}

async function productionConnections(fetchFn: typeof fetch): Promise<CustomerConnectionsProvider> {
  const { getConnectionCredentialForUser } = await import('@/lib/connections/service');
  return {
    async getCredential(userId, provider) {
      try {
        const credential = await getConnectionCredentialForUser({ userId, provider });
        return {
          token: credential.token,
          externalAccountId: credential.externalAccountId,
          externalAccountLogin: credential.externalAccountLogin,
        };
      } catch (cause) {
        if (isNotConnectedError(cause)) return null;
        throw cause;
      }
    },

    async createGitHubRepository(credential, repoName) {
      const headers = {
        Authorization: `Bearer ${credential.token}`,
        Accept: 'application/vnd.github+json',
        'Content-Type': 'application/json',
        'X-GitHub-Api-Version': '2022-11-28',
      };
      const created = await fetchFn('https://api.github.com/user/repos', {
        method: 'POST',
        headers,
        body: JSON.stringify({
          name: repoName,
          description: 'Invicta workspace — provisioned by Elevate for Humanity',
          private: true,
          auto_init: true,
        }),
      });
      if (created.ok) {
        const body = (await created.json()) as { full_name?: string; html_url?: string };
        if (body.full_name && body.html_url) return { fullName: body.full_name, url: body.html_url };
        throw new Error('GitHub repository creation returned no repository identity.');
      }
      // 422 = the name is already taken in the customer's account. If it
      // is OUR repo from an earlier attempt whose response was lost,
      // adopt it — that is what makes the step idempotent end-to-end.
      if (created.status === 422 && credential.externalAccountLogin) {
        const existing = await fetchFn(
          `https://api.github.com/repos/${credential.externalAccountLogin}/${repoName}`,
          { method: 'GET', headers },
        );
        if (existing.ok) {
          const body = (await existing.json()) as { full_name?: string; html_url?: string };
          if (body.full_name && body.html_url) {
            return { fullName: body.full_name, url: body.html_url };
          }
        }
      }
      throw new Error(`GitHub repository creation failed (HTTP ${created.status}).`);
    },

    async createSupabaseProject(credential, projectName) {
      const headers = {
        Authorization: `Bearer ${credential.token}`,
        Accept: 'application/json',
        'Content-Type': 'application/json',
      };
      // Adopt-first: a project with our name in the customer's
      // organization (their connection identity IS their first org —
      // see resolveIdentity in lib/connections/oauth.ts) means an
      // earlier attempt already created it.
      const list = await fetchFn('https://api.supabase.com/v1/projects', {
        method: 'GET',
        headers,
      });
      if (list.ok) {
        const projects = (await list.json()) as Array<{
          id?: string;
          ref?: string;
          name?: string;
          organization_id?: string;
        }>;
        const mine = projects.find(
          (p) => p.name === projectName && p.organization_id === credential.externalAccountId,
        );
        const ref = mine?.ref ?? mine?.id;
        if (mine && ref) return { ref, name: mine.name ?? projectName };
      }
      // The database password is generated in memory for the create call
      // and is NEVER stored or logged by Elevate — the customer owns the
      // project and can rotate it from their Supabase dashboard.
      const dbPass = randomBytes(24).toString('base64url');
      const created = await fetchFn('https://api.supabase.com/v1/projects', {
        method: 'POST',
        headers,
        body: JSON.stringify({
          name: projectName,
          organization_id: credential.externalAccountId,
          db_pass: dbPass,
          region: INVICTA_SUPABASE_PROJECT_REGION,
        }),
      });
      if (!created.ok) {
        throw new Error(`Supabase project creation failed (HTTP ${created.status}).`);
      }
      const body = (await created.json()) as { id?: string; ref?: string; name?: string };
      const ref = body.ref ?? body.id;
      if (!ref) throw new Error('Supabase project creation returned no project ref.');
      return { ref, name: body.name ?? projectName };
    },
  };
}

// ─── Ledger ─────────────────────────────────────────────────────────────────

async function recordProvisioningEvent(
  db: SupabaseClient<any>,
  input: {
    userId: string;
    workspaceId: string | null;
    step: string;
    status: 'started' | 'succeeded' | 'failed' | 'skipped';
    detail?: Record<string, unknown>;
    idempotencyKey: string;
  },
): Promise<void> {
  // The ledger is the record, but writing it must never break the flow:
  // a duplicate key (replay) or a transient write error is swallowed.
  try {
    const { data: existing } = await db
      .from('invicta_provisioning_events')
      .select('id')
      .eq('idempotency_key', input.idempotencyKey)
      .maybeSingle();
    if (existing?.id) return;
    await db.from('invicta_provisioning_events').insert({
      user_id: input.userId,
      workspace_id: input.workspaceId,
      step: input.step,
      status: input.status,
      detail: input.detail ?? {},
      idempotency_key: input.idempotencyKey,
    });
  } catch {
    // best-effort by design
  }
}

// ─── Reads ──────────────────────────────────────────────────────────────────

export async function getInvictaWorkspace(
  db: SupabaseClient<any>,
  userId: string,
): Promise<InvictaCustomerWorkspace | null> {
  const { data } = await db
    .from('invicta_customer_workspaces')
    .select('*')
    .eq('user_id', userId)
    .maybeSingle();
  return (data as InvictaCustomerWorkspace | null) ?? null;
}

async function ensureWorkspaceRow(
  db: SupabaseClient<any>,
  userId: string,
): Promise<{ workspace: InvictaCustomerWorkspace; created: boolean }> {
  const existing = await getInvictaWorkspace(db, userId);
  if (existing) return { workspace: existing, created: false };
  const { data, error } = await db
    .from('invicta_customer_workspaces')
    .insert({
      user_id: userId,
      status: 'pending_connection',
      github_connected: false,
      github_repo_full_name: null,
      github_repo_url: null,
      supabase_connected: false,
      supabase_project_ref: null,
      supabase_project_name: null,
      last_error: null,
    })
    .select('*')
    .maybeSingle();
  if (!error && data) return { workspace: data as InvictaCustomerWorkspace, created: true };
  // Lost a race with a concurrent ensure: the unique user_id means the
  // row exists now — read it back instead of failing.
  const raced = await getInvictaWorkspace(db, userId);
  if (raced) return { workspace: raced, created: false };
  throw new Error(`Invicta workspace could not be created: ${error?.message ?? 'unknown error'}`);
}

// ─── Orchestrator ───────────────────────────────────────────────────────────

/**
 * Create the customer's workspace row if absent and advance every step
 * that can advance. Safe to call on every subscription activation and
 * trial start: already-provisioned steps are never repeated, missing
 * connections are recorded as skips, and external failures are recorded
 * as failed events + last_error. Never throws.
 */
export async function ensureInvictaWorkspace(
  db: SupabaseClient<any>,
  userId: string,
  trigger: InvictaProvisioningTrigger,
  deps: EnsureInvictaWorkspaceDeps = {},
): Promise<InvictaCustomerWorkspace | null> {
  try {
    const connections = deps.connections ?? (await productionConnections(deps.fetchFn ?? fetch));
    const { workspace, created } = await ensureWorkspaceRow(db, userId);
    if (created) {
      await recordProvisioningEvent(db, {
        userId,
        workspaceId: workspace.id,
        step: 'workspace',
        status: 'succeeded',
        detail: { trigger },
        idempotencyKey: `invicta-provision:${userId}:workspace:created`,
      });
    }

    const patch: Partial<InvictaCustomerWorkspace> = {};
    let stepFailed = false;
    let lastError: string | null = null;

    // ── Step 1: the customer's own GitHub repository ──
    if (workspace.github_repo_full_name) {
      patch.github_connected = true;
      await recordProvisioningEvent(db, {
        userId,
        workspaceId: workspace.id,
        step: 'github_repository',
        status: 'skipped',
        detail: { reason: 'already_provisioned', repo: workspace.github_repo_full_name },
        idempotencyKey: `invicta-provision:${userId}:github_repository:skipped:already_provisioned`,
      });
    } else {
      try {
        const credential = await connections.getCredential(userId, 'github');
        if (!credential) {
          patch.github_connected = false;
          await recordProvisioningEvent(db, {
            userId,
            workspaceId: workspace.id,
            step: 'github_repository',
            status: 'skipped',
            detail: { reason: 'github_not_connected', trigger },
            idempotencyKey: `invicta-provision:${userId}:github_repository:skipped:not_connected`,
          });
        } else {
          patch.github_connected = true;
          const repo = await connections.createGitHubRepository(
            credential,
            INVICTA_WORKSPACE_REPO_NAME,
          );
          patch.github_repo_full_name = repo.fullName;
          patch.github_repo_url = repo.url;
          await recordProvisioningEvent(db, {
            userId,
            workspaceId: workspace.id,
            step: 'github_repository',
            status: 'succeeded',
            detail: { repo_full_name: repo.fullName, repo_url: repo.url, trigger },
            idempotencyKey: `invicta-provision:${userId}:github_repository:succeeded`,
          });
        }
      } catch (cause) {
        stepFailed = true;
        lastError = cause instanceof Error ? cause.message : String(cause);
        await recordProvisioningEvent(db, {
          userId,
          workspaceId: workspace.id,
          step: 'github_repository',
          status: 'failed',
          detail: { error: lastError, trigger },
          idempotencyKey: `invicta-provision:${userId}:github_repository:failed`,
        });
      }
    }

    // ── Step 2: the customer's own Supabase project ──
    if (workspace.supabase_project_ref) {
      patch.supabase_connected = true;
      await recordProvisioningEvent(db, {
        userId,
        workspaceId: workspace.id,
        step: 'supabase_project',
        status: 'skipped',
        detail: { reason: 'already_provisioned', project_ref: workspace.supabase_project_ref },
        idempotencyKey: `invicta-provision:${userId}:supabase_project:skipped:already_provisioned`,
      });
    } else {
      try {
        const credential = await connections.getCredential(userId, 'supabase');
        if (!credential) {
          patch.supabase_connected = false;
          await recordProvisioningEvent(db, {
            userId,
            workspaceId: workspace.id,
            step: 'supabase_project',
            status: 'skipped',
            detail: { reason: 'supabase_not_connected', trigger },
            idempotencyKey: `invicta-provision:${userId}:supabase_project:skipped:not_connected`,
          });
        } else {
          patch.supabase_connected = true;
          const project = await connections.createSupabaseProject(
            credential,
            INVICTA_WORKSPACE_PROJECT_NAME,
          );
          patch.supabase_project_ref = project.ref;
          patch.supabase_project_name = project.name;
          await recordProvisioningEvent(db, {
            userId,
            workspaceId: workspace.id,
            step: 'supabase_project',
            status: 'succeeded',
            detail: { project_ref: project.ref, project_name: project.name, trigger },
            idempotencyKey: `invicta-provision:${userId}:supabase_project:succeeded`,
          });
        }
      } catch (cause) {
        stepFailed = true;
        lastError = cause instanceof Error ? cause.message : String(cause);
        await recordProvisioningEvent(db, {
          userId,
          workspaceId: workspace.id,
          step: 'supabase_project',
          status: 'failed',
          detail: { error: lastError, trigger },
          idempotencyKey: `invicta-provision:${userId}:supabase_project:failed`,
        });
      }
    }

    const repoDone = Boolean(patch.github_repo_full_name ?? workspace.github_repo_full_name);
    const projectDone = Boolean(patch.supabase_project_ref ?? workspace.supabase_project_ref);
    const status: InvictaWorkspaceStatus = stepFailed
      ? 'error'
      : repoDone && projectDone
        ? 'ready'
        : 'pending_connection';

    const { data: updated } = await db
      .from('invicta_customer_workspaces')
      .update({
        ...patch,
        status,
        last_error: stepFailed ? lastError : workspace.last_error,
        updated_at: new Date().toISOString(),
      })
      .eq('id', workspace.id)
      .select('*')
      .maybeSingle();
    return (updated as InvictaCustomerWorkspace | null) ?? (await getInvictaWorkspace(db, userId));
  } catch (cause) {
    // Provisioning must never throw into fulfillment / trial start.
    logger.error('[invicta/provisioning] ensure failed', cause, { userId, trigger });
    return null;
  }
}
