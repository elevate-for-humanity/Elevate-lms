export const WORKBOOK_FIELDS = [
  'notes',
  'practice1',
  'practice2',
  'practice3',
  'nextGoal',
] as const;
export const WORKBOOK_SELF_CHECK_LIMIT = 1000;
export type WorkbookAnswers = Record<(typeof WORKBOOK_FIELDS)[number], string> & {
  selfCheck?: string;
};
export const emptyWorkbookAnswers = (): WorkbookAnswers => ({
  notes: '',
  practice1: '',
  practice2: '',
  practice3: '',
  nextGoal: '',
});

export function validWorkbookSave(value: unknown): value is {
  answers: WorkbookAnswers;
  reviewed: boolean;
  expectedVersion: number;
} {
  if (!value || typeof value !== 'object') return false;
  const row = value as Record<string, unknown>;
  if (
    typeof row.reviewed !== 'boolean' ||
    !Number.isSafeInteger(row.expectedVersion) ||
    Number(row.expectedVersion) < 0
  )
    return false;
  if (!row.answers || typeof row.answers !== 'object' || Array.isArray(row.answers)) return false;
  const answers = row.answers as Record<string, unknown>;
  return (
    Object.keys(answers).length ===
      WORKBOOK_FIELDS.length + (Object.hasOwn(answers, 'selfCheck') ? 1 : 0) &&
    (!Object.hasOwn(answers, 'selfCheck') ||
      (typeof answers.selfCheck === 'string' &&
        answers.selfCheck.trim().length > 0 &&
        answers.selfCheck.length <= WORKBOOK_SELF_CHECK_LIMIT)) &&
    WORKBOOK_FIELDS.every(
      (key) => typeof answers[key] === 'string' && answers[key].length <= 6000,
    ) &&
    new TextEncoder().encode(JSON.stringify(answers)).byteLength <= 60000
  );
}

/** Keep drafts separate when the saved answer changed after the draft was started. */
export function recoverWorkbookSelfCheck(raw: string, confirmed: string): {
  text: string;
  isCurrent: boolean;
} {
  try {
    const value: unknown = JSON.parse(raw);
    if (value && typeof value === 'object' &&
      'text' in value && typeof value.text === 'string' &&
      'basedOn' in value && typeof value.basedOn === 'string') {
      return { text: value.text.slice(0, WORKBOOK_SELF_CHECK_LIMIT), isCurrent: value.basedOn === confirmed };
    }
  } catch {
    // Plain-text drafts have no saved-answer baseline; keep them separate.
  }
  return { text: raw.slice(0, WORKBOOK_SELF_CHECK_LIMIT), isCurrent: false };
}

export function readWorkbookSelfCheckRecovery(raw: string | null): string[] {
  if (!raw) return [];
  try {
    const saved: unknown = JSON.parse(raw);
    if (!Array.isArray(saved)) return [];
    return [...new Set(saved.filter((value): value is string =>
      typeof value === 'string' && value.trim().length > 0 &&
      value.length <= WORKBOOK_SELF_CHECK_LIMIT,
    ))];
  } catch {
    return [];
  }
}
