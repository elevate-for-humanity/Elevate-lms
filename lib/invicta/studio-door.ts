/**
 * Which door the Studio Jobs surface opens with (owner's screen
 * critique, Dec 28, 2026).
 *
 * The Jobs page grew up as the connected-workspace lane's intake
 * form: job-type radios priced in credits, a Model dropdown,
 * "Auto-detect from my repository," and a "Limited owned-source
 * candidate (staging only)" block demanding an existing source file
 * path and a "40-character Git commit SHA." Shown to a trial /
 * platform customer — the customer the commercial speaks to — that
 * form contradicts the product's own promise: type your goal in
 * plain words and watch it build. A newcomer cannot understand it,
 * because the machinery it names does not exist in their world.
 *
 * The door is scoped by customer kind, the same platform_job vs
 * connected-workspace distinction the server draws in direct-job.ts
 * (a general studio job runs in the customer's own repository only
 * when their workspace is connected and ready; otherwise it runs in
 * the Invicta-provided workspace at the same flat rate):
 *
 * - 'full' — the customer has connected BOTH of their accounts
 *   (GitHub and Supabase). The repository lane is their world: the
 *   complete intake form stays available exactly as it is, pickers,
 *   workspace check, and owned-source candidate included.
 * - 'plain' — everyone else: trial customers, plan customers who
 *   have not connected accounts, and the not-yet-loaded state. Their
 *   surface leads with the plain door — the goal box in plain words
 *   ("Tell Invicta what to build") — and the repo-lane blocks do not
 *   render at all: not collapsed, not greyed, absent, because the
 *   machinery does not exist in their world.
 *
 * The predicate keys on the connections, not on provisioning
 * readiness: once a customer has connected both accounts they are in
 * the connected world even while their workspace finishes
 * provisioning (the workspace section already narrates that state),
 * and the server keeps enforcing the real lane gate on POST /jobs
 * either way. Until the account fetch lands the workspace is unknown
 * and the door is 'plain' — the door that can never show a platform
 * customer machinery that does not exist for them; a connected
 * customer simply sees their full form a moment later, and a goal
 * typed in the meantime still runs (the server routes it by the real
 * workspace state).
 */
export type InvictaStudioDoor = 'plain' | 'full';

export type InvictaDoorWorkspace = {
  githubConnected?: boolean | null;
  supabaseConnected?: boolean | null;
} | null | undefined;

export function invictaStudioDoor(workspace: InvictaDoorWorkspace): InvictaStudioDoor {
  return workspace?.githubConnected === true && workspace?.supabaseConnected === true
    ? 'full'
    : 'plain';
}
