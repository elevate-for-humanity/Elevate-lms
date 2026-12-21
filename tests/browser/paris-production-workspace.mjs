import { chromium, expect } from "@playwright/test";
import { createServerClient } from "@supabase/ssr";
import { randomUUID } from "node:crypto";
import { recordParisFixture, fixtureScope } from "../../scripts/qa/paris-workspace-fixture.mjs";
import {
  lms,
  marketing,
  verifyServingPair,
  verifySyntheticLearner,
  writeReceipt,
} from "../../scripts/qa/paris-production-acceptance.mjs";

const {
  ACCEPTANCE_SHA: sha,
  NEXT_PUBLIC_SUPABASE_URL: projectUrl,
  NEXT_PUBLIC_SUPABASE_ANON_KEY: anonKey,
  E2E_LEARNER_EMAIL: email,
  E2E_LEARNER_PASSWORD: password,
  GITHUB_RUN_ID: runId,
} = process.env;
const path = "/account/ai-team?view=workspace";
const guard = (condition, code) => {
  if (!condition) throw new Error(code);
};
const docEndpoint = new URL("/api/ai-chat/documents", lms).href;
const actorEndpoint = new URL("/api/auth/me", lms).href;

async function verifyActor(context) {
  const actor = await context.request.get(actorEndpoint, { maxRedirects: 0 });
  guard(actor.ok(), "PARIS_QA_SESSION_UNAVAILABLE");
  const sessionUser = (await actor.json()).user;
  const auth = createServerClient(projectUrl, anonKey, {
    cookies: { getAll: () => context.cookies(lms), setAll: () => {} },
  });
  const verified = await auth.auth.getUser();
  guard(!verified.error, "PARIS_QA_AUTH_ATTESTATION_FAILED");
  verifySyntheticLearner({
    authUser: verified.data.user,
    sessionUser,
    expectedEmail: email,
    projectUrl,
  });
  guard(
    sessionUser.id === process.env.PARIS_LEARNER_ID &&
      verified.data.user.app_metadata.qa_run_id === runId &&
      verified.data.user.app_metadata.paris_attempt === process.env.GITHUB_RUN_ATTEMPT,
    "PARIS_QA_SESSION_OWNER_MISMATCH",
  );
  return sessionUser.id;
}

async function verifyDraftNavigation(page, panel) {
  const workspaceUrl = page.url();
  const command = "Open my profile";
  const draft = "Unsaved navigation check";
  const composer = page.getByLabel("Ask PARIS a question");
  const send = page.getByRole("button", { name: "Send message" });
  const prompts = [];
  let approve = false;
  const handleDialog = async dialog => {
    prompts.push({ type: dialog.type(), message: dialog.message() });
    if (approve) await dialog.accept();
    else await dialog.dismiss();
  };
  await panel.getByRole("button", { name: "New document" }).click();
  await panel.getByLabel("Document text").fill(draft);
  page.on("dialog", handleDialog);
  try {
    await composer.fill(command);
    await send.click();
    await expect(composer).toHaveValue(command);
    await expect(panel.getByLabel("Document text")).toHaveValue(draft);
    await expect(page).toHaveURL(workspaceUrl);
    const expected = { type: "confirm", message: "Leave this page and discard your unsaved PARIS document changes?" };
    expect(prompts).toEqual([expected]);

    approve = true;
    await send.click();
    await expect(page).toHaveURL(new URL("/account/profile", workspaceUrl).href);
    await expect(page.getByRole("heading", { name: "Edit Profile" })).toBeVisible();
    expect(prompts).toEqual([expected, expected]);
  } finally {
    page.off("dialog", handleDialog);
  }
}

async function main() {
  guard(
    process.env.GITHUB_REF === "refs/heads/main" &&
      process.env.GITHUB_REPOSITORY === "elevate-for-humanity/Elevate-lms" &&
      process.env.PORTAL_E2E_SECRET_SCOPE === "production" &&
      /^[1-9]\d*$/.test(runId) &&
      projectUrl?.replace(/\/$/, "") ===
        "https://cuxzzpsyufcewtmicszk.supabase.co" &&
      anonKey &&
      email &&
      password,
    "PARIS_QA_RUNNER_CONFIGURATION_INVALID",
  );
  const before = await verifyServingPair(sha);
  const browser = await chromium.launch();
  try {
    const context = await browser.newContext({ serviceWorkers: "block" });
    const page = await context.newPage();
    page.setDefaultTimeout(35_000);
    await page.goto(marketing + path, { waitUntil: "domcontentloaded" });
    await page.waitForURL(
      (url) => url.origin === lms && url.pathname === "/login",
      { timeout: 45_000 },
    );
    // Allow the standard login redirect, but block private transcript/document reads until
    // Supabase confirms the signed-in account is the dedicated synthetic learner.
    const scopedData = url => url.origin === lms && (url.pathname === '/api/ai-chat' || url.pathname.startsWith('/api/ai-chat/'));
    const holdScope = route => route.fulfill({ status: 403, contentType: 'application/json', body: '{}' });
    await page.route(scopedData, holdScope);
    await page.locator("input[type=email]").first().fill(email);
    await page.locator("input[type=password]").first().fill(password);
    await page.locator("button[type=submit]").first().click();
    await page.waitForURL(lms + path, { timeout: 60_000 });
    const actor = await verifyActor(context);
    await page.unroute(scopedData, holdScope);
    await page.goto(marketing + path, { waitUntil: "domcontentloaded" });
    await expect(
      page.getByRole("heading", { name: "My PARIS workspace" }),
    ).toBeVisible({ timeout: 60_000 });
    guard(page.url() === lms + path, "PARIS_QA_WORKSPACE_REDIRECT_FAILED");
    const panel = page.getByRole("region", { name: "Conversation documents" });
    await expect(
      panel.getByRole("button", { name: "Documents", exact: true }),
    ).toBeVisible();
    const fixture = { runId, attempt: process.env.GITHUB_RUN_ATTEMPT, actor, nonce: randomUUID() };
    const { marker, question } = fixtureScope(fixture, runId, fixture.attempt);
    recordParisFixture(fixture);
    await page.route(docEndpoint, async route => {
      if (route.request().method() !== 'POST') return route.continue();
      const body = route.request().postDataJSON();
      if (body.title !== marker || body.conversationId !== 'personal-workspace-v1' ||
          (fixture.documentId && fixture.documentId !== body.documentId) ||
          ![0,1].includes(body.expectedVersion)) return route.abort();
      fixture.documentId = body.documentId;
      fixture.inFlightAt = Date.now();
      fixtureScope(fixture, runId, fixture.attempt);
      recordParisFixture(fixture);
      return route.continue();
    });
    let emitted = 0,
      verifiedReply = "",
      exchangeId = "",
      deliveryFault = false;
    // Forward one original POST. Discard its response only after the owned runtime and
    // storage both acknowledged it. The SPA must recover over its standard read-only GET.
    await page.route(lms + "/api/ai-chat", async (route) => {
      if (route.request().method() !== "POST") return route.continue();
      emitted++;
      if (
        emitted !== 1 ||
        route.request().postDataJSON()?.messages.at(-1)?.content !== question
      ) {
        await route.abort();
        return;
      }
      const body = route.request().postDataJSON();
      guard(body.context.conversationId === 'personal-workspace-v1', 'PARIS_QA_UNEXPECTED_CONVERSATION');
      fixture.exchangeId = body.context.exchangeId;
      fixture.inFlightAt = Date.now();
      fixtureScope(fixture, runId, fixture.attempt);
      recordParisFixture(fixture);
      const upstream = await route.fetch({ maxRedirects: 0, timeout: 120_000 });
      delete fixture.inFlightAt;
      recordParisFixture(fixture);
      try {
        const answer = await upstream.json().catch(() => null);
        if (
          !upstream.ok() ||
          answer?.provider !== "elevate" ||
          typeof answer.reply !== "string" ||
          !answer.reply.trim() ||
          answer.historyStatus === "unavailable"
        ) {
          await route.fulfill({ response: upstream });
          return;
        }
        verifiedReply = answer.reply;
        exchangeId = route.request().postDataJSON().context.exchangeId;
        deliveryFault = true;
        await route.abort("connectionreset");
      } finally {
        await upstream.dispose();
      }
    });
    const recovery = page.waitForResponse(
      (r) =>
        r.request().method() === "GET" &&
        new URL(r.url()).pathname === "/api/ai-chat" &&
        new URL(r.url()).searchParams.get("exchangeId") === exchangeId &&
        exchangeId !== "" &&
        r.ok(),
      { timeout: 155_000 },
    );
    // Observe concurrent failures immediately, before awaiting the user interaction.
    recovery.catch(() => {});
    await page.locator("#paris-chat-input").fill(question);
    await page.getByRole("button", { name: "Send message" }).click();
    const recovered = await (await recovery).json();
    guard(
      emitted === 1 &&
        deliveryFault &&
        recovered.exchangeStatus === "saved" &&
        recovered.exchangeId === exchangeId &&
        recovered.question === question &&
        recovered.reply === verifiedReply,
      "PARIS_QA_RECOVERY_NOT_VERIFIED",
    );

    await panel.getByRole("button", { name: "Documents", exact: true }).click();
    await panel.getByRole("button", { name: "New document" }).click();
    await panel.getByLabel("Document title").fill(marker);
    await panel
      .getByRole("button", { name: "Review latest PARIS reply" })
      .click();
    await panel.getByRole("button", { name: "Add reply to draft" }).click();
    await expect(panel.getByLabel("Document text")).toHaveValue(verifiedReply);
    async function save(content, version) {
      const saved = page.waitForResponse(
        (r) => r.url() === docEndpoint && r.request().method() === "POST",
      );
      await panel.getByRole("button", { name: "Save document" }).click();
      const r = await saved;
      delete fixture.inFlightAt;
      recordParisFixture(fixture);
      guard(r.status() === 201, "PARIS_QA_DOCUMENT_SAVE_FAILED");
      const item = (await r.json()).document;
      guard(
        item?.version === version &&
          item.title === marker &&
          item.content === content,
        "PARIS_QA_DOCUMENT_REVISION_MISMATCH",
      );
      return item.id;
    }
    const documentId = await save(verifiedReply, 1);
    const revised = verifiedReply + "\n\n" + marker;
    await panel.getByLabel("Document text").fill(revised);
    guard(
      (await save(revised, 2)) === documentId,
      "PARIS_QA_DOCUMENT_ID_CHANGED",
    );
    // Fresh context carries only login cookies. No draft, history, local/session storage, or page cache travels with it.
    const reopened = await browser.newContext({
      serviceWorkers: "block",
      storageState: { cookies: await context.cookies(), origins: [] },
    });
    guard((await verifyActor(reopened)) === actor, "PARIS_QA_ACTOR_CHANGED");
    const fresh = await reopened.newPage();
    await fresh.goto(marketing + path, { waitUntil: "domcontentloaded" });
    await expect(
      fresh.getByRole("heading", { name: "My PARIS workspace" }),
    ).toBeVisible();
    const docs = fresh.getByRole("region", { name: "Conversation documents" });
    await docs.getByRole("button", { name: "Documents", exact: true }).click();
    const savedDocs = docs.getByLabel("Saved documents");
    await expect(savedDocs).toBeVisible();
    while (
      !(await savedDocs
        .locator("option")
        .evaluateAll(
          (options, id) => options.some((opt) => opt.value === id),
          documentId,
        ))
    ) {
      const more = docs.getByRole("button", { name: "More documents" });
      guard(await more.isVisible(), "PARIS_QA_SAVED_DOCUMENT_NOT_LISTED");
      const count = await savedDocs.locator("option").count();
      await more.click();
      await expect
        .poll(() => savedDocs.locator("option").count())
        .toBeGreaterThan(count);
    }
    await savedDocs.selectOption(documentId);
    await expect(docs.getByLabel("Document text")).toHaveValue(revised);
    await docs.getByLabel("Version history").selectOption("1");
    await expect(
      docs.getByRole("heading", { name: "Version 1 · " + marker }),
    ).toBeVisible();
    await expect(docs.getByText(verifiedReply, { exact: true })).toBeVisible();
    await verifyDraftNavigation(fresh, docs);
    guard(emitted === 1, "PARIS_QA_UNEXPECTED_REGENERATION");
    const after = await verifyServingPair(sha);
    writeReceipt("paris-production-receipt.json", {
      commit: sha,
      before,
      after,
      authenticatedSyntheticLearner: true,
      marketingWorkspaceRedirect: true,
      modelProvider: "elevate",
      chatPosts: emitted,
      savedReplyRecovered: true,
      documentVersions: [1, 2],
      reopenedUnderSameAccount: true,
      unsavedDraftNavigationVerified: true,
      verifiedAt: new Date().toISOString(),
    });
  } finally {
    await browser.close();
  }
}
main().catch((e) => {
  console.error(
    /^PARIS_[A-Z_]+$/.test(e?.message)
      ? e.message
      : "PARIS_QA_BROWSER_ACCEPTANCE_FAILED",
  );
  process.exitCode = 1;
});
