/** Non-secret form input retained locally while native Auth verifies the mailbox. */
export const TRIAL_SETUP_DRAFT_KEY = 'efh:trial-setup-draft:v1';
export type TrialSetupDraft = {
  orgName: string; adminName: string; adminEmail: string;
  websiteMode: 'new' | 'existing'; existingUrl: string; programs: string; query: string;
};
export function saveTrialSetupDraft(storage: Pick<Storage, 'setItem'>, draft: TrialSetupDraft) {
  try { storage.setItem(TRIAL_SETUP_DRAFT_KEY, JSON.stringify({ ...draft, savedAt: Date.now() })); } catch { /* The user can re-enter setup after sign-in if local storage is unavailable. */ }
}
export function readTrialSetupDraft(storage: Pick<Storage, 'getItem'>): TrialSetupDraft | null {
  try {
    const value = JSON.parse(storage.getItem(TRIAL_SETUP_DRAFT_KEY) || 'null');
    if (!value || typeof value !== 'object' || !Number.isFinite(value.savedAt) ||
        value.savedAt > Date.now() || Date.now() - value.savedAt > 86400000 ||
        !['orgName', 'adminName', 'adminEmail', 'existingUrl', 'programs', 'query'].every(key => typeof value[key] === 'string') ||
        !['new', 'existing'].includes(value.websiteMode)) return null;
    return value;
  } catch { return null; }
}
export function clearTrialSetupDraft(storage: Pick<Storage, 'removeItem'>) {
  try { storage.removeItem(TRIAL_SETUP_DRAFT_KEY); } catch { /* No authorization is stored here. */ }
}
