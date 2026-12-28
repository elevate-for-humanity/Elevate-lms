import 'server-only';

import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';
import type { SupabaseClient } from '@supabase/supabase-js';

/**
 * Invicta customer credential vault (Dec 27, 2026) — the customer's
 * own logins and keys, held sealed for them.
 *
 * Payloads are AES-256-GCM envelopes in the platform's established
 * shape (lib/tax-software/security/encryption.ts): `v1.iv.tag.data`,
 * with the AAD bound to the vault purpose + the owning customer +
 * the item, so an envelope cannot be replayed across customers or
 * across purposes. Plaintext is never stored and never returned by
 * the list API; it leaves the vault only through revealVaultItem
 * (the owning customer, ledgered) or recordVaultUse (a future agent
 * use, ledgered) — both write invicta_customer_vault_events.
 *
 * Key material, in resolution order:
 *   invicta-vault-v1   — INVICTA_VAULT_ENCRYPTION_KEY env (a
 *                        dedicated 32-byte hex key; the owner setup
 *                        item that gives the vault its own key).
 *   platform-shared-v1 — the platform's existing AES key material
 *                        (TAX_DATA_ENCRYPTION_KEY / SSN_ENCRYPTION_KEY
 *                        env, or platform_secrets via
 *                        get_platform_secret). The purpose-bound AAD
 *                        keeps vault envelopes cryptographically
 *                        separate from every other use of that key.
 * Each row records its key_id, so introducing the dedicated key
 * never invalidates items sealed under the shared one.
 *
 * Every read and write is scoped to the owning customer's id from
 * the verified session — never from client input.
 */

export type InvictaVaultKind = 'login' | 'api_key' | 'note';

export const INVICTA_VAULT_KINDS: InvictaVaultKind[] = ['login', 'api_key', 'note'];

export interface InvictaVaultItem {
  id: string;
  label: string;
  kind: InvictaVaultKind;
  usernameHint: string | null;
  lastUsedAt: string | null;
  created_at: string;
  updated_at: string;
}

export interface InvictaVaultPayload {
  username?: string;
  secret: string;
  note?: string;
}

export const VAULT_KEY_DEDICATED = 'invicta-vault-v1';
export const VAULT_KEY_SHARED = 'platform-shared-v1';

const MAX_LABEL_LENGTH = 120;
const MAX_SECRET_LENGTH = 4096;
const MAX_USERNAME_LENGTH = 320;

function isHexKey(value: unknown): value is string {
  return typeof value === 'string' && /^([a-f0-9]{2}){32}$/i.test(value);
}

async function resolveVaultKey(
  db: SupabaseClient<any>,
  keyId: string,
): Promise<Buffer | null> {
  if (keyId === VAULT_KEY_DEDICATED) {
    const dedicated = process.env.INVICTA_VAULT_ENCRYPTION_KEY;
    return isHexKey(dedicated) ? Buffer.from(dedicated, 'hex') : null;
  }
  if (keyId === VAULT_KEY_SHARED) {
    const fromEnv = process.env.TAX_DATA_ENCRYPTION_KEY ?? process.env.SSN_ENCRYPTION_KEY;
    if (isHexKey(fromEnv)) return Buffer.from(fromEnv, 'hex');
    const { data, error } = await db.rpc('get_platform_secret', { p_key: 'SSN_ENCRYPTION_KEY' });
    if (error || !isHexKey(data)) return null;
    return Buffer.from(data as string, 'hex');
  }
  return null;
}

/** The key a NEW item seals under: dedicated when configured, else the shared platform key. */
async function currentVaultKeyId(db: SupabaseClient<any>): Promise<string | null> {
  if (await resolveVaultKey(db, VAULT_KEY_DEDICATED)) return VAULT_KEY_DEDICATED;
  if (await resolveVaultKey(db, VAULT_KEY_SHARED)) return VAULT_KEY_SHARED;
  return null;
}

function vaultContext(userId: string, itemId: string): Buffer {
  return Buffer.from(JSON.stringify({ purpose: 'invicta-customer-vault-v1', userId, itemId }));
}

export function sealVaultEnvelope(
  key: Buffer,
  userId: string,
  itemId: string,
  payload: InvictaVaultPayload,
): string {
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', key, iv);
  cipher.setAAD(vaultContext(userId, itemId));
  const encrypted = Buffer.concat([cipher.update(JSON.stringify(payload), 'utf8'), cipher.final()]);
  return [
    'v1',
    iv.toString('base64url'),
    cipher.getAuthTag().toString('base64url'),
    encrypted.toString('base64url'),
  ].join('.');
}

export function openVaultEnvelope(
  key: Buffer,
  userId: string,
  itemId: string,
  envelope: string,
): InvictaVaultPayload {
  const [version, iv, tag, encrypted, ...rest] = envelope.split('.');
  if (version !== 'v1' || rest.length || !iv || !tag || !encrypted) {
    throw new Error('Invalid vault envelope');
  }
  const decipher = createDecipheriv('aes-256-gcm', key, Buffer.from(iv, 'base64url'));
  decipher.setAAD(vaultContext(userId, itemId));
  decipher.setAuthTag(Buffer.from(tag, 'base64url'));
  const parsed = JSON.parse(
    Buffer.concat([decipher.update(Buffer.from(encrypted, 'base64url')), decipher.final()]).toString('utf8'),
  ) as InvictaVaultPayload;
  if (!parsed || typeof parsed.secret !== 'string') {
    throw new Error('Invalid vault payload');
  }
  return parsed;
}

const ITEM_COLUMNS = 'id, label, kind, username_hint, last_used_at, created_at, updated_at';

type VaultRow = {
  id: string;
  label: string;
  kind: string;
  username_hint: string | null;
  sealed_payload?: string;
  key_id?: string;
  last_used_at: string | null;
  created_at: string;
  updated_at: string;
};

function normalizeItem(row: VaultRow): InvictaVaultItem {
  return {
    id: row.id,
    label: row.label,
    kind: (INVICTA_VAULT_KINDS as string[]).includes(row.kind)
      ? (row.kind as InvictaVaultKind)
      : 'note',
    usernameHint: row.username_hint,
    lastUsedAt: row.last_used_at,
    created_at: row.created_at,
    updated_at: row.updated_at,
  };
}

export function isInvictaVaultKind(value: unknown): value is InvictaVaultKind {
  return typeof value === 'string' && (INVICTA_VAULT_KINDS as string[]).includes(value);
}

export interface InvictaVaultInput {
  label: string;
  kind: InvictaVaultKind;
  payload: InvictaVaultPayload;
}

/** Validate untrusted vault input (route). Throws a customer-safe Error. */
export function validateInvictaVaultInput(input: Record<string, unknown>): InvictaVaultInput {
  const label = typeof input.label === 'string' ? input.label.trim() : '';
  if (!label) throw new Error('A vault item needs a label.');
  if (label.length > MAX_LABEL_LENGTH) {
    throw new Error(`Vault label is too long (max ${MAX_LABEL_LENGTH} characters).`);
  }
  if (!isInvictaVaultKind(input.kind)) {
    throw new Error('Vault kind must be login, api_key, or note.');
  }
  const secret = typeof input.secret === 'string' ? input.secret : '';
  if (!secret) throw new Error('A vault item needs the secret it holds.');
  if (secret.length > MAX_SECRET_LENGTH) {
    throw new Error(`That secret is too long to hold (max ${MAX_SECRET_LENGTH} characters).`);
  }
  const username = typeof input.username === 'string' ? input.username.trim() : '';
  if (username.length > MAX_USERNAME_LENGTH) {
    throw new Error('Username is too long.');
  }
  const note = typeof input.note === 'string' ? input.note.slice(0, 2000) : '';
  return {
    label,
    kind: input.kind,
    payload: { ...(username ? { username } : {}), secret, ...(note ? { note } : {}) },
  };
}

async function recordVaultEvent(
  db: SupabaseClient<any>,
  userId: string,
  itemId: string | null,
  event: 'created' | 'revealed' | 'used' | 'deleted',
  actor: string,
): Promise<void> {
  const { error } = await db.from('invicta_customer_vault_events').insert({
    user_id: userId,
    item_id: itemId,
    event,
    actor,
  });
  if (error) {
    throw new Error(`Invicta vault event could not be recorded: ${error.message}`);
  }
}

export async function listInvictaVaultItems(
  db: SupabaseClient<any>,
  userId: string,
): Promise<InvictaVaultItem[]> {
  const { data, error } = await db
    .from('invicta_customer_vault_items')
    .select(ITEM_COLUMNS)
    .eq('user_id', userId)
    .order('created_at', { ascending: false })
    .limit(200);
  if (error) {
    throw new Error(`Invicta vault could not be loaded: ${error.message}`);
  }
  return ((data ?? []) as VaultRow[]).map(normalizeItem);
}

export async function createInvictaVaultItem(
  db: SupabaseClient<any>,
  userId: string,
  input: InvictaVaultInput,
): Promise<InvictaVaultItem> {
  const keyId = await currentVaultKeyId(db);
  if (!keyId) {
    throw new Error('VAULT_KEY_NOT_CONFIGURED');
  }
  const key = await resolveVaultKey(db, keyId);
  if (!key) throw new Error('VAULT_KEY_NOT_CONFIGURED');

  // The item id is generated before the insert so the AAD can bind
  // to it; the seal and the insert are one logical step.
  const itemId = crypto.randomUUID();
  const sealed = sealVaultEnvelope(key, userId, itemId, input.payload);
  const { data, error } = await db
    .from('invicta_customer_vault_items')
    .insert({
      id: itemId,
      user_id: userId,
      label: input.label,
      kind: input.kind,
      username_hint: input.payload.username ?? null,
      sealed_payload: sealed,
      key_id: keyId,
    })
    .select(ITEM_COLUMNS)
    .single();
  if (error || !data) {
    throw new Error(`Invicta vault item could not be saved: ${error?.message ?? 'unknown error'}`);
  }
  const item = normalizeItem(data as VaultRow);
  await recordVaultEvent(db, userId, item.id, 'created', 'customer');
  return item;
}

async function loadSealedItem(
  db: SupabaseClient<any>,
  userId: string,
  itemId: string,
): Promise<VaultRow | null> {
  const { data, error } = await db
    .from('invicta_customer_vault_items')
    .select(`${ITEM_COLUMNS}, sealed_payload, key_id`)
    .eq('id', itemId)
    .eq('user_id', userId)
    .maybeSingle();
  if (error) {
    throw new Error(`Invicta vault item could not be loaded: ${error.message}`);
  }
  return (data as VaultRow | null) ?? null;
}

/**
 * The owning customer reveals their own secret. Ledgered as
 * 'revealed' and stamps last_used_at — a reveal is a use.
 */
export async function revealInvictaVaultItem(
  db: SupabaseClient<any>,
  userId: string,
  itemId: string,
): Promise<{ item: InvictaVaultItem; payload: InvictaVaultPayload } | null> {
  const row = await loadSealedItem(db, userId, itemId);
  if (!row || !row.sealed_payload || !row.key_id) return null;
  const key = await resolveVaultKey(db, row.key_id);
  if (!key) throw new Error('VAULT_KEY_NOT_CONFIGURED');
  const payload = openVaultEnvelope(key, userId, itemId, row.sealed_payload);
  await db
    .from('invicta_customer_vault_items')
    .update({ last_used_at: new Date().toISOString() })
    .eq('id', itemId)
    .eq('user_id', userId);
  await recordVaultEvent(db, userId, itemId, 'revealed', 'customer');
  return { item: normalizeItem(row), payload };
}

/**
 * The agent-use door, for the surfaces that will consume the vault
 * (the browser sign-in tier): opens an item for a job and ledgers
 * the use with the actor named. Callers must gate on the customer's
 * vault.use permission before calling — this function records, it
 * does not decide.
 */
export async function useInvictaVaultItem(
  db: SupabaseClient<any>,
  userId: string,
  itemId: string,
  actor: string,
): Promise<InvictaVaultPayload | null> {
  const row = await loadSealedItem(db, userId, itemId);
  if (!row || !row.sealed_payload || !row.key_id) return null;
  const key = await resolveVaultKey(db, row.key_id);
  if (!key) throw new Error('VAULT_KEY_NOT_CONFIGURED');
  const payload = openVaultEnvelope(key, userId, itemId, row.sealed_payload);
  await db
    .from('invicta_customer_vault_items')
    .update({ last_used_at: new Date().toISOString() })
    .eq('id', itemId)
    .eq('user_id', userId);
  await recordVaultEvent(db, userId, itemId, 'used', actor);
  return payload;
}

export async function deleteInvictaVaultItem(
  db: SupabaseClient<any>,
  userId: string,
  itemId: string,
): Promise<boolean> {
  const { data, error } = await db
    .from('invicta_customer_vault_items')
    .delete()
    .eq('id', itemId)
    .eq('user_id', userId)
    .select('id');
  if (error) {
    throw new Error(`Invicta vault item could not be deleted: ${error.message}`);
  }
  if (!data || data.length === 0) return false;
  await recordVaultEvent(db, userId, null, 'deleted', 'customer');
  return true;
}
