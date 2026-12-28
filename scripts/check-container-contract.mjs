#!/usr/bin/env node
import { readFileSync } from 'node:fs';

const readJson = (path) => JSON.parse(readFileSync(path, 'utf8'));
const read = (path) => readFileSync(path, 'utf8');

const services = [
  {
    name: 'marketing',
    configPath: 'google_marketing.json',
    dockerPath: 'Dockerfile.marketing',
    expectedServiceName: 'elevate-marketing',
    expectedDockerfile: '/Dockerfile.marketing',
    expectedPort: 3000,
  },
  {
    name: 'admin',
    configPath: 'google_admin.json',
    dockerPath: 'Dockerfile.admin',
    expectedServiceName: 'elevate-admin',
    expectedDockerfile: '/Dockerfile.admin',
    expectedPort: 3000,
  },
  {
    name: 'lms',
    configPath: 'google_config.json',
    dockerPath: 'Dockerfile.google-lms',
    expectedServiceName: 'elevate-lms',
    expectedDockerfile: '/Dockerfile.google-lms',
    expectedPort: 3000,
  },
];

const requiredUrls = {
  NEXT_PUBLIC_SITE_URL: 'https://www.elevateforhumanity.org',
  NEXT_PUBLIC_ADMIN_URL: 'https://admin.elevateforhumanity.org',
  NEXT_PUBLIC_APP_URL: 'https://app.elevateforhumanity.org',
};

const workspaceConfig = read('pnpm-workspace.yaml');

let failures = 0;
const fail = (message) => { console.error(`❌ ${message}`); failures += 1; };
const pass = (message) => console.log(`✅ ${message}`);

if (!/^  ffmpeg-static: false$/m.test(workspaceConfig)) {
  fail('workspace: ffmpeg-static install scripts must stay blocked; production images use system FFmpeg.');
} else {
  pass('workspace: network-dependent ffmpeg-static postinstall is blocked.');
}

for (const service of services) {
  const config = readJson(service.configPath);
  const docker = read(service.dockerPath);

  // Google-only deployment rule (owner, 2026-12-27): these configs are
  // Google Cloud contract inputs. Any Northflank residue — a billing /
  // deploymentPlan block or an nf-* plan identifier left over from the
  // retired Northflank service definitions — fails the contract.
  if (config.billing !== undefined || /northflank|"nf-[a-z]/i.test(read(service.configPath))) {
    fail(`${service.name}: ${service.configPath} carries Northflank residue (billing/deploymentPlan); production deploys on Google Cloud only.`);
  }

  if (config.name !== service.expectedServiceName) {
    fail(`${service.name}: service name is ${config.name ?? 'missing'}, expected ${service.expectedServiceName}.`);
  }
  if (config.vcsData?.projectBranch !== 'main') {
    fail(`${service.name}: production config must deploy main.`);
  }
  if (config.vcsData?.dockerFilePath !== service.expectedDockerfile) {
    fail(`${service.name}: Dockerfile contract drift (${config.vcsData?.dockerFilePath ?? 'missing'}).`);
  }

  const probes = [
    ['healthCheck', config.deployment?.healthCheck],
    ['startupProbe', config.deployment?.startupProbe],
    ['readinessProbe', config.deployment?.readinessProbe],
  ].filter(([, probe]) => probe?.enabled);

  if (probes.length === 0) fail(`${service.name}: no enabled deployment health/readiness probe.`);
  for (const [kind, probe] of probes) {
    if (Number(probe.port) !== service.expectedPort) {
      fail(`${service.name}: ${kind} uses port ${probe.port}; container runtime uses ${service.expectedPort}.`);
    }
  }

  if (!new RegExp(`EXPOSE\\s+${service.expectedPort}\\b`).test(docker)) {
    fail(`${service.name}: Dockerfile does not expose ${service.expectedPort}.`);
  }
  if (!docker.includes(`PORT=${service.expectedPort}`)) {
    fail(`${service.name}: Dockerfile does not declare runtime PORT=${service.expectedPort}.`);
  }

  for (const [key, expected] of Object.entries(requiredUrls)) {
    const configured = config.buildArgs?.[key] ?? config.buildSecrets?.[key];
    if (configured !== expected) {
      fail(`${service.name}: ${key} is ${configured ?? 'missing'}, expected ${expected}.`);
    }
  }

  if (!/^ARG GIT_SHA(?:=\S*)?\s*$/m.test(docker)) {
    fail(`${service.name}: Dockerfile is not tied to the GIT_SHA build identity.`);
  }

  pass(`${service.name}: deployment contract inspected.`);
}

// Marketing's runner must carry the app's own public tree, not only the
// repo-root shared tree: app-only assets (the CareerOneStop logo, llms.txt)
// were missing from the deployed marketing image and 404'd in production,
// while the LMS image — which copies its app public tree — served them. The
// root tree must be copied after the app tree so its canonical shared files
// (the build-stamped service workers) keep precedence, and the Dockerfile's
// own runtime verification must assert the app-only assets at build time.
const marketingDocker = read('Dockerfile.marketing');
const appPublicCopy = marketingDocker.indexOf(
  'COPY --from=builder --chown=nextjs:nodejs /workspace/apps/marketing/public/ ./apps/marketing/public/',
);
const rootPublicCopy = marketingDocker.indexOf(
  'COPY --from=builder --chown=nextjs:nodejs /workspace/public ./apps/marketing/public/',
);
if (appPublicCopy === -1) {
  fail('marketing: Dockerfile.marketing does not copy apps/marketing/public into the runner image; app-only public assets would 404 in production.');
} else if (rootPublicCopy === -1 || rootPublicCopy < appPublicCopy) {
  fail('marketing: Dockerfile.marketing must overlay the repo-root public tree after the app public tree so canonical shared files keep precedence.');
} else if (
  !marketingDocker.includes('test -s /app/apps/marketing/public/images/careeronestop-logo.png') ||
  !marketingDocker.includes('test -s /app/apps/marketing/public/llms.txt')
) {
  fail('marketing: Dockerfile.marketing runtime verification does not assert the app-only public assets.');
} else {
  pass('marketing: app public tree is copied into the runner and its app-only assets are asserted at build time.');
}

// The compatibility contract deliberately does NOT require one service to be
// reachable for another service to start. Cross-service health is a release
// verification concern, not an individual container liveness dependency.

if (failures) {
  console.error(`\n❌ Container contract failed with ${failures} issue(s).`);
  process.exit(1);
}
console.log('\n✅ Marketing, Admin, and LMS share a compatible deployment contract.');
