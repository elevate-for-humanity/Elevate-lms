// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const observations: Record<string, unknown>[] = [];
vi.mock('@/lib/ai/runtime/supervision', () => ({
  recordParisObservation: vi.fn(async (event: Record<string, unknown>) => {
    observations.push(event);
  }),
}));

import { ChunkedGenerationError, chunkFitTokens, executeChunk } from '@/lib/ai/chunked-generation';
import type { ChunkTurnInput } from '@/lib/ai/chunked-generation';
import {
  buildPageChunkSpec,
  generateSiteChunked,
  planJsonFromContent,
  sectionsFromOutcome,
  type SitePagePlan,
} from '@/lib/website-builder/chunked-site-generation';
import { readWebsiteDesign } from '@/lib/website-builder/design-choices';

/**
 * Paul's kit shape: an 8,480-character customer brief, executive design
 * direction. The brief text is synthesized to the exact length and
 * structure of the preserved kit (~/workspace/paul-generator-preview/
 * paul-generate-request.json) so the chunked path walks the same shape
 * the production rerun will.
 */
function paulShapedBrief(): string {
  const paragraphs = [
    'Paul McIntosh is an executive leader, educator and community builder based in Indianapolis, Indiana. His professional portfolio spans workforce development, program leadership, mentorship and community transformation, with a career built on opening doors for people who are ready to work and ready to grow.',
    'As Executive Director, Paul leads training and placement initiatives that connect adults to careers in healthcare, skilled trades, technology and business services. He partners with employers, schools and community organizations to design pathways that move participants from orientation to credential to employment.',
    'Paul is also an accomplished musician and media producer. His music and media work includes live performance, recording and community events that bring people together across generations. He believes creative work and career work strengthen each other: discipline, practice and presentation carry from the stage to the workplace.',
    'His leadership philosophy is simple: building people, creating opportunities, transforming communities. Every program he runs is measured by whether participants leave with a credential, a plan and a network that keeps working for them after graduation.',
    'Services offered through his office include program direction, workforce partnership development, student recruitment and advising, employer engagement, workshop facilitation and keynote speaking on leadership, perseverance and second chances.',
    'Paul is available for partnership conversations, program consultations and speaking engagements. Reach his office through Elevate for Humanity in Indianapolis. Portfolio, resume and references are available on request, and his team responds to every serious inquiry personally.',
  ];
  let brief = paragraphs.join('\n\n');
  const filler =
    ' Every initiative is documented, measured and improved in the open, with participants and partners at the table.';
  while (brief.length < 8480) brief += filler;
  return brief.slice(0, 8480);
}

const brief = paulShapedBrief();
const designPreferences = readWebsiteDesign({ template: 'executive' });
const structuredBrief = JSON.stringify(
  {
    websiteFor: 'business or organization',
    businessName: 'Paul McIntosh',
    siteOwnerType: 'business',
    brief,
    designPreferences,
    designDirection: 'executive',
  },
  null,
  2,
);

const SHELL = {
  branding: {
    primaryColor: '#123729',
    secondaryColor: '#9d783a',
    accentColor: '#9d783a',
    backgroundColor: '#fffdf7',
    textColor: '#17251c',
    logoText: 'Paul McIntosh',
    logoImage: '',
    tagline: 'Building People. Creating Opportunities. Transforming Communities.',
  },
  contact: { email: 'pmcintosh0687@gmail.com', phone: '(463) 302-8802', address: '', hours: [] },
  footer: {
    showLogo: false,
    layout: 'stacked',
    socialLinks: [],
    showContactDetails: false,
    linkGroups: [{ label: 'Company', pageIds: ['home', 'about', 'leadership', 'music-media', 'contact'] }],
  },
  seo: { title: 'Paul McIntosh', description: 'Executive leader and community builder in Indianapolis.', keywords: ['leadership', 'workforce'] },
  navigationGroups: [{ label: 'Explore', pageIds: ['home', 'about', 'leadership', 'music-media', 'contact'] }],
};

const PLAN_A_PAGES = [
  { id: 'home', slug: '/', title: 'Home', sections: ['hero', 'rich_text', 'features', 'cta'] },
  { id: 'about', slug: '/about', title: 'About', sections: ['hero', 'rich_text', 'team'] },
  { id: 'leadership', slug: '/leadership', title: 'Leadership', sections: ['hero', 'rich_text', 'features'] },
  { id: 'contact', slug: '/contact', title: 'Contact', sections: ['hero', 'contact_form'] },
];
const PLAN_B_PAGES = [
  { id: 'music-media', slug: '/music-media', title: 'Music & Media', sections: ['hero', 'rich_text', 'gallery'] },
];
const ALL_PAGES = [...PLAN_A_PAGES, ...PLAN_B_PAGES];
const sectionTypesByPage = new Map(ALL_PAGES.map((page) => [page.id, page.sections]));

function planPageJson(page: (typeof ALL_PAGES)[number]) {
  return {
    id: page.id,
    slug: page.slug,
    title: page.title,
    navLabel: page.title,
    showInNavigation: true,
    seo: { title: page.title, description: `${page.title} — Paul McIntosh`, keywords: ['paul mcintosh'] },
    briefExcerpt: `Facts for the ${page.title} page, distilled from the submitted brief.`,
    sections: page.sections.map((type) => ({ type, purpose: `${type} for ${page.title}` })),
  };
}

function chunkIdOf(input: ChunkTurnInput): string {
  return input.correlationId.split(':chunk:')[1]?.replace(/:retry\d+$/, '') ?? '';
}

function fakeRunner(failOnce: Set<string> = new Set()) {
  const calls: ChunkTurnInput[] = [];
  const attempts = new Map<string, number>();
  const runTurn = async (input: ChunkTurnInput) => {
    calls.push(input);
    const chunkId = chunkIdOf(input);
    const n = (attempts.get(chunkId) ?? 0) + 1;
    attempts.set(chunkId, n);
    if (failOnce.has(chunkId) && n === 1) throw new Error('simulated transient chunk failure');
    if (chunkId.startsWith('distill-')) {
      return { content: '- Paul McIntosh, executive leader in Indianapolis\n- Workforce development, program leadership, mentorship\n- Contact: pmcintosh0687@gmail.com, (463) 302-8802' };
    }
    if (chunkId === 'shell') return { content: JSON.stringify(SHELL) };
    if (chunkId === 'plan-a') {
      return { content: JSON.stringify({ pages: PLAN_A_PAGES.slice(0, 2).map(planPageJson), morePages: true }) };
    }
    if (chunkId === 'plan-b') {
      return { content: JSON.stringify({ pages: PLAN_A_PAGES.slice(2).map(planPageJson), morePages: true }) };
    }
    if (chunkId === 'plan-c') {
      return { content: JSON.stringify({ pages: PLAN_B_PAGES.map(planPageJson), morePages: false }) };
    }
    if (chunkId.startsWith('page:')) {
      const pageId = chunkId.split(':')[1];
      const types = sectionTypesByPage.get(pageId) ?? [];
      return {
        content: JSON.stringify({
          sections: types.map((type, index) => ({
            type,
            content: { title: `${pageId}:${type}:${index}` },
            settings: {},
          })),
        }),
      };
    }
    throw new Error(`unexpected chunk ${chunkId}`);
  };
  return { calls, attempts, runTurn };
}

const input = (runTurn: (input: ChunkTurnInput) => Promise<{ content: string }>) => ({
  structuredBrief,
  businessName: 'Paul McIntosh',
  designPreferences,
  designDirection: 'executive',
  jobId: 'sitegen:test',
  runTurn,
});

describe('chunked website generation — Paul kit shape', () => {
  beforeEach(() => {
    observations.length = 0;
    vi.stubEnv('ELEVATE_LLM_TIMEOUT_MS', '270000');
  });
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it('fixture brief is exactly 8,480 characters', () => {
    expect(brief).toHaveLength(8480);
  });

  it('walks shell -> plan -> per-page chunks and assembles a complete site', async () => {
    const { calls, runTurn } = fakeRunner();
    const { generated, jobId, chunks } = await generateSiteChunked(input(runTurn));

    expect(jobId).toBe('sitegen:test');
    // Every chunk was dispatched inside the dispatch budget at the
    // calibrated rates — the property the single-shot turn violated.
    for (const call of calls) {
      expect(call.correlationId.startsWith('sitegen:test:chunk:')).toBe(true);
      expect(call.maxTokens).toBeLessThanOrEqual(chunkFitTokens(call.messages, 270_000));
      expect(call.maxTokens).toBeGreaterThanOrEqual(384);
    }
    expect(calls.map(chunkIdOf)).toEqual([
      'shell',
      'plan-a',
      'plan-b',
      'plan-c',
      'page:home',
      'page:about',
      'page:leadership',
      'page:contact',
      'page:music-media',
    ]);
    expect(chunks).toHaveLength(9);

    // Assembly: shell fields carried through untouched.
    expect(generated.branding).toEqual(SHELL.branding);
    expect(generated.contact).toEqual(SHELL.contact);
    expect(generated.footer).toEqual(SHELL.footer);
    expect(generated.seo).toEqual(SHELL.seo);
    expect(generated.navigationGroups).toEqual(SHELL.navigationGroups);

    // Assembly completeness: every planned page present, in plan
    // order, with every planned section exactly once, in order.
    const pages = generated.pages as { id: string; slug: string; sections: { type: string; content: { title: string } }[] }[];
    expect(pages.map((page) => page.id)).toEqual(ALL_PAGES.map((page) => page.id));
    const markers = new Set<string>();
    for (const page of pages) {
      const expectedTypes = sectionTypesByPage.get(page.id) ?? [];
      expect(page.sections.map((section) => section.type)).toEqual(expectedTypes);
      for (const section of page.sections) {
        expect(markers.has(section.content.title)).toBe(false);
        markers.add(section.content.title);
      }
    }
    expect(markers.size).toBe(ALL_PAGES.reduce((total, page) => total + page.sections.length, 0));

    // Ledger spine: job started, assembly, job completed — the chunks
    // themselves are the ai.chat rows under the same correlation id.
    expect(observations).toEqual([
      expect.objectContaining({ operation: 'ai.chunked_generation', status: 'running', correlationId: 'sitegen:test' }),
      expect.objectContaining({ operation: 'ai.chunked_generation.assembly', status: 'completed', correlationId: 'sitegen:test:assembly' }),
      expect.objectContaining({ operation: 'ai.chunked_generation', status: 'completed', correlationId: 'sitegen:test' }),
    ]);
  });

  it('retries only the failed page chunk and still completes the site', async () => {
    const { attempts, runTurn } = fakeRunner(new Set(['page:about']));
    const { generated } = await generateSiteChunked(input(runTurn));

    expect(attempts.get('page:about')).toBe(2);
    expect(attempts.get('page:home')).toBe(1);
    expect(attempts.get('shell')).toBe(1);
    expect((generated.pages as unknown[]).length).toBe(ALL_PAGES.length);
  });

  it('resumes from completed chunks without re-running them', async () => {
    const { calls, runTurn } = fakeRunner();
    const completed = new Map<string, string>([['shell', JSON.stringify(SHELL)]]);
    const { generated } = await generateSiteChunked({ ...input(runTurn), completedChunks: completed });

    expect(calls.map(chunkIdOf)).not.toContain('shell');
    expect(generated.branding).toEqual(SHELL.branding);
    expect((generated.pages as unknown[]).length).toBe(ALL_PAGES.length);
  });

  it('pauses cleanly at the caller budget with every finished chunk checkpointed, then resumes to completion', async () => {
    const checkpointed = new Map<string, string>();
    const first = fakeRunner();
    let completedCount = 0;
    await expect(
      generateSiteChunked({
        ...input(first.runTurn),
        shouldPause: () => completedCount >= 2,
        onChunkComplete: (outcome) => {
          if (typeof outcome.content === 'string') {
            checkpointed.set(outcome.id, outcome.content);
            completedCount += 1;
          }
        },
      }),
    ).rejects.toMatchObject({ code: 'CHUNK_PAUSED' });

    // The pause stopped the job between chunks: exactly the two
    // finished chunks ran, both were checkpointed, and the ledger
    // records the job as still running — never as failed.
    expect(first.calls.map(chunkIdOf)).toEqual(['shell', 'plan-a']);
    expect([...checkpointed.keys()]).toEqual(['shell', 'plan-a']);
    expect(observations).toContainEqual(
      expect.objectContaining({ operation: 'ai.chunked_generation', status: 'running', correlationId: 'sitegen:test' }),
    );
    expect(observations).not.toContainEqual(
      expect.objectContaining({ operation: 'ai.chunked_generation', status: 'failed', correlationId: 'sitegen:test' }),
    );

    // Resuming from the checkpoints completes the site without
    // re-running (or re-billing) the finished passes.
    const second = fakeRunner();
    const { generated } = await generateSiteChunked({
      ...input(second.runTurn),
      completedChunks: checkpointed,
    });
    expect(second.calls.map(chunkIdOf)).not.toContain('shell');
    expect(second.calls.map(chunkIdOf)).not.toContain('plan-a');
    expect((generated.pages as unknown[]).length).toBe(ALL_PAGES.length);
    expect(generated.branding).toEqual(SHELL.branding);
  });

  it('refuses fast and named when even a distill slice cannot fit the window', async () => {
    vi.stubEnv('ELEVATE_LLM_TIMEOUT_MS', '60000');
    const { calls, runTurn } = fakeRunner();
    await expect(generateSiteChunked(input(runTurn))).rejects.toMatchObject({
      code: 'CHUNK_CANNOT_FIT',
      chunkId: 'shell',
    });
    expect(calls).toHaveLength(0);
    expect(observations).toContainEqual(
      expect.objectContaining({ operation: 'ai.chunked_generation', status: 'failed', correlationId: 'sitegen:test' }),
    );
    expect(new ChunkedGenerationError('CHUNK_CANNOT_FIT', 'x')).toBeInstanceOf(Error);
  });

  it('distills the brief when the shell cannot fit it whole, then generates', async () => {
    vi.stubEnv('ELEVATE_LLM_TIMEOUT_MS', '210000');
    const { calls, runTurn } = fakeRunner();
    const { generated, chunks } = await generateSiteChunked(input(runTurn));
    const chunkIds = calls.map((call) => chunkIdOf(call));
    expect(chunkIds.some((id) => id.startsWith('distill-'))).toBe(true);
    expect(chunkIds).toContain('shell');
    expect(generated.pages).toHaveLength(5);
    expect(chunks.some((chunk) => chunk.id.startsWith('distill-'))).toBe(true);
  });

  it('merges a split plan-a outcome instead of dying on its missing content', async () => {
    // Regression (live job fcfe7de0, Dec 25, 2026): at the production
    // window, plan-a's desired completion could not fit, so the chunk
    // engine split it into section-group halves, each returning a
    // partial {pages:[...]} object. The caller read outcome.content,
    // found none, and failed the whole job after two successful model
    // turns ("Page plan chunk returned no content"). Drive the split
    // for real: a shrunken window forces the engine's split seam, and
    // the section prompt inside each half names its page subset.
    vi.stubEnv('ELEVATE_LLM_TIMEOUT_MS', '165000');
    const calls: ChunkTurnInput[] = [];
    const runTurn = async (turn: ChunkTurnInput) => {
      calls.push(turn);
      const chunkId = chunkIdOf(turn);
      if (chunkId.startsWith('distill-')) {
        return { content: '- Paul McIntosh, executive leader in Indianapolis\n- Workforce development and mentorship' };
      }
      if (chunkId === 'shell') return { content: JSON.stringify(SHELL) };
      if (chunkId === 'plan-a') {
        throw new Error('plan-a should have split at this window');
      }
      if (chunkId.startsWith('plan-a')) {
        // The plan split seam halves the group (2 pages -> 1 + 1):
        // g1 plans the first page, g2 the second. The halves cannot
        // see each other's choices, so both may lead with Home — the
        // caller's slug dedupe keeps the first occurrence.
        const group = chunkId === 'plan-a:g1' ? PLAN_A_PAGES.slice(0, 1) : PLAN_A_PAGES.slice(1, 2);
        return { content: JSON.stringify({ pages: group.map(planPageJson), morePages: true }) };
      }
      if (chunkId === 'plan-b') {
        return { content: JSON.stringify({ pages: PLAN_A_PAGES.slice(2).map(planPageJson), morePages: true }) };
      }
      if (chunkId === 'plan-c') {
        return { content: JSON.stringify({ pages: PLAN_B_PAGES.map(planPageJson), morePages: false }) };
      }
      if (chunkId.startsWith('page:')) {
        const pageId = chunkId.split(':')[1];
        const types = sectionTypesByPage.get(pageId) ?? [];
        return {
          content: JSON.stringify({
            sections: types.map((type, index) => ({ type, content: { title: `${pageId}:${type}:${index}` }, settings: {} })),
          }),
        };
      }
      throw new Error(`unexpected chunk ${chunkId}`);
    };
    const { generated } = await generateSiteChunked({ ...input(runTurn), timeoutMs: 165_000 });
    expect(calls.map(chunkIdOf).filter((id) => id.startsWith('plan-a'))).toEqual(['plan-a:g1', 'plan-a:g2']);
    expect((generated.pages as { id: string }[]).map((page) => page.id)).toEqual(ALL_PAGES.map((page) => page.id));
  });

  it('namespaces second-pass distill chunks so a resumed digest cannot collide with the first pass', async () => {
    // Regression (latent, found in the fcfe7de0 code read): the second
    // distillation pass re-sliced the first pass's digest but reused
    // chunk ids distill-1..N — on the durable-job path the checkpoint
    // map would hand first-pass content back for second-pass slices.
    // A window tight enough to force two passes must show distill-p2-*
    // ids, and no id may repeat across passes.
    vi.stubEnv('ELEVATE_LLM_TIMEOUT_MS', '165000');
    const { calls, runTurn } = fakeRunner();
    // Make the first-pass digest long: every distill turn returns a
    // long bullet block, so the joined digest exceeds the slice size
    // and a second pass runs.
    const longRunner = async (turn: ChunkTurnInput) => {
      const result = await runTurn(turn);
      if (chunkIdOf(turn).startsWith('distill-')) {
        return { content: Array.from({ length: 60 }, (_, i) => `- Fact line ${i} about Paul McIntosh and Elevate for Humanity programs`).join('\n') };
      }
      return result;
    };
    await generateSiteChunked({ ...input(longRunner), timeoutMs: 165_000 });
    const distillIds = calls.map(chunkIdOf).filter((id) => id.startsWith('distill-'));
    expect(distillIds.some((id) => id.startsWith('distill-p2-'))).toBe(true);
    expect(new Set(distillIds).size).toBe(distillIds.length);
  });

  it('splits a page into section groups when the page cannot fit whole, losing and duplicating nothing', async () => {
    const page: SitePagePlan = {
      id: 'home',
      slug: '/',
      title: 'Home',
      briefExcerpt: 'Facts for the home page.',
      sections: ['hero', 'rich_text', 'features', 'services', 'faq', 'cta'].map((type) => ({ type })),
    };
    const calls: ChunkTurnInput[] = [];
    const runTurn = async (turn: ChunkTurnInput) => {
      calls.push(turn);
      const match = /Write ONLY these sections of the page, in this order: (\[[^\]]*\])/.exec(
        turn.messages[turn.messages.length - 1].content,
      );
      const types = match ? (JSON.parse(match[1]) as string[]) : [];
      return {
        content: JSON.stringify({
          sections: types.map((type) => ({ type, content: { title: type }, settings: {} })),
        }),
      };
    };
    const spec = buildPageChunkSpec(input(runTurn), SHELL, page);
    // A 165s window leaves ~459 completion tokens for this prompt: the
    // whole page (desired 1000) cannot fit, so the spec must split.
    const outcome = await executeChunk(spec, { jobId: 'splitjob', runTurn, timeoutMs: 165_000 });

    expect(outcome.content).toBeUndefined();
    expect(outcome.children?.length).toBeGreaterThan(1);
    expect(sectionsFromOutcome(outcome).map((section) => (section as { type: string }).type)).toEqual(
      page.sections.map((section) => section.type),
    );
    expect(calls.length).toBeGreaterThan(1);
    for (const call of calls) {
      expect(call.maxTokens).toBeLessThanOrEqual(chunkFitTokens(call.messages, 165_000));
    }
  });
});

describe('planJsonFromContent — tolerant plan envelope', () => {
  it('accepts the canonical {pages, morePages} object', () => {
    expect(planJsonFromContent('{"pages":[{"id":"home"}],"morePages":true}')).toEqual({
      pages: [{ id: 'home' }],
      morePages: true,
    });
  });

  it('accepts a bare pages array at top level', () => {
    expect(planJsonFromContent('[{"id":"home"}]')).toEqual({ pages: [{ id: 'home' }], morePages: false });
  });

  it('accepts the plan nested one level under a wrapper key', () => {
    expect(planJsonFromContent('{"plan":{"pages":[{"id":"home"}],"morePages":false}}')).toEqual({
      pages: [{ id: 'home' }],
      morePages: false,
    });
  });

  it('accepts a fenced JSON block', () => {
    expect(planJsonFromContent('```json\n{"pages":[],"morePages":false}\n```')).toEqual({
      pages: [],
      morePages: false,
    });
  });

  it('rejects truncated JSON, prose, and objects without a pages array', () => {
    expect(planJsonFromContent('{"pages":[{"id":"home","seo":{"title":"Paul')).toBeNull();
    expect(planJsonFromContent('Here is the plan you asked for.')).toBeNull();
    expect(planJsonFromContent('{"sections":[]}')).toBeNull();
    expect(planJsonFromContent('42')).toBeNull();
  });
});
