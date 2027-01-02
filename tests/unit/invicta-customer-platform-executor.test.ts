// @vitest-environment node
import { test } from 'vitest';
import assert from 'node:assert/strict';
import {
  prepareCustomerPlatformJob, publishCustomerPlatformJob,
  type PlatformJob, type PlatformTurnRecord,
} from '@/lib/invicta/customer-platform-executor';

const uid = (n: number) => '00000000-0000-0000-0000-' + String(n).padStart(12, '0');

const MABEL_GOAL = "Build a one-page website for Mabel's Oven, a small bakery at 214 West Main Street. The page needs: a hero photo of fresh bread and pastries, the bakery name in big letters, a menu section listing sourdough loaf $8, butter croissant $4.50, cinnamon roll $5, and coffee $3, opening hours Monday to Friday 7 AM to 3 PM and Saturday 8 AM to noon, and a 'Call to Order' button with the phone number (317) 314-3757. Use cream, burgundy, and gold colors and make it look warm and professional.";

const PLAIN_GOAL = 'Create a simple one-page website for a sample bakery: a hero section with the bakery name, a short menu list, and a contact section.';

const jpegBytes = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0x01, 0x01, 0x02, 0xff, 0xd9]);

const manifestJson = (files: Array<{ path: string; brief: string }>, assets?: unknown) =>
  JSON.stringify({ files, ...(assets ? { assets } : {}) });
const fileJson = (path: string, content: string) => JSON.stringify({ path, content });

const MABEL_MANIFEST = manifestJson(
  [
    { path: 'index.html', brief: 'The bakery one-page site: hero, menu, hours, call to order' },
    { path: 'styles.css', brief: 'Cream, burgundy and gold styling' },
  ],
  [{ path: 'hero.jpg', prompt: 'Fresh bread and pastries on the counter of a small bakery', customerOwn: false }],
);

const defectiveMabelHtml = '<!doctype html>\n<html><head><title>Mabel\'s Oven</title><link rel="stylesheet" href="styles.css"></head><body style="background:#FFF6E9;color:#4A0E18">\n<h1 style="font-size:64px;color:#7A1E2B">Mabel\'s Oven</h1>\n<img src="hero.jpg" alt="Fresh bread and pastries">\n<h2>Menu</h2>\n<ul><li>Sourdough loaf $8</li><li>Butter croissant $4.50</li><li>Cinnamon roll $5</li><li>Coffee $3</li></ul>\n<p>Monday to Friday 7 AM to 3 PM; Saturday 8 AM to noon.</p>\n<a href="tel:+13173143757" style="background:#C9A227;color:#4A0E18">Call to Order</a>\n</body></html>\n';

const plainHtml = '<!doctype html>\n<html><head><title>Sample Bakery</title></head><body>\n<h1>Sample Bakery</h1>\n<ul><li>Sourdough loaf</li><li>Butter croissant</li></ul>\n<section>Contact us</section>\n</body></html>\n';

/** A scripted platform harness: in-memory job store + file store,
 * and an adapter whose answers come from the test's handler. The
 * handler sees the parsed prompt — manifest prompts carry
 * `files: []` and no `write` key; file prompts carry `write`. */
function harness(handler: (prompt: any, call: { manifest: number; file: number }) => string) {
  const ownerId = uid(1), runId = uid(51);
  const job: PlatformJob = {
    runId, ownerId,
    scope: { workspace: 'invicta_platform', user_id: ownerId },
    goal: PLAIN_GOAL, modelId: 'elevate', intensity: 'standard',
    creditReceiptId: uid(1001), creditCost: 2, state: 'reserved',
  } as PlatformJob;
  let state = 'reserved';
  let checkpoint: any = null;
  let result: any = null;
  const files = new Map<string, Buffer>();
  const turns: PlatformTurnRecord[] = [];
  const calls = { manifest: 0, file: 0 };
  const prompts: any[] = [];
  const store = {
    async load(run: string, owner: string) {
      return run === runId && owner === ownerId && state !== 'refunded'
        ? { ...job, state, result } as PlatformJob : null;
    },
    async verifyCredit() { return true; },
    async beginInference() {
      if (state !== 'reserved') return null;
      state = 'planning';
      return uid(3001);
    },
    async savePlan(_job: PlatformJob, c: any) {
      if (state !== 'planning') return false;
      checkpoint = structuredClone(c); state = 'planned'; return true;
    },
    async loadCheckpoint() { return checkpoint ? structuredClone(checkpoint) : null; },
    async recordStaged(_job: PlatformJob, r: any) {
      if (state !== 'planned') return false;
      result = structuredClone(r); state = 'staged'; return true;
    },
    async refund() { state = 'refunded'; return true; },
    async fail() { state = 'failed'; return true; },
  };
  const fileStore = {
    async put(owner: string, run: string, path: string, bytes: Buffer) {
      assert.equal(owner, ownerId); assert.equal(run, runId);
      files.set(path, Buffer.from(bytes));
    },
    async get(_owner: string, _run: string, path: string) {
      const found = files.get(path);
      return found ? Buffer.from(found) : null;
    },
  };
  const adapter = async (profile: any) => ({
    provider: profile.provider, model: profile.model, tier: 'cpu' as const, available: async () => true,
    invoke: async (input: any) => {
      const prompt = JSON.parse(input.prompt);
      prompts.push(prompt);
      const isFile = Object.hasOwn(prompt, 'write');
      if (isFile) calls.file++; else calls.manifest++;
      const content = handler(prompt, { ...calls });
      return {
        provider: profile.provider, model: profile.model, content,
        usage: { promptTokens: 100, completionTokens: 200, totalTokens: 300 },
      };
    },
  });
  const deps = {
    store, files: fileStore, adapter,
    recordTurn: async (record: PlatformTurnRecord) => { turns.push(structuredClone(record)); },
  };
  return { deps, job, files, turns, calls, prompts, checkpoint: () => checkpoint, state: () => state };
}

const mabelHandler = (html: string) => (prompt: any) => {
  if (!Object.hasOwn(prompt, 'write')) return MABEL_MANIFEST;
  return prompt.write.path === 'index.html' ? fileJson('index.html', html) : fileJson('styles.css', 'body { font-family: Georgia, serif; }\n');
};

test('a fenced or prose-wrapped manifest is read in the shape asked, first turn (Jan 1, 2027 reader law)', async () => {
  // The Dec 30 jobs (b25fbaba shape) died on fenced manifests: the
  // strict reader rejected a valid manifest wearing a fence and the
  // correction loop burned turns re-asking. The reader now unwraps
  // deterministically (owner order, Jan 1, 2027), so a fenced answer
  // — and one wrapped in a sentence of prose — validates on the
  // first turn with no correction spent.
  for (const wrap of [
    (clean: string) => '```json\n' + clean + '\n```',
    (clean: string) => 'Here is the plan: ' + clean + ' Let me know if you want changes.',
  ]) {
    let manifestCalls = 0;
    const h = harness((prompt) => {
      if (!Object.hasOwn(prompt, 'write')) {
        manifestCalls++;
        return wrap(manifestJson([{ path: 'index.html', brief: 'The bakery one-page site' }]));
      }
      return fileJson('index.html', plainHtml);
    });
    const checkpoint = await prepareCustomerPlatformJob(h.deps as never, h.job.runId, h.job.ownerId);
    assert.equal(manifestCalls, 1, 'the wrapped manifest was read on the first turn, no re-ask');
    assert.equal(h.turns.length, 1);
    assert.deepEqual(h.turns[0].defects, []);
    assert.ok(checkpoint.files.some((f) => f.path === 'index.html'));
    const result = await publishCustomerPlatformJob(h.deps as never, h.job.runId, h.job.ownerId);
    assert.equal(result.status, 'platform_staged');
  }
});

test('a manifest answer with no JSON object in it exhausts the bound and the failure carries its evidence', async () => {
  const h = harness((prompt) => {
    if (!Object.hasOwn(prompt, 'write')) return 'I would build a lovely bakery page with a hero, a menu, and hours.';
    return fileJson('index.html', plainHtml);
  });
  let caught: any = null;
  try { await prepareCustomerPlatformJob(h.deps as never, h.job.runId, h.job.ownerId); } catch (e) { caught = e; }
  assert.ok(caught, 'prepare must reject');
  assert.match(caught.message, /INVICTA_PLATFORM_INVALID_MODEL_OUTPUT/);
  assert.equal(h.calls.manifest, 4, 'four turns, one manifest invoke each');
  assert.equal(h.calls.file, 0, 'no file invoke is spent on a turn whose manifest failed');
  assert.equal(caught.failureDetail?.stage, 'manifest');
  assert.ok(caught.failureDetail?.outputExcerpt?.startsWith('I would build'), 'the excerpt shows the prose answer that carries no manifest');
  assert.match(caught.failureDetail?.defects?.join(' ') ?? '', /not valid JSON in the exact shapes asked/);
  assert.equal(h.files.size, 0, 'nothing was written');
  assert.equal(h.checkpoint(), null, 'no plan was recorded');
});

test('a picture declared inside "files" is relocated to assets, not a four-turn brief defect (42a6574f shape)', async () => {
  // The Jan 1, 2027 demo job 42a6574f died at the manifest stage:
  // the model declared menu.jpg in the asset shape (path, prompt,
  // customerOwn) inside the "files" list, the parser named it "the
  // brief for menu.jpg was missing or empty", and the correction
  // loop re-asked that wrong instruction four times to a refund.
  // A picture declaration in the wrong list is honored where it
  // belongs — the job must converge in ONE manifest turn.
  const h = harness((prompt) => {
    if (!Object.hasOwn(prompt, 'write')) {
      return JSON.stringify({
        files: [
          { path: 'index.html', brief: 'The main HTML file containing the structure of the bakery website.' },
          { path: 'style.css', brief: 'The CSS file defining the styles for the bakery website.' },
          { path: 'menu.jpg', prompt: 'A photo of the bakery menu with a variety of baked goods.', customerOwn: false },
        ],
        assets: [
          { path: 'call-to-action-button.png', prompt: "A button image with the text 'Call Us' for the main call to action.", customerOwn: false },
        ],
      });
    }
    return prompt.write.path === 'index.html'
      ? fileJson('index.html', plainHtml)
      : fileJson('style.css', 'body { font-family: Georgia, serif; }\n');
  });
  const deps = {
    ...h.deps,
    createImage: async (_prompt: string) => ({ bytes: jpegBytes, contentType: 'image/jpeg', creditsCharged: 1 }),
  };
  const checkpoint = await prepareCustomerPlatformJob(deps as never, h.job.runId, h.job.ownerId);
  assert.equal(h.calls.manifest, 1, 'the misplaced picture declaration converges in one manifest turn');
  assert.deepEqual(h.turns[0].defects, []);
  assert.ok(checkpoint.files.some((f) => f.path === 'index.html'));
  const result = await publishCustomerPlatformJob(deps as never, h.job.runId, h.job.ownerId);
  assert.equal(result.status, 'platform_staged');
});

test('a picture in an uncreatable format inside "files" draws the picture rule, not a brief defect (1c209ea5 shape)', async () => {
  // The Jan 1, 2027 demo job 1c209ea5 died at the manifest stage:
  // the model declared a picture in "files" with no brief, the
  // brief check named "the brief for it was missing or empty" three
  // turns running — an instruction the model cannot follow for a
  // picture (briefing it walks it into the path fence, which denies
  // binary picture formats outright) — and the job exhausted its
  // turns. The picture rule must be named on the FIRST turn, and
  // the corrected manifest (the texture redeclared as a creatable
  // asset) must converge and stage.
  let manifestCalls = 0;
  const h = harness((prompt) => {
    if (!Object.hasOwn(prompt, 'write')) {
      manifestCalls++;
      if (manifestCalls === 1) {
        return JSON.stringify({
          files: [
            { path: 'index.html', brief: 'The bakery one-page site' },
            { path: 'texture.avif' },
          ],
          assets: [],
        });
      }
      return manifestJson(
        [{ path: 'index.html', brief: 'The bakery one-page site' }],
        [{ path: 'texture.jpg', prompt: 'A warm crumb texture backdrop for the bakery page.', customerOwn: false }],
      );
    }
    return fileJson('index.html', plainHtml);
  });
  const deps = {
    ...h.deps,
    createImage: async (_prompt: string) => ({ bytes: jpegBytes, contentType: 'image/jpeg', creditsCharged: 1 }),
  };
  await prepareCustomerPlatformJob(deps as never, h.job.runId, h.job.ownerId);
  assert.equal(manifestCalls, 2, 'the avif declaration is corrected in one re-ask');
  assert.match(h.turns[0].defects.join(' '), /format the platform does not create/);
  assert.doesNotMatch(h.turns[0].defects.join(' '), /brief for "texture\.avif" was missing/);
  assert.deepEqual(h.turns[1].defects, []);
  const result = await publishCustomerPlatformJob(deps as never, h.job.runId, h.job.ownerId);
  assert.equal(result.status, 'platform_staged');
});

test('an svg declared in "files" is a text file the planner authors as markup (850409c9 shape)', async () => {
  // The Jan 1, 2027 demo job 850409c9 died at the manifest stage
  // even with the picture rule named: the planner repeated
  // "logo.svg" through all four turns, because it never meant a
  // provisioned picture — it meant to AUTHOR the logo as SVG
  // markup, a text file. The fence now admits .svg as a text file,
  // so the declaration validates on the first turn, the planner
  // writes the markup in its file turn, and the job stages with
  // the logo among its files.
  const svgMarkup = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24"><circle cx="12" cy="12" r="10" fill="#b5651d"/></svg>';
  const h = harness((prompt) => {
    if (!Object.hasOwn(prompt, 'write')) {
      return manifestJson([
        { path: 'index.html', brief: 'The bakery one-page site' },
        { path: 'logo.svg', brief: 'The bakery logo, authored as SVG markup' },
      ]);
    }
    return prompt.write.path === 'logo.svg'
      ? fileJson('logo.svg', svgMarkup)
      : fileJson('index.html', plainHtml);
  });
  const checkpoint = await prepareCustomerPlatformJob(h.deps as never, h.job.runId, h.job.ownerId);
  assert.equal(h.calls.manifest, 1, 'the svg text file validates on the first turn');
  assert.deepEqual(h.turns[0].defects, []);
  assert.ok(checkpoint.files.some((f) => f.path === 'logo.svg'), 'the authored svg is among the planned files');
  const result = await publishCustomerPlatformJob(h.deps as never, h.job.runId, h.job.ownerId);
  assert.equal(result.status, 'platform_staged');
});

test('an off-shape file answer is a correctable turn defect and the job stages on the re-ask', async () => {
  // A fenced file answer is no longer off-shape (the Jan 1, 2027
  // reader unwraps it, as with the manifest); a wrong-path answer
  // remains a named, correctable defect.
  let fileCalls = 0;
  const h = harness((prompt) => {
    if (!Object.hasOwn(prompt, 'write')) return manifestJson([{ path: 'index.html', brief: 'The bakery one-page site' }]);
    fileCalls++;
    return fileCalls === 1 ? fileJson('home.html', plainHtml) : fileJson('index.html', plainHtml);
  });
  await prepareCustomerPlatformJob(h.deps as never, h.job.runId, h.job.ownerId);
  assert.equal(h.turns.length, 2);
  assert.match(h.turns[0].defects.join(' '), /not valid JSON in the exact shapes asked/);
  assert.deepEqual(h.turns[1].defects, []);
  const result = await publishCustomerPlatformJob(h.deps as never, h.job.runId, h.job.ownerId);
  assert.equal(result.status, 'platform_staged');
});

test('cure: the Mabel shape with picture creation down — phone and address cure, but the job fails naming the image-creation failure', async () => {
  const h = harness(mabelHandler(defectiveMabelHtml));
  const deps = {
    ...h.deps,
    createImage: async (_prompt: string) => { throw new Error('No AI image provider available'); },
  };
  h.job.goal = MABEL_GOAL;
  // Under the Dec 30, 2026 failure-visibility rule (proof job
  // f5d34f7a passed with drawn art while creation was refused), a
  // genuine creation failure on a photo-ask goal is a named
  // defect: the phone and address cures still fire, creation is
  // retried across the loop, and at the bound the job fails with
  // the failure in its failure detail — never a staged pass.
  let caught: any = null;
  try { await prepareCustomerPlatformJob(deps as never, h.job.runId, h.job.ownerId); } catch (e) { caught = e; }
  assert.ok(caught, 'prepare must reject — the demanded picture was never created');
  assert.match(caught.message, /INVICTA_PLATFORM_INVALID_MODEL_OUTPUT/);
  assert.equal(h.calls.manifest, 4, 'the bound is exhausted retrying creation');
  assert.ok(h.turns[0].cures.some((c) => /phone number \(317\) 314-3757/.test(c)), 'the phone cure still fires');
  assert.ok(h.turns[0].cures.some((c) => /address 214 West Main Street/.test(c)), 'the address cure still fires');
  assert.ok(!h.turns[0].cures.some((c) => /placed drawn artwork/.test(c)), 'no drawn-art cure is claimed for the failed picture');
  assert.match(h.turns[0].defects.join(' '), /image creation failed for hero\.jpg: No AI image provider available/, 'the failure is named on the turn record');
  assert.match(caught.failureDetail?.defects?.join(' ') ?? '', /image creation failed for hero\.jpg/, 'the failure detail names the image-creation failure');
});

test('cure: the Mabel shape with creation working provisions the declared hero and stages it', async () => {
  const h = harness(mabelHandler(defectiveMabelHtml));
  const deps = {
    ...h.deps,
    createImage: async (_prompt: string) => ({ bytes: jpegBytes, contentType: 'image/jpeg', creditsCharged: 1 }),
  };
  h.job.goal = MABEL_GOAL;
  const checkpoint = await prepareCustomerPlatformJob(deps as never, h.job.runId, h.job.ownerId);
  assert.equal(h.calls.manifest, 1);
  assert.deepEqual(h.turns[0].defects, []);
  assert.ok(checkpoint.files.some((f) => f.path === 'hero.jpg'), 'hero.jpg is in the plan');
  assert.deepEqual(h.turns[0].imagesCreated.map((x) => x.path), ['hero.jpg']);
  const result = await publishCustomerPlatformJob(deps as never, h.job.runId, h.job.ownerId);
  assert.equal(result.status, 'platform_staged');
  assert.deepEqual(h.files.get('hero.jpg'), jpegBytes);
  const staged = (h.files.get('index.html') as Buffer).toString('utf8');
  assert.match(staged, />Call to Order \(317\) 314-3757<\/a>/);
  assert.match(staged, /214 West Main Street/);
});

test('a manifest naming a fenced path is a correctable defect, cured on the re-ask (Jan 1, 2027)', async () => {
  // The trial job of Jan 1, 2027 died here: after two brief
  // corrections the manifest parse hit assertGeneralPath and the
  // throw ended the job as a bare INVICTA_GENERAL_FILE_SCOPE_DENIED
  // with the plan unwritten. At plan stage nothing has been
  // written, so the denial is a named defect for the loop — the
  // write-side fences are untouched.
  let manifestCalls = 0;
  const h = harness((prompt) => {
    if (!Object.hasOwn(prompt, 'write')) {
      manifestCalls++;
      return manifestCalls === 1
        ? manifestJson([
            { path: 'index.html', brief: 'The bakery one-page site' },
            { path: 'src/auth.js', brief: 'Sign-in handling for the page' },
          ])
        : manifestJson([{ path: 'index.html', brief: 'The bakery one-page site' }]);
    }
    return fileJson('index.html', plainHtml);
  });
  const checkpoint = await prepareCustomerPlatformJob(h.deps as never, h.job.runId, h.job.ownerId);
  assert.equal(manifestCalls, 2, 'the fenced manifest was re-asked once and cured');
  assert.equal(h.turns.length, 2);
  assert.match(h.turns[0].defects.join(' '), /src\/auth\.js/, 'the defect names the denied path');
  assert.match(h.turns[0].defects.join(' '), /not a path the workspace can hold/, 'the defect states the rule');
  assert.deepEqual(h.turns[1].defects, []);
  assert.ok(checkpoint.files.some((f) => f.path === 'index.html'));
  const result = await publishCustomerPlatformJob(h.deps as never, h.job.runId, h.job.ownerId);
  assert.equal(result.status, 'platform_staged');
});

test('a manifest that keeps the fenced path exhausts as a correction failure, never a scope throw', async () => {
  const h = harness((prompt) => {
    if (!Object.hasOwn(prompt, 'write')) {
      return manifestJson([
        { path: 'index.html', brief: 'The bakery one-page site' },
        { path: 'src/auth.js', brief: 'Sign-in handling for the page' },
      ]);
    }
    return fileJson('index.html', plainHtml);
  });
  let caught: any = null;
  try { await prepareCustomerPlatformJob(h.deps as never, h.job.runId, h.job.ownerId); } catch (e) { caught = e; }
  assert.ok(caught, 'prepare must reject');
  assert.match(caught.message, /INVICTA_PLATFORM_INVALID_MODEL_OUTPUT/, 'the terminal failure is the correction exhaustion, not the scope fence');
  assert.equal(h.calls.manifest, 4, 'four turns, one manifest invoke each');
  assert.equal(caught.failureDetail?.stage, 'manifest');
  assert.match(caught.failureDetail?.defects?.join(' ') ?? '', /src\/auth\.js/, 'the failure detail names the denied path');
  assert.equal(h.files.size, 0, 'nothing was written');
  assert.equal(h.checkpoint(), null, 'no plan was recorded');
});

test('a goal with no photo, phone or address asks stages in one turn with no defects and no cures', async () => {
  const h = harness((prompt) => {
    if (!Object.hasOwn(prompt, 'write')) return manifestJson([{ path: 'index.html', brief: 'The bakery one-page site' }]);
    return fileJson('index.html', plainHtml);
  });
  await prepareCustomerPlatformJob(h.deps as never, h.job.runId, h.job.ownerId);
  assert.equal(h.turns.length, 1);
  assert.deepEqual(h.turns[0].defects, []);
  assert.deepEqual(h.turns[0].cures, []);
  const result = await publishCustomerPlatformJob(h.deps as never, h.job.runId, h.job.ownerId);
  assert.equal(result.status, 'platform_staged');
});
