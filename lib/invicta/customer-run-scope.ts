/**
 * Customer Studio shares storage with internal Dev Studio/PARIS, not its
 * execution scope. Apply these server-authored admission markers together
 * with user_id BEFORE pagination, child reads, or artifact signing.
 * Unknown/legacy unscoped rows are not customer jobs.
 */
export const INVICTA_CUSTOMER_EXECUTION_KINDS = ['workspace_inspection', 'candidate_patch', 'browser_job', 'general_job'] as const;
export const INVICTA_CUSTOMER_RUN_FILTER =
  `context->>invicta_execution_kind.in.(${INVICTA_CUSTOMER_EXECUTION_KINDS.join(',')}),context->invicta_waiting->>reason.eq.workspace_connection`;
