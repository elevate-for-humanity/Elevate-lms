import 'server-only';

import type { SupabaseClient } from '@supabase/supabase-js';
import {
  DEFAULT_INVICTA_INTENSITY,
  DEFAULT_INVICTA_MODEL_ID,
  isInvictaIntensity,
  isInvictaModelId,
  type InvictaIntensity,
  type InvictaModelId,
} from './model-catalog';
import {
  DEFAULT_INVICTA_ENVIRONMENT,
  isInvictaEnvironmentId,
  type InvictaEnvironmentId,
} from './environments';

/**
 * Invicta customer personalization — per-customer (and per-workspace)
 * saved model/intensity/environment preferences.
 *
 * Storage is the CRM-side table public.invicta_customer_preferences
 * (migration 20261224250000), one row per customer. Every read and
 * write is scoped to the caller's own user id — this module never
 * accepts a user id from client input; routes pass the session user's
 * id, exactly like the workspace and account surfaces. Stored values
 * are re-validated against the catalogs on every read, so a value the
 * catalog no longer offers falls back to the default instead of
 * breaking job creation.
 */

export interface InvictaPreferences {
  defaultModel: InvictaModelId;
  defaultIntensity: InvictaIntensity;
  defaultEnvironment: InvictaEnvironmentId;
  favoriteModels: InvictaModelId[];
  /** Repo full name -> environment override for that workspace. */
  workspaceEnvironments: Record<string, InvictaEnvironmentId>;
}

export const DEFAULT_INVICTA_PREFERENCES: InvictaPreferences = {
  defaultModel: DEFAULT_INVICTA_MODEL_ID,
  defaultIntensity: DEFAULT_INVICTA_INTENSITY,
  defaultEnvironment: DEFAULT_INVICTA_ENVIRONMENT,
  favoriteModels: [],
  workspaceEnvironments: {},
};

type PreferenceRow = {
  default_model: string | null;
  default_intensity: string | null;
  default_environment: string | null;
  favorite_models: unknown;
  workspace_environments: unknown;
};

function sanitizeFavorites(value: unknown): InvictaModelId[] {
  if (!Array.isArray(value)) return [];
  const seen = new Set<InvictaModelId>();
  for (const entry of value) {
    if (isInvictaModelId(entry)) seen.add(entry);
  }
  return [...seen];
}

function sanitizeWorkspaceEnvironments(value: unknown): Record<string, InvictaEnvironmentId> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return {};
  const result: Record<string, InvictaEnvironmentId> = {};
  for (const [repo, env] of Object.entries(value as Record<string, unknown>)) {
    if (repo && isInvictaEnvironmentId(env)) result[repo] = env;
  }
  return result;
}

export function normalizeInvictaPreferences(row: PreferenceRow | null): InvictaPreferences {
  if (!row) return { ...DEFAULT_INVICTA_PREFERENCES };
  return {
    defaultModel: isInvictaModelId(row.default_model)
      ? row.default_model
      : DEFAULT_INVICTA_PREFERENCES.defaultModel,
    defaultIntensity: isInvictaIntensity(row.default_intensity)
      ? row.default_intensity
      : DEFAULT_INVICTA_PREFERENCES.defaultIntensity,
    defaultEnvironment: isInvictaEnvironmentId(row.default_environment)
      ? row.default_environment
      : DEFAULT_INVICTA_PREFERENCES.defaultEnvironment,
    favoriteModels: sanitizeFavorites(row.favorite_models),
    workspaceEnvironments: sanitizeWorkspaceEnvironments(row.workspace_environments),
  };
}

export async function getInvictaPreferences(
  db: SupabaseClient<any>,
  userId: string,
): Promise<InvictaPreferences> {
  const { data, error } = await db
    .from('invicta_customer_preferences')
    .select('default_model, default_intensity, default_environment, favorite_models, workspace_environments')
    .eq('user_id', userId)
    .maybeSingle();
  if (error) {
    throw new Error(`Invicta preferences could not be loaded: ${error.message}`);
  }
  return normalizeInvictaPreferences((data as PreferenceRow | null) ?? null);
}

export interface InvictaPreferencesPatch {
  defaultModel?: InvictaModelId;
  defaultIntensity?: InvictaIntensity;
  defaultEnvironment?: InvictaEnvironmentId;
  favoriteModels?: InvictaModelId[];
  workspaceEnvironments?: Record<string, InvictaEnvironmentId>;
}

/**
 * Validate an untrusted patch (route input) against the catalogs.
 * Throws an Error with a customer-safe message on the first invalid
 * value — an unknown model/intensity/environment is a 400, never a
 * silently stored string.
 */
export function validateInvictaPreferencesPatch(input: Record<string, unknown>): InvictaPreferencesPatch {
  const patch: InvictaPreferencesPatch = {};
  if (input.defaultModel !== undefined) {
    if (!isInvictaModelId(input.defaultModel)) {
      throw new Error('Unknown model. Pick one of the models in the Invicta catalog.');
    }
    patch.defaultModel = input.defaultModel;
  }
  if (input.defaultIntensity !== undefined) {
    if (!isInvictaIntensity(input.defaultIntensity)) {
      throw new Error('Unknown intensity. Pick light, standard, or deep.');
    }
    patch.defaultIntensity = input.defaultIntensity;
  }
  if (input.defaultEnvironment !== undefined) {
    if (!isInvictaEnvironmentId(input.defaultEnvironment)) {
      throw new Error('Unknown environment. Pick one of the Invicta environments.');
    }
    patch.defaultEnvironment = input.defaultEnvironment;
  }
  if (input.favoriteModels !== undefined) {
    if (!Array.isArray(input.favoriteModels)) {
      throw new Error('Favorite models must be a list of model ids.');
    }
    for (const entry of input.favoriteModels) {
      if (!isInvictaModelId(entry)) {
        throw new Error('Unknown model in favorites. Pick models from the Invicta catalog.');
      }
    }
    patch.favoriteModels = [...new Set(input.favoriteModels as InvictaModelId[])];
  }
  if (input.workspaceEnvironments !== undefined) {
    const raw = input.workspaceEnvironments;
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
      throw new Error('Workspace environments must map repository names to environment ids.');
    }
    const cleaned: Record<string, InvictaEnvironmentId> = {};
    for (const [repo, env] of Object.entries(raw as Record<string, unknown>)) {
      if (!repo || !isInvictaEnvironmentId(env)) {
        throw new Error('Unknown environment in workspace environments.');
      }
      cleaned[repo] = env;
    }
    patch.workspaceEnvironments = cleaned;
  }
  return patch;
}

export async function upsertInvictaPreferences(
  db: SupabaseClient<any>,
  userId: string,
  patch: InvictaPreferencesPatch,
): Promise<InvictaPreferences> {
  const current = await getInvictaPreferences(db, userId);
  const next: InvictaPreferences = {
    defaultModel: patch.defaultModel ?? current.defaultModel,
    defaultIntensity: patch.defaultIntensity ?? current.defaultIntensity,
    defaultEnvironment: patch.defaultEnvironment ?? current.defaultEnvironment,
    favoriteModels: patch.favoriteModels ?? current.favoriteModels,
    workspaceEnvironments: patch.workspaceEnvironments ?? current.workspaceEnvironments,
  };
  const { error } = await db.from('invicta_customer_preferences').upsert(
    {
      user_id: userId,
      default_model: next.defaultModel,
      default_intensity: next.defaultIntensity,
      default_environment: next.defaultEnvironment,
      favorite_models: next.favoriteModels,
      workspace_environments: next.workspaceEnvironments,
      updated_at: new Date().toISOString(),
    },
    { onConflict: 'user_id' },
  );
  if (error) {
    throw new Error(`Invicta preferences could not be saved: ${error.message}`);
  }
  return next;
}

/**
 * The environment a job in the given workspace should declare:
 * explicit choice > per-workspace override > the customer's default.
 * ('auto' at any level means: detect from the repo at job start.)
 */
export function resolveInvictaEnvironment(
  preferences: InvictaPreferences,
  input: { explicit?: InvictaEnvironmentId | null; repoFullName?: string | null },
): InvictaEnvironmentId {
  if (input.explicit) return input.explicit;
  if (input.repoFullName) {
    const override = preferences.workspaceEnvironments[input.repoFullName];
    if (override) return override;
  }
  return preferences.defaultEnvironment;
}
