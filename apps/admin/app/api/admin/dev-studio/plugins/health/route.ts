import { isGoogleDeploymentConfigured } from '@/lib/gcp/dispatch-production-workflow';
import { NextRequest } from 'next/server';
import { buildCapabilityHealth } from '@/lib/devstudio/capability-health';
import { capabilityHealthResponse } from '@/lib/devstudio/health-response';
import { hydrateProcessEnv } from '@/lib/secrets';
import { getGitHubAppToken } from '@/lib/devstudio/github-app-token';
import { gpuVideoAvailable } from '@/lib/video/gpu-video-client';
import { probeCloudflareWorkersAI, resolveAIRuntimeState } from '@/lib/ai/provider-runtime';
import { probeCloudflareControlPlane } from '@/lib/control-plane/cloudflare';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(request: NextRequest) {
  return capabilityHealthResponse(request, async () => {
    await hydrateProcessEnv();
    const githubConfigured = process.env.PARIS_GITHUB_AUTH_MODE === 'app'
      ? Boolean(await getGitHubAppToken().catch(() => null))
      : Boolean(process.env.GITHUB_TOKEN || process.env.GH_TOKEN);
    const supabaseConfigured = Boolean(
      process.env.NEXT_PUBLIC_SUPABASE_URL && process.env.SUPABASE_SERVICE_ROLE_KEY,
    );
    const [aiRuntime, cloudflareAI, cloudflareControlPlane] = await Promise.all([
      resolveAIRuntimeState(),
      probeCloudflareWorkersAI(),
      probeCloudflareControlPlane(),
    ]);
    const aiConfigured = aiRuntime.anyConfigured;
    const googleConfigured = await isGoogleDeploymentConfigured();
    const browserConfigured = Boolean(
      process.env.STUDIO_BROWSER_URL &&
      (process.env.STUDIO_BROWSER_PUBLIC_URL || process.env.NEXT_PUBLIC_STUDIO_BROWSER_URL) &&
      process.env.STUDIO_BROWSER_SECRET,
    );
    // Billing is QuickBooks + PayPal only (Stripe retired Dec 24, 2026).
    const billingConfigured = Boolean(
      (process.env.QB_CLIENT_ID && process.env.QB_CLIENT_SECRET) ||
      (process.env.PAYPAL_CLIENT_ID && process.env.PAYPAL_CLIENT_SECRET),
    );
    const gpuConfigured = Boolean(process.env.GPU_VIDEO_WORKER_URL && process.env.GPU_WORKER_SECRET);
    const gpuReady = gpuConfigured ? await gpuVideoAvailable() : false;
    return buildCapabilityHealth('plugins', [
      {
        name: 'plugin-source-access',
        passed: githubConfigured,
        required: true,
        message: githubConfigured
          ? 'Plugin source access is configured.'
          : 'GitHub access for plugin sources is missing.',
      },
      {
        name: 'supabase',
        passed: supabaseConfigured,
        required: true,
        message: supabaseConfigured
          ? 'Supabase data and auth access are configured.'
          : 'Supabase service configuration is missing.',
      },
      {
        name: 'ai-provider',
        passed: aiConfigured,
        required: true,
        message: aiConfigured
          ? 'At least one governed AI provider is configured.'
          : 'No governed AI provider is configured.',
      },
      {
        name: 'google-deployment',
        passed: googleConfigured,
        required: false,
        message: googleConfigured
          ? 'Google deployment workflow dispatch is configured.'
          : 'Google deployment workflow dispatch is not configured.',
      },
      {
        name: 'cloud-browser',
        passed: browserConfigured,
        required: false,
        message: browserConfigured
          ? 'Studio Browser runtime is configured.'
          : 'Studio Browser runtime is not configured.',
      },
      {
        name: 'billing-providers',
        passed: billingConfigured,
        required: false,
        message: billingConfigured
          ? 'Billing provider access (QuickBooks/PayPal) is configured.'
          : 'Billing provider configuration (QuickBooks/PayPal) is incomplete.',
      },
      {
        name: 'cloudflare-workers-ai',
        passed: cloudflareAI.reachable,
        required: false,
        message: cloudflareAI.detail,
      },
      {
        name: 'instructional-gpu-video',
        passed: gpuReady,
        required: false,
        message: gpuReady
          ? 'The instructional GPU renderer is configured and model-ready.'
          : gpuConfigured
            ? 'The instructional GPU renderer is configured but not ready.'
            : 'The instructional GPU renderer is not connected to Admin.',
      },
      {
        name: 'cloudflare-control-plane',
        passed: cloudflareControlPlane.reachable,
        required: false,
        message: cloudflareControlPlane.detail,
      },
    ]);
  });
}
