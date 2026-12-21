#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';

const root = process.cwd();
const failures = [];
const exists = (file) => fs.existsSync(path.join(root, file));
const read = (file) => fs.readFileSync(path.join(root, file), 'utf8');
const fail = (message) => failures.push(message);

const forbidden = ['components/studio/StudioShell.tsx', 'scripts/studio-tables.sql'];
for (const file of forbidden)
  if (exists(file)) fail(`parallel/obsolete Studio implementation exists: ${file}`);

for (const file of [
  'apps/admin/app/layout.tsx',
  'apps/admin/app/studio/page.tsx',
  'apps/admin/app/studio/layout.tsx',
  'apps/admin/app/studio/ai/page.tsx',
  'apps/admin/app/studio/StudioNavigation.client.tsx',
  'components/studio/UnifiedEllieChat.tsx',
  'components/studio/StudioCommandWorkspace.tsx',
  'lib/devstudio/workspace-registry.ts',
  'lib/devstudio/ellie-message-router.ts',
  'lib/studio/master-runtime.ts',
  'lib/studio/capability-adapters.ts',
  'lib/devstudio/course-builder-controller.ts',
  'lib/course-builder/orchestrator.ts',
  'Dockerfile.studio-browser',
  'services/studio-browser/server.mjs',
  'scripts/northflank/resolve-studio-browser-secret.ts',
  'scripts/northflank/verify-studio-browser-link.ts',
  'apps/admin/app/api/admin/dev-studio/browser/session/route.ts',
  'apps/admin/app/api/admin/dev-studio/browser/agent/route.ts',
  'components/studio/CloudBrowserWorkspace.tsx',
  'components/studio/CourseStudioApplication.tsx',
  'components/studio/CourseProvider.tsx',
  'components/studio/StudioWorkspace.tsx',
  'apps/admin/app/studio/courses/[courseId]/page.tsx',
])
  if (!exists(file)) fail(`canonical Studio file is missing: ${file}`);

const studioBrowserImage = read('Dockerfile.studio-browser');
for (const invariant of [
  'FROM node:22-bookworm-slim',
  'apt-get install -y --no-install-recommends chromium',
  'STUDIO_BROWSER_EXECUTABLE_PATH=/usr/bin/chromium',
  'USER studio',
]) {
  if (!studioBrowserImage.includes(invariant)) {
    fail(`Studio browser image is missing resource/security invariant: ${invariant}`);
  }
}

// Google Cloud Run owns Studio Browser deployment. Do not resurrect the retired
// Northflank workflow to satisfy an obsolete source-level integrity check.
const browserDeployWorkflow = read('.github/workflows/deploy-google-studio-browser.yml');
for (const invariant of [
  'google-github-actions/auth@v3',
  'elegant-racer-299721',
  'scripts/gcp/deploy-studio-browser.mjs',
  'environment: production',
  'cancel-in-progress: false',
]) {
  if (!browserDeployWorkflow.includes(invariant)) {
    fail(`Google Studio Browser deployment is missing required invariant: ${invariant}`);
  }
}
if (browserDeployWorkflow.includes('api.northflank.com')) {
  fail('Studio Browser deployment must not call the legacy deployment API');
}

const browserAgentRoute = read('apps/admin/app/api/admin/dev-studio/browser/agent/route.ts');
const browserPlanner = read('lib/devstudio/browser-planner.ts');
for (const retired of [
  'fly-containers/server.js',
  'fly-containers/package.json',
  'fly-containers/fly.toml',
  'fly-containers/Dockerfile',
  'cloudflare-workers/studio-ide/setup.sh',
  'cloudflare-workers/studio-ide/package.json',
  'cloudflare-workers/studio-ide/wrangler.toml',
]) {
  if (fs.existsSync(path.join(root, retired))) fail(`Retired competing Studio runtime returned: ${retired}`);
}

const browserRuntime = read('services/studio-browser/server.mjs');
if (!browserRuntime.includes('process.env.STUDIO_BROWSER_EXECUTABLE_PATH')) {
  fail('Studio browser runtime does not use its configured system Chromium executable');
}
for (const unifiedRuntimeInvariant of [
  '/workspace/files',
  '/workspace/file',
  '/workspace/exec',
  'executeWorkspaceCommand',
  'workspaceRoot',
  '/workspace/terminal',
  '/workspace/repository/sync',
  'createTerminalSession',
  'ensureRepository',
]) {
  if (!browserRuntime.includes(unifiedRuntimeInvariant))
    fail(`Unified Studio runtime is missing inherited execution capability: ${unifiedRuntimeInvariant}`);
}
for (const forbiddenProviderBypass of [
  'getOpenAIClient',
  'OPENAI_COMPUTER_MODEL',
  'client.responses.create',
  "from 'openai'",
]) {
  if (browserAgentRoute.includes(forbiddenProviderBypass)) {
    fail(`Studio browser agent bypasses the canonical AI provider: ${forbiddenProviderBypass}`);
  }
}
if (!browserPlanner.includes("providerPolicy: 'canonical'")) {
  fail('Studio browser planner is not routed through canonical configured inference');
}
const studioBrowserProvisioner = read('scripts/northflank/create-studio-browser-service.ts');
for (const providerSessionInvariant of [
  'STUDIO_BROWSER_AUTH_STATE_DIR',
  'elevate-studio-browser-auth',
  'volumesToAttach',
]) {
  if (!studioBrowserProvisioner.includes(providerSessionInvariant)) {
    fail(`Studio Browser deployment is missing durable provider-session invariant: ${providerSessionInvariant}`);
  }
}
for (const providerNeutralInvariant of ['planBrowserTurn', '/snapshot']) {
  if (!browserAgentRoute.includes(providerNeutralInvariant)) {
    fail(`Studio browser agent is missing provider-neutral invariant: ${providerNeutralInvariant}`);
  }
}
if (!browserAgentRoute.includes('browserTaskMatches')) {
  fail('Studio browser approval resume is not bound to canonical tool input');
}
if (!browserAgentRoute.includes("'X-Studio-Task-Id': taskId")) {
  fail('Studio browser stream does not expose its canonical durable task identity');
}
const browserWorkspace = read('components/studio/CloudBrowserWorkspace.tsx');
for (const taskIdentityInvariant of [
  "response.headers.get('x-studio-task-id')",
  'event.taskId !== canonicalTaskId',
]) {
  if (!browserWorkspace.includes(taskIdentityInvariant)) {
    fail(`Studio browser UI is missing task identity invariant: ${taskIdentityInvariant}`);
  }
}
const studioTasks = read('apps/admin/app/studio/tasks/TasksClient.tsx');
if (!studioTasks.includes('Task ID: {task.id}') || studioTasks.includes('{task.trace_id || task.id}')) {
  fail('Studio task evidence conflates the canonical task ID with its trace ID');
}
for (const oversizedImage of [
  'mcr.microsoft.com/playwright',
  'playwright install firefox',
  'playwright install webkit',
]) {
  if (studioBrowserImage.includes(oversizedImage)) {
    fail(`Studio browser image installs an unused browser payload: ${oversizedImage}`);
  }
}

const adminLayout = read('apps/admin/app/layout.tsx');
const privilegedNavigationSurfaces = ['AdminApplicationChrome', 'AdminNavShell', 'AdminHeader'];
if (!privilegedNavigationSurfaces.some((surface) => adminLayout.includes(surface))) {
  fail(
    `Admin layout is missing a privileged navigation surface: ${privilegedNavigationSurfaces.join(' or ')}`,
  );
}
for (const sharedSurface of [
  'AdminHostedPwaRegistration',
  'SupabaseConfigBootstrap',
]) {
  if (!adminLayout.includes(sharedSurface))
    fail(`Admin layout is missing privileged shared surface: ${sharedSurface}`);
}
// Updates are shared by Marketing, LMS and Admin through canonical registration.
// Require the complete mounted path, while preventing duplicate update pollers/UI.
const adminPwa = read('components/pwa/AdminHostedPwaRegistration.tsx');
const canonicalPwa = read('components/pwa/CanonicalPwaRegistration.tsx');
const updateNotice = read('components/pwa/PwaUpdateNotice.tsx');
if ((!adminPwa.includes('<CanonicalPwaRegistration application={application}') || !adminPwa.includes("'admin'")) ||
    !canonicalPwa.includes('<PwaUpdateNotice') || !updateNotice.includes('useBuildVersion()')) {
  fail('Admin PWA is missing the shared update notice or loaded-build version check');
}
if (adminLayout.includes('<BuildVersionSync') || adminLayout.includes('<AdminUpdateNotice')) {
  fail('Admin layout mounts duplicate PWA update/version surfaces outside canonical registration');
}
for (const publicSurface of ['AdminFooter', 'LiveChatWidget']) {
  if (adminLayout.includes(publicSurface))
    fail(`Admin layout reintroduced public surface into privileged workspace: ${publicSurface}`);
}
for (const standaloneBypass of ['isDevStudio', 'x-pathname', "pathname.includes('/studio')"]) {
  if (adminLayout.includes(standaloneBypass))
    fail(`Admin layout bypasses its canonical shell for Studio: ${standaloneBypass}`);
}

const layout = read('apps/admin/app/studio/layout.tsx');
if (!layout.includes('StudioNavigation'))
  fail('Studio layout does not provide contextual workspace navigation');
for (const standaloneShell of ['min-h-screen', 'bg-slate-950 text-white']) {
  if (layout.includes(standaloneShell))
    fail(`Studio layout reintroduced a standalone application shell: ${standaloneShell}`);
}

const studioNavigation = read('apps/admin/app/studio/StudioNavigation.client.tsx');
for (const standaloneNavigation of ['<aside', 'fixed inset-y-0', 'lg:sticky']) {
  if (studioNavigation.includes(standaloneNavigation))
    fail(`Studio navigation reintroduced a standalone sidebar: ${standaloneNavigation}`);
}

const masterRuntime = read('lib/studio/master-runtime.ts');
for (const invariant of ['ensureCanonicalStudioRun', 'prepareMasterStudioPlan', 'selectMasterStudioSpecialist', 'recordMasterStudioArtifact']) {
  if (!masterRuntime.includes(invariant)) fail(`Master Studio orchestration facade missing: ${invariant}`);
}
const workflowEngine = read('lib/workflows/engine.ts');
if (!workflowEngine.includes('recordMasterStudioArtifact')) fail('Workflow engine is not linked to Master Studio evidence');
const deploymentShell = read('apps/admin/app/api/admin/dev-studio/shell/route.ts');
if (!deploymentShell.includes('recordMasterStudioArtifact')) fail('Deployment dispatch is not linked to Master Studio evidence');
const courseAgent = read('apps/admin/app/api/admin/dev-studio/course-agent/route.ts');
if (!courseAgent.includes('recordMasterStudioArtifact')) fail('Course agent is not linked to Master Studio evidence');
const envatoRoute = read('apps/admin/app/api/admin/integrations/envato/route.ts');
if (!envatoRoute.includes('upsertEnvatoWorkspaceManifest')) fail('Envato workspace batching is not linked to Master Studio');

const toolRegistry = read('lib/ai/tools/registry.ts');
for (const tool of ['courses.generate', 'browser.execute', 'studio.runtime.exec', 'studio.engineering.execute', 'video.generate', 'workflows.runTests', 'deployments.autopilot']) {
  if (!toolRegistry.includes(`name: '${tool}'`)) fail(`Master Studio canonical tool missing: ${tool}`);
}
const canonicalPlan = read('apps/admin/app/api/admin/dev-studio/plan/route.ts');
if (!canonicalPlan.includes('prepareMasterStudioPlan')) fail('Governed planner bypasses Master Studio planner');
const taskRunner = read('lib/devstudio/os/task-runner.ts');
for (const identity of ['studio_run_id', 'studio_run_step_id']) {
  if (!taskRunner.includes(identity)) fail(`Canonical task runtime drops Master Studio identity: ${identity}`);
}

const capabilityAdapters = read('lib/studio/capability-adapters.ts');
for (const capability of ['course','website','media','workflow','repository','browser','runtime','deployment','data','evaluation','memory','engineering']) {
  if (!capabilityAdapters.includes(`id: '${capability}'`)) fail(`Master Studio capability adapter missing: ${capability}`);
}

const studioRoot = read('apps/admin/app/studio/page.tsx');
for (const invariant of [
  'StudioCommandWorkspace',
  "requireRole(['super_admin', 'admin'])",
  'Advanced capability surfaces',
]) {
  if (!studioRoot.includes(invariant))
    fail(`conversation-first Studio root missing invariant: ${invariant}`);
}
const studioCommandWorkspace = read('components/studio/StudioCommandWorkspace.tsx');
if (!studioCommandWorkspace.includes('<UnifiedEllieChat')) {
  fail('Studio command workspace does not include the canonical Admin AI conversation');
}
for (const forbiddenRootPattern of [
  'bg-slate-950 text-white',
  '<StudioWorkspaceGrid workspaces={workspaces} />\n      </div>\n    </main>',
]) {
  if (studioRoot.includes(forbiddenRootPattern))
    fail(`Studio root regressed to capability-grid-first UI: ${forbiddenRootPattern}`);
}

const legacyAiPage = read('apps/admin/app/studio/ai/page.tsx');
if (!legacyAiPage.includes("redirect('/studio')"))
  fail('legacy /studio/ai is not redirected to the canonical Admin AI surface');

const legacyLearnerAiChat = read('apps/lms/app/ai-chat/page.tsx');
if (!legacyLearnerAiChat.includes("permanentRedirect('/lms/ai-team')")) {
  fail(
    'legacy learner /ai-chat still exposes the privileged Studio chat instead of the canonical learner AI Team',
  );
}

const registry = read('lib/devstudio/workspace-registry.ts');
if (/id:\s*'ai'/.test(registry) || /route:\s*'\/studio\/ai'/.test(registry))
  fail('workspace registry reintroduced a second AI/chat workspace');
const routes = [...registry.matchAll(/route:\s*'([^']+)'/g)].map((match) => match[1]);
for (const route of routes) {
  const pathname = route.split(/[?#]/, 1)[0];
  const relative = pathname.replace(/^\/studio\/?/, '');
  const page = relative
    ? `apps/admin/app/studio/${relative}/page.tsx`
    : 'apps/admin/app/studio/page.tsx';
  if (!exists(page)) fail(`registered Studio route has no page: ${route}`);
  else if (/\bredirect\s*\(/.test(read(page)))
    fail(`registered Studio workspace redirects instead of rendering: ${route}`);
}

const messageRouter = read('lib/devstudio/ellie-message-router.ts');
for (const outcome of [
  'build (a )?course',
  'create (a )?course',
  'generate (a )?course',
  'build (a )?website',
  'publish (the )?website',
]) {
  if (!messageRouter.includes(outcome))
    fail(`Admin AI router does not recognize outcome-oriented tool request: ${outcome}`);
}
if (/COMMAND_RE[\s\S]{0,300}build courses?/i.test(messageRouter))
  fail('course creation was routed back to raw command execution');

const canonicalRoot = path.join(root, 'apps/admin/app/api/admin/dev-studio');
const runtimeRoot = path.join(root, 'apps/admin/app/api/devstudio');
const forbiddenLegacyRoot = path.join(root, 'apps/admin/app/api/admin/devstudio');
function routeFiles(base, current = base) {
  if (!fs.existsSync(current)) return [];
  return fs
    .readdirSync(current, { withFileTypes: true })
    .flatMap((entry) =>
      entry.isDirectory()
        ? routeFiles(base, path.join(current, entry.name))
        : entry.name === 'route.ts'
          ? [path.relative(base, path.join(current, entry.name))]
          : [],
    );
}
const capabilityRoutes = new Set(routeFiles(canonicalRoot));
if (capabilityRoutes.size === 0) fail('canonical /api/admin/dev-studio API tree is empty');
if (fs.existsSync(runtimeRoot))
  fail('legacy /api/devstudio route tree exists; Studio APIs must be Admin-owned');
if (fs.existsSync(forbiddenLegacyRoot))
  fail(
    'legacy /api/admin/devstudio namespace exists; use /api/admin/dev-studio for Admin capability APIs',
  );

function sourceFiles(current) {
  if (!fs.existsSync(current)) return [];
  return fs.readdirSync(current, { withFileTypes: true }).flatMap((entry) => {
    const target = path.join(current, entry.name);
    if (entry.isSymbolicLink()) return [];
    if (entry.isDirectory() && ['node_modules', '.next', 'dist', 'coverage'].includes(entry.name))
      return [];
    if (entry.isDirectory()) return sourceFiles(target);
    return /\.(?:[cm]?[jt]sx?|mjs|cjs|sh)$/.test(entry.name) ? [target] : [];
  });
}
const checkerPath = path.join(root, 'scripts/check-studio-architecture.mjs');
const legacyReferenceGatePath = path.join(root, 'scripts/dev-studio-integration-gate.sh');
for (const sourceRoot of ['apps/admin', 'components', 'lib', 'scripts', 'tests']) {
  for (const file of sourceFiles(path.join(root, sourceRoot))) {
    if (file === checkerPath || file === legacyReferenceGatePath) continue;
    const source = read(path.relative(root, file));
    if (source.includes('/api/admin/devstudio'))
      fail(`legacy /api/admin/devstudio reference exists: ${path.relative(root, file)}`);
    if (source.includes('/api/devstudio'))
      fail(`legacy /api/devstudio reference exists: ${path.relative(root, file)}`);
  }
}

const courseFactoryBarrel = read('lib/course-factory/index.ts');
if (
  !courseFactoryBarrel.includes("export { courseFactory } from '../course-builder/orchestrator'")
) {
  fail('public Course Factory barrel bypasses Course Builder orchestration');
}
const studioController = read('lib/devstudio/course-builder-controller.ts');
if (!studioController.includes('DevStudioUltimateCourseControl'))
  fail('Studio Course Builder controller is not backed by Ultimate control plane');
const courseOrchestrator = read('lib/course-builder/orchestrator.ts');
if (!courseOrchestrator.includes('requestCanonicalGeneration(db, input, actorId)'))
  fail('Course Builder entry points must delegate generation to Ultimate');
if (exists('lib/course-factory/factory.ts'))
  fail('The superseded Course Factory execution engine must not remain deployable');

const adminAiChat = read('apps/admin/app/api/admin/dev-studio/chat/route.ts');
const durableCourseWorker = read('lib/jobs/handlers/course-build.ts');
if (!durableCourseWorker.includes("from '@/lib/ultimate-course-builder/core/generation-request'")) {
  fail(
    'Admin AI does not delegate course creation through the canonical Course Builder facade/controller',
  );
}
if (adminAiChat.includes('@/lib/course-factory/factory'))
  fail('Admin AI imports the private Course Factory engine directly');
if (!read('lib/ultimate-course-builder/core/start-course.ts').includes('buildUltimateProfile'))
  fail('Generation handoff must inherit the verified production contract');
if (adminAiChat.includes('intake_submissions'))
  fail(
    'Admin AI references retired/nonexistent intake_submissions instead of canonical applications',
  );
for (const invariant of ['ADMIN_AI', 'admitStudioTeamReview(req, masterDb', 'review.roles.map(', 'appendStudioRunEvent(masterDb']) {
  if (!adminAiChat.includes(invariant)) fail(`Admin AI is missing unified execution: ${invariant}`);
}

const capabilityRail = read('components/studio/StudioCapabilityRail.tsx');
for (const capability of ['Plugins & connections', 'repository:', 'browser:', 'memory:']) {
  if (!capabilityRail.includes(capability))
    fail(`Studio capability rail does not expose canonical capability: ${capability}`);
}
if (!capabilityRail.includes('const visible = workspaces;'))
  fail(
    'Studio capability rail hides registered workspaces instead of exposing the canonical registry',
  );
const unifiedChat = read('components/studio/UnifiedEllieChat.tsx');
for (const interaction of ['Attach a file', 'selectStudioAgent', 'capabilitiesUsed']) {
  if (!unifiedChat.includes(interaction))
    fail(`canonical Studio chat is missing intelligence interaction: ${interaction}`);
}
const studioWorkspace = read('components/studio/StudioCommandWorkspace.tsx');
// Tool navigation stays in the shared conversation; agent selection is automatic.
for (const override of ['onSpecialistChange', 'preferredAgent', 'setSpecialist']) {
  if (studioWorkspace.includes(override) || capabilityRail.includes(override) || unifiedChat.includes(override))
    fail(`Root Studio reintroduced manual agent selection: ${override}`);
}
if (!studioWorkspace.includes('onOpenWorkspace={openCapability}'))
  fail('Studio tools must open in the same conversation workspace');
if (unifiedChat.includes('agentOverride'))
  fail('Canonical Studio chat still allows a user-selected agent override');
for (const forbiddenWrite of [
  ".from('lms_courses').insert",
  ".from('modules').insert",
  ".from('curriculum_lessons').insert",
]) {
  if (adminAiChat.includes(forbiddenWrite))
    fail(`Admin AI reintroduced parallel course persistence: ${forbiddenWrite}`);
}
const buildCourseBlock =
  adminAiChat.match(/case 'build_course': \{([\s\S]*?)case 'generate_videos':/i)?.[1] ?? '';
for (const invariant of [
  'DevStudioUltimateCourseControl',
  "__type:'ultimate_course_build_queued'",
  'requestedCourseId',
  'programSlug',
]) {
  if (!buildCourseBlock.includes(invariant))
    fail(`build_course is not a one-step governed Course Builder operation: ${invariant}`);
}
// Check persistence and standards at their canonical owners, not as duplicate
// queries in the chat handler. Keep every governance requirement enforced.
const ultimateControl = read('lib/devstudio/ultimate-course-control.ts');
const ultimateProfile = read('lib/ultimate-course-builder/core/course-profile.ts');
for (const [source, invariants] of [
  [buildCourseBlock, ['.queueCourse({']],
  [ultimateControl, ["from '@/lib/ultimate-course-builder/core/start-course'", 'startCanonicalCourse(this.db', ".from('ultimate_course_builds')", 'new UltimateJobQueue(this.db).enqueue']],
  [ultimateProfile, [".from('apprenticeship_standard_versions')", ".from('apprenticeship_standard_competencies')", 'UltimateAppendixAStandardsSource']],
]) {
  for (const invariant of invariants) {
    if (!source.includes(invariant)) fail(`Canonical Course Builder governance is missing: ${invariant}`);
  }
}
for (const durableFile of [
  'lib/jobs/handlers/course-build.ts',
  'apps/admin/app/api/cron/process-course-builder-jobs/route.ts',
  'supabase/migrations/20260902090000_durable_course_builder_jobs.sql',
])
  if (!exists(durableFile))
    fail(`durable Course Builder execution file is missing: ${durableFile}`);
const courseBuildWorker = read('lib/jobs/handlers/course-build.ts');
for (const invariant of [
  'requestCanonicalGeneration(',
  "stage: 'handed_off'",
  "status: 'completed'",
])
  if (!courseBuildWorker.includes(invariant))
    fail(`durable Course Builder worker is missing invariant: ${invariant}`);
if (buildCourseBlock.includes('/api/admin/courses/ai-builder/generate'))
  fail(
    'build_course regressed to draft-only compatibility endpoint instead of canonical persistence',
  );
if (adminAiChat.includes("name: 'save_course'") || adminAiChat.includes("case 'save_course'"))
  fail('obsolete save_course compatibility path was reintroduced');

const preAuthRegistry = read('lib/pre-auth-tables.ts');
if (
  /table:\s*'studio_(?:chat_history|comments|shares|deploy_tokens|favorites|pr_tracking|recent_files|repos|sessions|settings|workflow_tracking)'/.test(
    preAuthRegistry,
  )
)
  fail('pre-auth registry contains retired legacy Studio tables');

const courseCatalog = read('components/admin/course-builder/UnifiedCourseBuilder.tsx');
for (const invariant of [
  'UltimateBuildPanel',
  '/api/admin/ultimate-course-builder',
  "action: 'queue-course'",
  'All production builds use the same verified execution contract.',
]) {
  if (!courseCatalog.includes(invariant))
    fail(`Ultimate Course Builder surface is missing: ${invariant}`);
}
for (const retiredDependency of [
  'CourseProvider',
  'CourseStudioApplication',
  'StudioWorkspace',
  'runCourseFactoryPipeline',
]) {
  if (courseCatalog.includes(retiredDependency))
    fail(`Ultimate Course Builder reintroduced retired Course Factory UI: ${retiredDependency}`);
}
const ultimateCourseBuilderApi = read('apps/admin/app/api/admin/ultimate-course-builder/route.ts');
for (const invariant of ['startCanonicalCourse', "body.action === 'queue-course'"]) {
  if (!ultimateCourseBuilderApi.includes(invariant))
    fail(`Ultimate Course Builder API is missing: ${invariant}`);
}
const legacyCourseBuilderApi = read('apps/admin/app/api/admin/course-builder/route.ts');
for (const invariant of ['requestCanonicalGeneration', 'canonicalGenerationActions.includes(action)', '202']) {
  if (!legacyCourseBuilderApi.includes(invariant))
    fail(`generation entry point bypasses Ultimate: ${invariant}`);
}
const legacyCourseApplication = read('apps/admin/app/studio/courses/[courseId]/page.tsx');
if (
  !legacyCourseApplication.includes('redirect(') ||
  !legacyCourseApplication.includes('/studio/courses?courseId=') ||
  !legacyCourseApplication.includes('&tab=ultimate')
) {
  fail('legacy per-course builder route does not redirect to Ultimate Course Builder');
}
for (const forbiddenDependency of [
  '/api/admin/course-builder/course',
  'LiveCourseBuilder',
  'CourseInteractionStudio',
  'WorkspacePayload',
]) {
  if (courseCatalog.includes(forbiddenDependency))
    fail(`course catalog reintroduced a parallel course state path: ${forbiddenDependency}`);
}

const courseWorkspace = read('components/studio/StudioWorkspace.tsx');
for (const panel of ['InteractionsPanel', 'AssessmentsPanel', 'CompliancePanel']) {
  if (!courseWorkspace.includes(panel)) fail(`complete course application is missing ${panel}`);
}

// Shell audit (2026-12-12, folded 2026-12-16): Live Canvas and CFD were
// dead shells and were removed rather than kept as honest-but-dead UI.
// Their absence is the invariant now; resurrecting either route or its
// components fails this gate.
for (const removedShell of [
  'apps/admin/app/studio/canvas/page.tsx',
  'apps/admin/app/studio/cfd/page.tsx',
  'components/dev-studio/live-canvas/LiveCanvas.tsx',
  'components/studio/CfdStudioPanel.tsx',
  'components/studio/CfdCaseGenerator.tsx',
])
  if (exists(removedShell)) fail(`removed shell surface was resurrected: ${removedShell}`);
if (!read('apps/admin/app/cfd-studio/page.tsx').includes("redirect('/studio')"))
  fail('legacy CFD route does not redirect to the canonical Studio home');

if (failures.length) {
  console.error(failures.map((message) => `STUDIO ARCHITECTURE ERROR: ${message}`).join('\n'));
  process.exit(1);
}
console.log(
  `Studio architecture verified: one Admin shell, ${routes.length} advanced capability surfaces, and ${capabilityRoutes.size} Admin-owned Studio APIs; Course Builder facade/orchestrator owns course execution and no parallel Studio API/schema authority exists.`,
);
