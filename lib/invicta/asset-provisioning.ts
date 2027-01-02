/**
 * Shared asset provisioning — the platform's governing rule for
 * built deliverables (owner principle, Dec 28, 2026, 10:12 PM ET):
 * "Make it that the job doesn't fail, and if it needs something,
 * we create what it needs."
 *
 * One mechanism, three consumers — the Studio platform-job
 * pipeline (customer-platform-executor.ts), the Website Builder's
 * picture pipeline (lib/website-builder/asset-engine) and the
 * Course Builder's image helpers (lib/ai/image-generator.ts) all
 * create pictures through the capability this module wraps:
 * Invicta's existing image creation (lib/invicta/media.ts →
 * lib/ai/image-generator → the configured image providers),
 * metered exactly as image creation already meters.
 *
 * The rule, as code:
 *   (1) NEEDS MANIFEST — a build's plan declares everything the
 *       finished deliverable requires. A plan may declare assets
 *       explicitly ({path, prompt, customerOwn}); any local image
 *       reference a delivered file makes that is not itself
 *       delivered is ALSO a manifest need, derived here — nothing
 *       the deliverable references may live outside the manifest.
 *   (2) SELF-PROVISIONING — before judgment, the pipeline walks
 *       the manifest and CREATES whatever is missing and
 *       creatable through the platform's own capabilities,
 *       delivering each created thing as a real file in the
 *       package. Today the creatable kind is 'image'; the kind
 *       registry is the extension point for future kinds.
 *   (3) IN-JOB CORRECTION — defects the provisioning cannot cure
 *       are named back inside the same job (the caller's bounded
 *       correction loop), never shipped and never silently failed.
 *   (4) FAILURE AS LAST RESORT — a job fails only when a need is
 *       genuinely not creatable/correctable.
 *
 * THE HONEST BOUNDARY lives in `isCustomerOwnNeed` and the
 * `standIn` flag on ProvisionedAsset: a customer's OWN real-world
 * material — their actual logo, a photo of their real storefront
 * or their face — cannot be truthfully fabricated. For that class
 * the pipeline still creates a picture, but it is recorded as a
 * clearly-labeled STAND-IN, the build completes around it, and
 * the job's own record carries the one swap the customer can make
 * (replace that one file with their real one). It is never
 * presented as their real material, and never a silent failure.
 */

import { localReferenceTarget } from './rendered-content';

export const IMAGE_FILE_EXTENSIONS = ['jpg', 'jpeg', 'png', 'webp', 'gif'] as const;

export function isImagePath(path: string): boolean {
  const ext = path.split('.').pop()?.toLowerCase() ?? '';
  return (IMAGE_FILE_EXTENSIONS as readonly string[]).includes(ext);
}

export function imageContentType(path: string): string {
  const ext = path.split('.').pop()?.toLowerCase() ?? '';
  switch (ext) {
    case 'jpg':
    case 'jpeg':
      return 'image/jpeg';
    case 'webp':
      return 'image/webp';
    case 'gif':
      return 'image/gif';
    default:
      return 'image/png';
  }
}

/** One declared need from a build plan's manifest. */
export interface AssetNeed {
  /** Package-relative path the deliverable references. */
  path: string;
  /** Creatable kind. 'image' is the kind the platform creates today. */
  kind: 'image';
  /** What the picture must show, in the customer's brief's own terms. */
  prompt: string;
  /** True when the need names the customer's OWN real-world material
   * (their logo, their storefront, their face): provisioned as a
   * labeled stand-in, never as the real thing. */
  customerOwn: boolean;
}

const CUSTOMER_OWN_PATTERN =
  /\b(logo|storefront|shop front|my (photo|picture|face|shop|store|building)|our (building|shop|store) (front|exterior)|headshot|portrait of (me|the owner))\b/i;

export function isCustomerOwnNeed(text: string): boolean {
  return CUSTOMER_OWN_PATTERN.test(text);
}

/** Parse the manifest a plan declared (`assets` beside `files`).
 * Malformed entries are ignored here — the caller's gates judge
 * the deliverable itself; a declared asset that never arrives is
 * still caught as an unresolved reference. */
export function parseDeclaredAssets(raw: unknown): AssetNeed[] {
  if (!Array.isArray(raw)) return [];
  const needs: AssetNeed[] = [];
  const seen = new Set<string>();
  for (const entry of raw as Array<Record<string, unknown>>) {
    const path = typeof entry?.path === 'string' ? entry.path.trim() : '';
    const prompt = typeof entry?.prompt === 'string' ? entry.prompt.trim() : '';
    if (!path || !prompt || !isImagePath(path) || seen.has(path)) continue;
    seen.add(path);
    needs.push({
      path,
      kind: 'image',
      prompt: prompt.slice(0, 1000),
      customerOwn: entry?.customerOwn === true || isCustomerOwnNeed(`${path} ${prompt}`),
    });
  }
  return needs;
}

/**
 * Derive manifest needs from unresolved references (`from -> ref`
 * strings, the phantom gate's own format): every unresolved IMAGE
 * reference is a creatable need. The picture prompt is built from
 * the goal's own words plus the alt text the page itself gave the
 * image, so the created picture is the picture the page asked for.
 */
export function deriveImageNeeds(
  unresolved: readonly string[],
  files: readonly { path: string; content: string }[],
  goal: string,
): AssetNeed[] {
  const needs: AssetNeed[] = [];
  const seen = new Set<string>();
  for (const entry of unresolved) {
    const separator = entry.indexOf(' -> ');
    if (separator < 0) continue;
    const from = entry.slice(0, separator);
    const ref = entry.slice(separator + 4).trim();
    // Use the same repository path as the delivery gate, keeping the raw URL for alt text.
    const path = localReferenceTarget(ref, from);
    if (!path || !isImagePath(path) || seen.has(path)) continue;
    seen.add(path);
    let alt = '';
    for (const file of files) {
      if (!/\.html?$/i.test(file.path)) continue;
      const escaped = ref.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      const match = new RegExp(`<img[^>]*src\\s*=\\s*["']${escaped}["'][^>]*>`, 'i').exec(file.content)
        ?? new RegExp(`<img[^>]*alt\\s*=\\s*"([^"]+)"[^>]*src\\s*=\\s*["']${escaped}["']`, 'i').exec(file.content);
      const altMatch = match ? /alt\s*=\s*"([^"]+)"/i.exec(match[0]) : null;
      if (altMatch) { alt = altMatch[1]; break; }
    }
    const subject = alt || ref.replace(/[-_]+/g, ' ').replace(/\.(jpe?g|png|webp|gif)$/i, '');
    needs.push({
      path,
      kind: 'image',
      prompt: `Photograph for a customer's page: ${subject}. Context from the customer's own brief: ${goal.slice(0, 600)}`,
      customerOwn: isCustomerOwnNeed(`${ref} ${subject}`),
    });
  }
  return needs;
}

/** A created asset, delivered as real bytes inside the package. */
export interface ProvisionedAsset {
  path: string;
  bytes: Buffer;
  contentType: string;
  /** The prompt the picture was created from (the job's record). */
  prompt: string;
  /** Credits the creation was metered at (image creation's own metering). */
  creditsCharged: number;
  /** True when this picture stands in for the customer's own
   * real-world material — labeled as such on the job's record,
   * with the one swap the customer can make. */
  standIn: boolean;
}

/** The image-creation capability, as the builders consume it.
 * Implementations resolve to the created image's bytes; a throw
 * means the need could not be created by this capability. */
export type CreateImageBytes = (
  prompt: string,
) => Promise<{ bytes: Buffer; contentType: string; creditsCharged: number }>;

/**
 * Walk the manifest and create every missing creatable need.
 * Needs already delivered are skipped; needs whose creation
 * fails are returned as `uncreated` so the caller can name them
 * into its in-job correction loop (or, at the bound, fail
 * honestly) — this function never fabricates a placeholder and
 * never throws for a single need.
 */
export async function provisionAssets(input: {
  needs: readonly AssetNeed[];
  deliveredPaths: ReadonlySet<string>;
  createImage: CreateImageBytes;
}): Promise<{
  provisioned: ProvisionedAsset[];
  uncreated: AssetNeed[];
  /** Why each uncreated need could not be created, in bounded
   * words (Dec 30, 2026: a Studio job's picture creation failed
   * on every turn of a live proof and the reason existed nowhere
   * — this function swallowed it, the job's record showed only
   * that nothing was created, and the diagnosis had to stop at
   * the shape. Callers record the reason on the job's own record;
   * a failure nobody can read cannot be fixed at the root). */
  failures: Array<{ path: string; reason: string }>;
}> {
  const provisioned: ProvisionedAsset[] = [];
  const uncreated: AssetNeed[] = [];
  const failures: Array<{ path: string; reason: string }> = [];
  for (const need of input.needs) {
    if (input.deliveredPaths.has(need.path)) continue;
    if (need.kind !== 'image') { uncreated.push(need); failures.push({ path: need.path, reason: 'kind ' + need.kind + ' is not creatable' }); continue; }
    try {
      const created = await input.createImage(need.prompt);
      if (!created.bytes.length) { uncreated.push(need); failures.push({ path: need.path, reason: 'image creation returned no bytes' }); continue; }
      provisioned.push({
        path: need.path,
        bytes: created.bytes,
        contentType: created.contentType || imageContentType(need.path),
        prompt: need.prompt,
        creditsCharged: created.creditsCharged,
        standIn: need.customerOwn,
      });
    } catch (cause) {
      uncreated.push(need);
      failures.push({
        path: need.path,
        reason: (cause instanceof Error ? cause.message : String(cause)).slice(0, 200),
      });
    }
  }
  return { provisioned, uncreated, failures };
}

/** The swap note recorded for a stand-in, in the customer's words. */
export function standInSwapNote(asset: ProvisionedAsset): string {
  return `The picture at ${asset.path} is a stand-in we created so your page is complete — it is not your real material. Swap it any time by replacing that one file with your own.`;
}
