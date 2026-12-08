import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const providerSdkModules = [
  'lib/ai/openai-client.ts',
  'lib/ai/groq-client.ts',
  'lib/groq-client.ts',
  'lib/ai/providers/openai.ts',
  'lib/ai/providers/groq.ts',
  'lib/ai/anthropic-client.ts',
  'lib/gemini-client.ts',
];

describe('paid provider boundary', () => {
  it.each(providerSdkModules)('%s fails closed outside the paid inference gateway', (file) => {
    const source = readFileSync(file, 'utf8');
    expect(source).toContain('requirePaidInferenceContext');
    expect(source).toMatch(
      /requirePaidInferenceContext\(['"](?:openai|groq|anthropic|gemini)['"]\)/,
    );
  });

  it('keeps metered Course Builder dispatch inside an explicit authorization boundary', () => {
    const generation = readFileSync('apps/admin/app/api/admin/course-builder/route.ts', 'utf8');
    const canonicalGeneration = readFileSync(
      'apps/admin/app/api/admin/courses/generate/route.ts',
      'utf8',
    );
    expect(canonicalGeneration).toContain('createCourseAuthoringChat');
    const courseChat = readFileSync('lib/ultimate-course-builder/authoring/course-chat.ts', 'utf8');
    // POST /api/admin/generate-course is deliberately NOT in this list:
    // the Course Builder consolidation retired it to a documented 410
    // stub with zero callers (Elizabeth's ruling, 2026-12-08: the
    // retirement stands). A retired route dispatches no paid inference,
    // so there is no metered dispatch for the boundary to cover; every
    // LIVE dispatch path remains asserted below.
    const media = readFileSync('lib/video/process-video-job.ts', 'utf8');
    for (const source of [generation, courseChat]) {
      expect(source).toContain('reservePaidInference');
      expect(source).toContain('executePaidInference');
    }

    expect(media).toContain('Course Builder narration is self-hosted Kokoro.');
    expect(media).toContain('applyLockedCourseBuilderMediaPolicy(job)');
    const studioBrowser = readFileSync(
      'apps/admin/app/api/admin/dev-studio/browser/agent/route.ts',
      'utf8',
    );
    const planner = readFileSync('lib/devstudio/browser-planner.ts', 'utf8');
    expect(studioBrowser).toContain('runWithPaidInferenceContext(taskId');
    expect(planner).toContain("providerPolicy: 'canonical'");
    expect(planner).not.toContain("providerPolicy: 'owned-only'");
  });

  it('does not require paid authorization for Elevate-owned chat inference', () => {
    const service = readFileSync('lib/ai/ai-service.ts', 'utf8');
    expect(service).toContain("if (provider.name !== 'elevate') requirePaidInferenceContext('ai-chat')");
  });
});
