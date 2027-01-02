/**
 * apps/admin/next.config.mjs
 * Standalone Next.js app for admin/instructor/staff/internal APIs.
 */
import path from 'path';
import { fileURLToPath } from 'url';
import { sharedStandaloneTraceExcludes } from '../../scripts/next-standalone-trace-excludes.mjs';
import { resolveCommitSha } from '../../scripts/build-identity.mjs';
import { legacyImageRewrites } from '../../lib/media/legacy-image-aliases.mjs';
import { withBuildMemoryDefaults } from '../../scripts/build-memory-policy.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '../..');
const useStandaloneOutput =
  process.env.GITHUB_ACTIONS !== 'true' || process.env.NEXT_STANDALONE_OUTPUT === '1';

/** @type {import('next').NextConfig} */
const adminConfig = {
  ...(useStandaloneOutput ? { output: 'standalone' } : {}),

  generateBuildId: async () => {
    const sha = resolveCommitSha(process.env);
    return sha === 'local-development' ? 'admin-local-dev' : `admin-${sha}`;
  },

  env: {
    NEXT_PUBLIC_GIT_SHA: resolveCommitSha(process.env),
    NEXT_PUBLIC_BUILD_ID: `admin-${resolveCommitSha(process.env)}`,
    NEXT_PUBLIC_BUILD_TIMESTAMP: process.env.BUILD_TIMESTAMP ?? 'unknown',
  },

  eslint: { ignoreDuringBuilds: true },

  // Admin metadata is small and static. Resolve it before streaming so every
  // client receives metadata in head, including accessibility/HTML scanners.
  htmlLimitedBots: /.*/,

  // Serve packaged assets directly, as the other standalone applications do.
  images: { unoptimized: true },

  // Preserve completed lesson multipart bodies through authenticated middleware.
  // The route enforces 25 MiB; this includes room for multipart overhead.
  experimental: { middlewareClientMaxBodySize: '26mb' },

  transpilePackages: ['edge-tts'],

  webpack(config, { dev, isServer, nextRuntime }) {
    config.resolve.alias['@'] = ROOT;

    config.resolve.alias[
      'next/dist/server/route-modules/app-page/vendored/contexts/loadable'
    ] = 'next/dist/shared/lib/loadable-context.shared-runtime.js';

    if (nextRuntime === 'edge') {
      config.resolve.fallback = {
        ...(config.resolve.fallback ?? {}),
        fs: false,
        'fs/promises': false,
        path: false,
        os: false,
        child_process: false,
      };
    }

    if (isServer) {
      config.resolve.alias['@/lib/logger'] = path.join(ROOT, 'lib/logger.ts');
      config.resolve.alias['@/lib/supabase'] = path.join(ROOT, 'lib/supabase');
    }
    config.parallelism = 1;
    if (!dev || process.env.DISABLE_WEBPACK_FILESYSTEM_CACHE === '1') config.cache = false;

    return config;
  },

  async headers() {
    return [
      {
        source: '/:path*',
        headers: [
          { key: 'Strict-Transport-Security', value: 'max-age=31536000' },
          { key: 'X-Content-Type-Options', value: 'nosniff' },
          // Keep first-party portal embeds; block framing by unrelated origins.
          { key: 'Content-Security-Policy', value: "base-uri 'self'; object-src 'none'; frame-ancestors 'self' https://*.elevateforhumanity.org" },
        ],
      },
      {
        source: '/studio/:path*',
        headers: [
          { key: 'Cross-Origin-Embedder-Policy', value: 'credentialless' },
          { key: 'Cross-Origin-Opener-Policy', value: 'same-origin' },
          { key: 'Cross-Origin-Resource-Policy', value: 'cross-origin' },
        ],
      },
      {
        // The master Course Builder embeds the authenticated LMS lesson player.
        // This later, narrower rule overrides Studio's worker isolation header;
        // COEP credentialless blocks the first-party cross-subdomain iframe.
        source: '/studio/courses/:path*',
        headers: [
          { key: 'Cross-Origin-Embedder-Policy', value: 'unsafe-none' },
          { key: 'Cross-Origin-Opener-Policy', value: 'same-origin-allow-popups' },
          { key: 'Cross-Origin-Resource-Policy', value: 'cross-origin' },
        ],
      },
      {
        source: '/sw-admin.js',
        headers: [
          { key: 'Cache-Control', value: 'no-store, no-cache, must-revalidate, proxy-revalidate, max-age=0' },
          { key: 'Service-Worker-Allowed', value: '/' },
        ],
      },
      {
        source: '/manifest-admin.json',
        headers: [{ key: 'Cache-Control', value: 'no-store, no-cache, must-revalidate, max-age=0' }],
      },
      {
        source: '/sw-mail.js',
        headers: [
          { key: 'Cache-Control', value: 'no-store, no-cache, must-revalidate, proxy-revalidate, max-age=0' },
          { key: 'Service-Worker-Allowed', value: '/mail/' },
        ],
      },
      {
        source: '/manifest-mail.json',
        headers: [{ key: 'Cache-Control', value: 'no-store, no-cache, must-revalidate, max-age=0' }],
      },
      {
        // Elevate Phone pair, mirroring the mail rules (PWA audit
        // 2026-11-28, RC-3). No Service-Worker-Allowed: sw-phone.js sits at
        // the root, so its maximum scope already covers /phone/.
        source: '/sw-phone.js',
        headers: [
          { key: 'Cache-Control', value: 'no-store, no-cache, must-revalidate, proxy-revalidate, max-age=0' },
        ],
      },
      {
        source: '/manifest-phone.json',
        headers: [{ key: 'Cache-Control', value: 'no-store, no-cache, must-revalidate, max-age=0' }],
      },
      {
        // Dev Studio standalone PWA pair, mirroring the mail rules: the
        // worker sits at the root and is registered for the /studio/ scope,
        // and its manifest is the workspace manifest route — both must
        // never be cached stale or the installed app pins an old identity.
        source: '/sw-dev-studio.js',
        headers: [
          { key: 'Cache-Control', value: 'no-store, no-cache, must-revalidate, proxy-revalidate, max-age=0' },
          { key: 'Service-Worker-Allowed', value: '/studio/' },
        ],
      },
      {
        source: '/manifest-dev-studio.json',
        headers: [{ key: 'Cache-Control', value: 'no-store, no-cache, must-revalidate, max-age=0' }],
      },
      {
        source: '/offline.html',
        headers: [{ key: 'Cache-Control', value: 'no-store, no-cache, must-revalidate, max-age=0' }],
      },
    ];
  },

  async rewrites() {
    return {
      beforeFiles: [
        ...legacyImageRewrites(),
      ],
      afterFiles: [],
      fallback: [],
    };
  },

  async redirects() {
    return [
      { source: '/', destination: '/dashboard', permanent: false },
      { source: '/apply', destination: 'https://www.elevateforhumanity.org/apply', permanent: false },
      { source: '/eligibility', destination: 'https://www.elevateforhumanity.org/eligibility', permanent: false },
      { source: '/about', destination: 'https://www.elevateforhumanity.org/about', permanent: false },
      { source: '/contact', destination: 'https://www.elevateforhumanity.org/contact', permanent: false },
      { source: '/testing', destination: 'https://www.elevateforhumanity.org/testing', permanent: false },
      // Shell audit 2026-12-12: marketing-site paths linked relatively from
      // Admin pages/components resolve on the Admin domain and 404 there.
      { source: '/accessibility', destination: 'https://www.elevateforhumanity.org/accessibility', permanent: false },
      { source: '/booth-rental/apply', destination: 'https://www.elevateforhumanity.org/booth-rental/apply', permanent: false },
      { source: '/cookies', destination: 'https://www.elevateforhumanity.org/cookies', permanent: false },
      { source: '/legal', destination: 'https://www.elevateforhumanity.org/legal', permanent: false },
      { source: '/legal/:path*', destination: 'https://www.elevateforhumanity.org/legal/:path*', permanent: false },
      { source: '/outcomes', destination: 'https://www.elevateforhumanity.org/outcomes', permanent: false },
      { source: '/privacy-policy', destination: 'https://www.elevateforhumanity.org/legal/privacy', permanent: false },
      { source: '/resources', destination: 'https://www.elevateforhumanity.org/resources', permanent: false },
      { source: '/start', destination: 'https://www.elevateforhumanity.org/apply', permanent: false },
      { source: '/support', destination: 'https://www.elevateforhumanity.org/support', permanent: false },
      { source: '/terms-of-service', destination: 'https://www.elevateforhumanity.org/legal/terms', permanent: false },
      { source: '/email', destination: '/mail', permanent: false },
      { source: '/invoices', destination: '/billing/invoices', permanent: false },
      // Partners-admin surfaces live on the marketing app (route group
      // (partner)); the Admin subdomain has no such route, so send staff to
      // the canonical surface instead of the Admin 404 (Dec 30 walk finding).
      { source: '/partners/admin/placements', destination: 'https://www.elevateforhumanity.org/partners/admin/placements', permanent: false },
      { source: '/announcements/new', destination: '/instructor/announcements/new', permanent: false },
      { source: '/lms/attendance', destination: '/instructor/attendance', permanent: false },
      { source: '/organization/edit', destination: '/organization/profile', permanent: false },
    ];
  },

  outputFileTracingRoot: ROOT,
  outputFileTracingExcludes: { '*': sharedStandaloneTraceExcludes },
  outputFileTracingIncludes: {
    '/api/admin/site-audit': ['app/**/*.ts','app/**/*.tsx'],
    '/api/**': [
      'lib/logger.ts',
      'lib/video/kokoro-narration-worker.mjs',
      // The lesson video renderer reaches @remotion/* only through
      // require.resolve (lib/video/remotion-host-compat.mjs) and dynamic
      // imports (lib/video/remotion-render.ts), which standalone tracing
      // cannot follow. Without these explicit includes the deployed Admin
      // cannot resolve '@remotion/renderer' and every video render fails
      // with "Cannot find module '@remotion/renderer'".
      'lib/video/remotion-host-compat.mjs',
      'node_modules/@remotion/**/*',
      'node_modules/remotion/**/*',
    ],
    '/studio/**': ['lib/logger.ts'],
  },

  serverExternalPackages: [
    '@lmnr-ai/lmnr',
    // Kokoro loads platform-specific ONNX binaries at runtime. Keep the full
    // inference stack outside webpack so Admin instrumentation never attempts
    // to parse a native `.node` binding during the production build.
    'kokoro-js',
    '@huggingface/transformers',
    'onnxruntime-node',
    'onnxruntime-common',
    'onnxruntime-web',
    'remotion', '@remotion/bundler', '@remotion/renderer',
    '@remotion/compositor-linux-x64-gnu', '@rspack/core', '@rspack/binding',
    '@rspack/binding-linux-x64-gnu', 'esbuild', '@sentry/nextjs', '@sentry/node',
    '@sentry/node-core', '@sentry/core', '@opentelemetry/api', '@opentelemetry/sdk-node',
    '@opentelemetry/instrumentation', '@opentelemetry/exporter-trace-otlp-http',
    '@opentelemetry/resources', '@opentelemetry/semantic-conventions', 'sharp', 'fontkit',
    'ws', 'tesseract.js', 'tesseract.js-core', 'pdf-parse', 'pdfjs-dist', '@napi-rs/canvas',
    'pdfkit', 'pdf-lib', '@aws-sdk/client-s3', '@aws-sdk/s3-request-presigner', 'openai',
    'ioredis', '@upstash/redis', '@upstash/ratelimit', '@sendgrid/mail',
    'nodemailer', 'resend', '@octokit/rest', '@octokit/auth-oauth-app', 'socket.io',
  ],

  devIndicators: { position: 'bottom-right' },
};

export default withBuildMemoryDefaults(adminConfig);
