#!/usr/bin/env node
/**
 * Media / visual integrity gate.
 *
 * Validates local media references, canonical program imagery, key portal
 * picture coverage, production-safe legacy image rewrites, canonical live hero
 * video references, and the production rule that browser SpeechSynthesis is
 * only used as a fallback behind the shared natural-voice endpoint.
 */

import fs from 'node:fs';
import { programImageAssignments, sharedProgramImages } from '../visual/program-image-assignments.mjs';
import path from 'node:path';
import { mediaPathForOwner } from './local-media-owner.mjs';
import { fileURLToPath } from 'node:url';
import { LEGACY_IMAGE_ALIASES } from '../../lib/media/legacy-image-aliases.mjs';
import { VERIFIED_IMAGE_ALIASES } from '../../lib/media/verified-image-aliases.mjs';
import {verifiedGoogleNaturalVoiceChain} from './natural-voice-provider-contract.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '../..');
const publicDir = path.join(rootDir, 'public');
const ALL_IMAGE_ALIASES = Object.freeze({ ...LEGACY_IMAGE_ALIASES, ...VERIFIED_IMAGE_ALIASES });
let failures = 0;

function pass(message) { console.log(`✅ ${message}`); }
function fail(message) { console.error(`❌ ${message}`); failures += 1; }

function scanSourceFiles(relativeRoots, visitor) {
  const seen = new Set();
  function scanDir(dirPath) {
    if (!fs.existsSync(dirPath)) return;
    for (const entry of fs.readdirSync(dirPath, { withFileTypes: true })) {
      if (entry.name === 'node_modules' || entry.name.startsWith('.') || entry.name === 'docs' || entry.name === 'reports') continue;
      const fullPath = path.join(dirPath, entry.name);
      if (entry.isDirectory()) {
        scanDir(fullPath);
      } else if (/\.(tsx?|jsx?|mjs|cjs)$/.test(entry.name)) {
        const relative = path.relative(rootDir, fullPath);
        if (seen.has(relative)) continue;
        seen.add(relative);
        visitor(fullPath, relative, fs.readFileSync(fullPath, 'utf8'));
      }
    }
  }
  for (const rel of relativeRoots) scanDir(path.join(rootDir, rel));
}

console.log('\n── Local media references ──');
const mediaReferences = new Map();
scanSourceFiles(['app', 'apps', 'components', 'content', 'data', 'lib'], (_file, relative, content) => {
  const patterns = [
    /(?:src|poster|imageSrc|image|heroImage|cardImage|thumbnailUrl|videoUrl)\s*[=:]\s*["'`](\/(?:images|videos)\/[^"'`$}]+)["'`]/g,
    /["'`](\/(?:images|videos)\/[^"'`$}]+\.(?:png|jpe?g|webp|gif|svg|mp4|webm|mov))["'`]/g,
  ];
  for (const pattern of patterns) {
    for (const match of content.matchAll(pattern)) {
      const url = match[1];
      if (!mediaReferences.has(url)) mediaReferences.set(url, new Set());
      mediaReferences.get(url).add(relative);
    }
  }
});

const missingLocalMedia = [];
const aliasedLocalMedia = [];
for (const [url, owners] of mediaReferences) {
  if (url.startsWith('/videos/')) continue;
  // Validate each consumer independently: an app-specific public file
  // cannot satisfy another app or a shared component.
  const missingOwners = [...owners].filter((owner) => !mediaPathForOwner(rootDir, url, owner));
  if (!missingOwners.length) continue;

  const aliasTarget = ALL_IMAGE_ALIASES[url];
  if (aliasTarget) {
    if (aliasTarget === url) {
      missingLocalMedia.push({ url, owners: missingOwners, reason: 'alias points to itself' });
      continue;
    }
    // Rewrites are shared across runtime services, so their target still
    // must be canonical in root public/ (not simply present in any app).
    const aliasPath = path.join(publicDir, aliasTarget.replace(/^\//, ''));
    if (fs.existsSync(aliasPath)) {
      aliasedLocalMedia.push({ url, target: aliasTarget });
      continue;
    }
    missingLocalMedia.push({ url, owners: missingOwners, reason: `alias target ${aliasTarget} does not exist` });
    continue;
  }

  missingLocalMedia.push({ url, owners: missingOwners });
}
if (missingLocalMedia.length) {
  for (const item of missingLocalMedia) {
    const suffix = item.reason ? ` (${item.reason})` : '';
    fail(`Missing image ${item.url} referenced by ${item.owners.slice(0, 3).join(', ')}${suffix}`);
  }
} else {
  pass(`${[...mediaReferences.keys()].filter((url) => url.startsWith('/images/')).length} local image references resolve in their owning runtime public layer (${aliasedLocalMedia.length} historical paths use verified canonical rewrites)`);
}

for (const [source, destination] of Object.entries(ALL_IMAGE_ALIASES)) {
  if (!source.startsWith('/') || !destination.startsWith('/')) {
    fail(`Invalid image rewrite ${source} -> ${destination}`);
    continue;
  }
  const destinationPath = path.join(publicDir, destination.replace(/^\//, ''));
  if (!fs.existsSync(destinationPath)) fail(`Image rewrite target is missing: ${source} -> ${destination}`);
}

console.log('\n── Canonical live video coverage ──');
const videoRegistrySource = fs.readFileSync(path.join(rootDir, 'lib/video/registry.ts'), 'utf8');
const canonicalRegistryBody = videoRegistrySource.split('export const VIDEO_REGISTRY')[1]?.split('/** One marketing hero page key')[0] || '';
const liveVideoBlocks = canonicalRegistryBody
  .split(/\n\s{2}(?=['"][^'"\n]+['"]:\s*\{)/)
  .filter((block) => /status:\s*['"]live['"]/.test(block));
let parsedLiveVideos = 0;
for (const block of liveVideoBlocks) {
  const id = block.match(/id:\s*['"]([^'"]+)['"]/)?.[1] || 'unknown';
  const rawUrl = block.match(/video_url:\s*(?:`([^`]+)`|'([^']+)'|"([^"]+)")/)?.slice(1).find(Boolean);
  const thumbnail = block.match(/thumbnail_url:\s*['"]([^'"]+)['"]/)?.[1];
  if (!rawUrl) {
    fail(`Live video ${id} has no video_url`);
    continue;
  }
  parsedLiveVideos += 1;
  if (rawUrl.startsWith('/videos/')) {
    const videoPath = path.join(publicDir, rawUrl.replace(/^\//, ''));
    if (!fs.existsSync(videoPath)) fail(`Live video ${id} points to missing local asset ${rawUrl}`);
  }
  if (thumbnail?.startsWith('/images/')) {
    const posterPath = path.join(publicDir, thumbnail.replace(/^\//, ''));
    if (!fs.existsSync(posterPath)) fail(`Live video ${id} poster is missing: ${thumbnail}`);
  }
}
if (parsedLiveVideos) pass(`${parsedLiveVideos} live video registry entries have valid local/remote media contracts`);
else fail('No live entries could be parsed from the canonical video registry');

console.log('\n── Hero narration coverage ──');
const heroBannerPath = path.join(publicDir, 'data/hero-banners.json');
const heroBanners = JSON.parse(fs.readFileSync(heroBannerPath, 'utf8'));
const localHeroVoiceovers = [];
for (const [pageKey, banner] of Object.entries(heroBanners)) {
  const voiceover = typeof banner?.voiceoverSrc === 'string' ? banner.voiceoverSrc.trim() : '';
  if (!voiceover || !voiceover.startsWith('/')) continue;
  const voicePath = path.join(publicDir, voiceover.replace(/^\//, ''));
  localHeroVoiceovers.push(voiceover);
  if (!fs.existsSync(voicePath) || fs.statSync(voicePath).size === 0) {
    fail(`${pageKey}: configured hero narration is missing or empty: ${voiceover}`);
  }
}
if (localHeroVoiceovers.length && localHeroVoiceovers.every((voiceover) => {
  const voicePath = path.join(publicDir, voiceover.replace(/^\//, ''));
  return fs.existsSync(voicePath) && fs.statSync(voicePath).size > 0;
})) {
  pass(`${new Set(localHeroVoiceovers).size} configured local hero narration files resolve in public/`);
}

console.log('\n── Static program image coverage ──');
const indexSource = fs.readFileSync(path.join(rootDir, 'data/programs/index.ts'), 'utf8');
const importedProgramFiles = [...indexSource.matchAll(/from ['"]\.\/([^'"]+)['"]/g)].map((match) => match[1]);
const staticSlugs = [];
for (const file of importedProgramFiles) {
  const programPath = path.join(rootDir, 'data/programs', `${file}.ts`);
  if (!fs.existsSync(programPath)) continue;
  const source = fs.readFileSync(programPath, 'utf8');
  const slug = source.match(/\bslug:\s*['"]([^'"]+)['"]/)?.[1];
  if (slug) staticSlugs.push(slug);
}

const imageRegistrySource = fs.readFileSync(path.join(rootDir, 'lib/images/programImages.ts'), 'utf8');
const registryBody = imageRegistrySource.split('export const PROGRAM_IMAGES')[1]?.split('export function getProgramCardImage')[0] || '';
const registrySlugs = new Set(
  [...registryBody.matchAll(/^\s*(?:'([^']+)'|([A-Za-z0-9_-]+)):\s*\{/gm)]
    .map((match) => match[1] || match[2])
    .filter(Boolean),
);
const unmappedPrograms = [...new Set(staticSlugs)].filter((slug) => !registrySlugs.has(slug));
if (unmappedPrograms.length) fail(`Static programs missing PROGRAM_IMAGES entries: ${unmappedPrograms.join(', ')}`);
else pass(`${new Set(staticSlugs).size} static program slugs have canonical card/hero imagery`);

const duplicateProgramImages = sharedProgramImages(programImageAssignments(imageRegistrySource));
if (duplicateProgramImages.length) {
  fail(`Duplicate image assignments across PROGRAM_IMAGES entries: ${duplicateProgramImages.map(({path, owners}) => `${path} (${owners.join(', ')})`).join('; ')}`);
} else {
  pass('PROGRAM_IMAGES does not reuse a card/hero asset across unrelated entries');
}

console.log('\n── Portal picture coverage ──');
const portalRequirements = [
  ['Learner', 'apps/lms/app/lms/(app)/dashboard/page.tsx', ['<Image', 'getProgramCardImage', 'learningTools']],
  ['Apprentice', 'apps/lms/app/apprentice/page.tsx', ['<Image', 'getProgramHeroImage', 'Apprentice tools']],
  ['Host Shop', 'apps/lms/app/host-shop/dashboard/HostShopDashboardView.tsx', ['<Image', '<HostShopWelcome', 'shopName']],
  ['Host Shop welcome', 'components/host-shop/HostShopWelcome.tsx', ['<Image', '<VisualDashboardOrientation', 'audience="host-shop"', 'href="/host-shop/orientation"']],
  // The page delegates every holder mode to the shared workspace component;
  // validate the implementation owner instead of the thin route entrypoint.
  ['Program Holder', 'components/program-holder/ProgramHolderWorkspaceView.tsx', ['<Image', 'getProgramCardImage', 'function ProgramCards', 'courseAssignments']],
];
for (const [name, relPath, markers] of portalRequirements) {
  const source = fs.readFileSync(path.join(rootDir, relPath), 'utf8');
  const missing = markers.filter((marker) => !source.includes(marker));
  if (missing.length) fail(`${name} dashboard missing picture contract markers: ${missing.join(', ')}`);
  else pass(`${name} dashboard has picture-backed hero/program/workspace treatment`);
}

console.log('\n── Natural voice policy ──');
const browserSpeechUses = [];
scanSourceFiles(['apps', 'components', 'lib'], (_file, relative, content) => {
  if (/new\s+SpeechSynthesisUtterance\s*\(/.test(content) || /(?:window\.)?speechSynthesis\.speak\s*\(/.test(content)) browserSpeechUses.push(relative);
});
const allowedFallback = 'components/voice/useNaturalVoice.ts';
const unauthorizedBrowserSpeech = browserSpeechUses.filter((relative) => relative !== allowedFallback);
if (unauthorizedBrowserSpeech.length) {
  fail(`Browser SpeechSynthesis bypasses the shared voice fallback: ${unauthorizedBrowserSpeech.join(', ')}`);
} else if (browserSpeechUses.length === 1) {
  const fallbackSource = fs.readFileSync(path.join(rootDir, allowedFallback), 'utf8');
  const hasNaturalEndpoint = fallbackSource.includes('/api/voice/natural');
  const hasFallback = /SpeechSynthesisUtterance|speechSynthesis\.speak/.test(fallbackSource);
  if (!hasNaturalEndpoint || !hasFallback) fail('Shared voice hook does not enforce natural-TTS-first browser fallback behavior');
  else pass('Browser SpeechSynthesis is confined to the shared natural-voice failure fallback');
} else {
  pass('No production source uses browser SpeechSynthesis for spoken output');
}

const naturalRoute = fs.readFileSync(path.join(rootDir, 'lib/ai/natural-voice-route.ts'), 'utf8');
const cachedGoogleVoice = fs.readFileSync(path.join(rootDir, 'lib/ai/saved-google-speech.ts'), 'utf8');
const googleVoice = fs.readFileSync(path.join(rootDir, 'lib/ai/google-natural-voice.ts'), 'utf8');
if (!verifiedGoogleNaturalVoiceChain({route:naturalRoute,saved:cachedGoogleVoice,google:googleVoice})) {
  fail('Natural voice must call the canonical Google provider directly or through the private speech cache');
} else {
  pass('Shared natural AI voice handler uses the canonical Google provider with verified cache boundaries');
}

console.log('\n────────────────────────────');
if (failures) {
  console.error(`\n❌ Media integrity FAILED — ${failures} issue(s).\n`);
  process.exit(1);
}
console.log('\n✅ Media / visual integrity PASSED.\n');
