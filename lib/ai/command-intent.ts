/** Explicit conversational constraints take precedence over action keywords. */
export function prohibitsToolUse(command: string): boolean {
  return /\b(?:do not|don['’]?t|never)\s+(?:use|call|run|invoke|execute)\s+(?:any\s+)?tools?\b|\b(?:without\s+(?:using\s+)?(?:any\s+)?tools?|no\s+tool\s+(?:use|calls?)|tool[- ]free)\b/i.test(command);
}

/** Ignore prohibited action lists, including comma-separated lists. Keep a
 * subsequent affirmative clause ("but fix …") available to the planner. */
export function affirmativeActionText(command: string): string {
  return command.replace(/\b(?:do not|don['’]?t|never)\b[^.;\n]*?(?=\b(?:but|then)\b|[.;\n]|$)/gi, ' ');
}

/** Distinguish a diagnostic first phase from a read-only constraint on the whole request. */
export function isReadOnlyRequest(command: string): boolean {
  const scope = command.replace(
    /\b(?:begin|start)\s+with\s+(?:a\s+)?read[- ]?only\s+(?=baseline\b|checks?\b|inspection\b|diagnostics?\b)/gi,
    '',
  );
  return /\bread[- ]?only\b/i.test(scope);
}

/** Route a read-only revision request without using a mutation-capable runner. */
export function isRepositoryRevisionInspection(command: string): boolean {
  const request = affirmativeActionText(command).toLowerCase();
  return isReadOnlyRequest(command) && /\b(repo|repository|github|main)\b/.test(request) &&
    /\b(sha|revision|commit|branch|repository status)\b/.test(request);
}


/**
 * Recognize whole QuickBooks operations, not incidental product mentions.
 * Connection evidence cannot stand in for a different business outcome.
 */
export function quickBooksCommandIntent(
  command: string,
): 'status' | 'authorize' | 'syncPayroll' | 'syncExpenses' | null {
  const text = command.trim().replace(/[.!?]+$/, '').replace(/\s+/g, ' ').toLowerCase();
  if (
    /^(?:(?:check|verify|show|get|inspect)\s+(?:the\s+)?(?:live\s+)?)?quickbooks (?:connection(?: status)?|status|integration status|oauth status)$/.test(text) ||
    /^(?:is|check (?:if|whether)) quickbooks connected$/.test(text)
  ) return 'status';
  if (
    /^(?:connect|reconnect|authorize|configure|fix|repair) quickbooks(?: (?:and verify the connection|connection))?$/.test(text) ||
    /^(?:(?:create|get|show)\s+(?:the\s+)?)?quickbooks (?:oauth|authorization|auth url|authorization link)$/.test(text)
  ) return 'authorize';
  if (/^(?:sync|import|refresh) quickbooks (?:payroll|employees?)$/.test(text)) return 'syncPayroll';
  if (/^(?:sync|import|refresh) quickbooks (?:expenses?|purchases?|transactions?)$/.test(text)) return 'syncExpenses';
  return null;
}

/** Detect invoice writes at either planner entry point, including raw HTTP
 * requests without a QuickBooks keyword. These are not registered actions. */
export function isUnregisteredInvoiceExecution(command: string): boolean {
  const action = affirmativeActionText(command);
  return /\b(?:post|put|patch|delete)\s+(?:https?:\/\/[^\s/]+)?\/api\/admin\/billing\/invoices(?:[/?#\s,.;]|$)/i.test(action) ||
    /^\s*(?:please\s+)?(?:create|issue|send|void|delete|update|pay)\s+(?:(?:a|an|the|this|these|those|\d+|two|manual|new|draft|quickbooks)\s+)*invoices?\b/i.test(action);
}

/** A progress command needs a student-record writer, which is not registered. */
export function isUnregisteredLessonProgressExecution(command: string): boolean {
  if (isReadOnlyRequest(command) || prohibitsToolUse(command)) return false;
  const action = affirmativeActionText(command);
  return /\b(?:record|mark|set|update)\s+(?:(?:exactly|only|these|those|the|selected|student|\d+)\s+)*lessons?[-_\s]+(?:progress|completions?)\b/i.test(action) ||
    /\b(?:mark|set)\s+(?:(?:exactly|only|these|those|the|selected|\d+)\s+)*lessons?\s+(?:as\s+)?complete(?:d)?\b/i.test(action);
}


/** Recognize explicit action requests for the completion gate only. This is
 * never an authorization or a reason to select a mutation tool. */
export function requestsOperationalWrite(command: string): boolean {
  if (isReadOnlyRequest(command) || prohibitsToolUse(command)) return false;
  if (quickBooksCommandIntent(command) === 'authorize') return false;
  const action = affirmativeActionText(command).trim();
  if (isUnregisteredInvoiceExecution(action) || isUnregisteredLessonProgressExecution(command)) return true;
  // Lesson progress is a student-record write even when the request starts
  // with an owner-directed preamble or names a product such as QuickBooks.
  if (/\b(?:record|mark|set)\s+(?:(?:exactly|only|these|the|\d+)\s+)*(?:lesson(?:s)?\s+)?(?:completion(?:s)?|progress)\b/i.test(action) ||
      /\bmark\s+(?:(?:exactly|only|these|the|\d+)\s+)*lessons?\s+complete\b/i.test(action)) return true;
  return /^(?:(?:please|now|actually|then)\s+)*(?:(?:go ahead and|can you|could you|i need you to|i want you to)\s+)?(?:apply|approve|assign|build|change|complete|configure|create|deploy|edit|enroll|execute|finish|fix|generate|implement|issue|publish|push|remove|repair|resume|rollback|send|start|sync|update|write)\b/i.test(action) &&
    !/^(?:please\s+)?(?:can you\s+)?(?:create|write|generate)\s+(?:a\s+)?(?:draft|summary|report|outline|plan)\b/i.test(action);
}
