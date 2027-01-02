/**
 * Customer Studio shares storage with internal Dev Studio/PARIS, not its
 * execution scope. Apply these server-authored admission markers together
 * with user_id BEFORE pagination, child reads, or artifact signing.
 * Unknown/legacy unscoped rows are not customer jobs.
 *
 * Every customer lane's execution kind belongs here — including
 * 'platform_job' (the Invicta-provided-workspace lane, Dec 27, 2026).
 * It was missing when the platform lane landed, which silently hid
 * every chat-directed job from the jobs ledger, the run detail, the
 * live feed, the Library, and the chat thread's own job cards: the
 * executor's drain knew the kind, the customer reads did not. A lane
 * that admits customer runs MUST add its kind here in the same change.
 */
export const INVICTA_CUSTOMER_EXECUTION_KINDS = ['workspace_inspection', 'candidate_patch', 'browser_job', 'general_job', 'platform_job'] as const;
export const INVICTA_CUSTOMER_RUN_FILTER =
  `context->>invicta_execution_kind.in.(${INVICTA_CUSTOMER_EXECUTION_KINDS.join(',')}),context->invicta_waiting->>reason.eq.workspace_connection`;
