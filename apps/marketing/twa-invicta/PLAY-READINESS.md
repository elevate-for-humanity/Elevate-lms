# Invicta — Google Play (TWA) Readiness

Status as of Dec 24, 2026. This package prepares Invicta (the autonomous
coding studio) for distribution as a Trusted Web Activity (TWA) on Google
Play. **Nothing has been submitted to Google Play, and no Play developer
account facts are asserted anywhere in this package.** The package name
below is *proposed*, and the Digital Asset Links fingerprint is a marked
placeholder — see "Elizabeth's steps."

## Identifiers — SUPERSEDED by the actual submission (Dec 25, 2026)

> The proposal below was written Dec 24, before submission. The app was
> submitted to Google Play on Dec 25, 2026 with package
> **`com.elevateforhumanity.invicta`** (Bubblewrap TWA) and stands in review;
> the live `assetlinks.json` names that package with the real upload-key and
> Play App Signing fingerprints. The `org.` package was never submitted and
> its Gradle project (`infra/invicta-android/`) is RETIRED. A Play package
> name can never change after submission — `com.` governs every artifact.

## Proposed identifiers (historical, Dec 24 — do not use)

- Android package name (PROPOSED, not yet registered anywhere):
  `org.elevateforhumanity.invicta`
- Host: `www.elevateforhumanity.org`
- Start URL: `/apps/invicta/studio`
- App version: `1.0.0` (versionCode 1)

## What is DONE in this package

- **Web app manifest** — `apps/marketing/app/manifest-invicta.json/route.ts`
  serves `/manifest-invicta.json`: id `/pwa/invicta`, name
  "Invicta — Autonomous Coding Studio", short_name "Invicta",
  `start_url: /apps/invicta/studio`, `scope: /`, `display: standalone`,
  `background_color: #000000`, `theme_color: #000000` (Invicta's own
  black-and-gold brand — the golden phoenix on black), with 192/512
  `any` icons and 192/512 `maskable` icons.
- **Icons** — the real Invicta artwork, supplied by Elizabeth Greene on
  Dec 24, 2026: a golden phoenix on solid black, with the INVICTA
  wordmark in clean gold serif (primary lockup) and flame variants.
  Master files, unmodified, live at `apps/marketing/public/images/invicta/`
  (`invicta-phoenix-gold-wordmark.jpg`,
  `invicta-phoenix-flame-wordmark.jpg`,
  `invicta-phoenix-flame-detailed.webp`). The icon set at
  `apps/marketing/public/icons/invicta/` (`icon-192.png`, `icon-512.png`,
  `icon-192-maskable.png`, `icon-512-maskable.png`, plus
  `apple-touch-icon.png`, `favicon-32.png`, `favicon-48.png`,
  `favicon.ico`) is derived from the primary master by crop/resize only —
  the phoenix centered on black, the wordmark and the source files'
  bottom-right corner sparkle excluded from the icon crops; maskable
  variants keep the phoenix inside the central safe zone. A
  Play-store-ready 512×512 copy is at
  `apps/marketing/twa-invicta/assets/icon-512.png`, and a splash asset
  (phoenix centered on black, 512×512) at
  `apps/marketing/twa-invicta/assets/splash-512.png`.
- **Digital Asset Links file** —
  `apps/marketing/public/.well-known/assetlinks.json`, shaped like the
  platform's existing phone-app assetlinks file, targeting the proposed
  package name. Its `sha256_cert_fingerprints` value is the literal
  placeholder `REPLACE_WITH_PLAY_APP_SIGNING_SHA256_FINGERPRINT` — it is
  not a real fingerprint and asserts nothing. When the marketing app is
  deployed, this file is served from the platform domain root
  (`https://www.elevateforhumanity.org/.well-known/assetlinks.json`), which
  is the point: the Android app verifies against the website itself.
- **TWA config** — `apps/marketing/twa-invicta/twa-manifest.json`
  (Bubblewrap-style): packageId, host, startUrl, name/launcherName,
  theme/background colors matching the web manifest, icon and maskable
  icon URLs, `webManifestUrl` pointing at `/manifest-invicta.json`,
  appVersion `1.0.0`. Its `signingKey` entry is Bubblewrap's local default
  path (`./android.keystore`, alias `android`) — **no keystore exists yet**
  and no signing key has been generated.
- **PWA installability on the marketing origin** — the origin already runs
  a root-scoped service worker (see below), HTTPS is the production
  default, and the manifest + icons above complete the Invicta-specific
  install criteria once the start page links the manifest (see "Still
  needed in code").

## Service worker — what was verified

- The marketing origin's worker is `apps/marketing/public/sw-marketing.js`,
  served as `/sw-marketing.js`. A worker served from the origin root has
  maximum scope `/`.
- The platform PWA registry (`lib/pwa/registry.ts`) records the marketing
  worker with `scope: '/'`, and it is registered through the shared
  service-worker manager (`lib/offline/service-worker-manager.ts`) used by
  the marketing layout's PWA client. A scope of `/` covers
  `/apps/invicta/*` — no separate Invicta worker is needed or wanted.
- The worker's fetch handler intercepts navigations site-wide and serves
  `/offline.html` as the offline fallback; it never precaches HTML routes,
  so an installed Invicta app always loads fresh pages from the network.
- Honest gaps: the worker's precache list contains `/offline.html` and
  `/manifest-marketing.json` only — the Invicta manifest is not precached
  (not required for installability or TWA, which fetch the manifest from
  the start page). This package did not change the worker.

## Still needed in code (not Elizabeth's steps, not done here)

- The Invicta studio page at `/apps/invicta/studio` must serve a
  `<link rel="manifest" href="/manifest-invicta.json">` (the marketing
  layout's default metadata points at `/manifest-marketing.json`). Chrome
  and Bubblewrap read the manifest from the start page, so this link is
  required before the TWA will validate. That page is customer-site work
  outside this package's scope.
- Deploy this package (manifest route, icons, `.well-known`) to production
  and confirm `https://www.elevateforhumanity.org/.well-known/assetlinks.json`
  and `/manifest-invicta.json` respond 200 before running Bubblewrap
  validation.

## Elizabeth's steps (only she can do these)

1. **Google Play developer account** — create or confirm the Play Console
   developer account for Elevate (identity verification and the developer
   registration fee are hers; no account is assumed to exist).
2. **Confirm the package name** — `org.elevateforhumanity.invicta` is
   proposed in this package. Package names are permanent once an app is
   created in Play Console, so she confirms (or changes) it before step 3.
   If it changes, update `twa-manifest.json` and `assetlinks.json` to
   match.
3. **Generate the app bundle** — install Bubblewrap
   (`npm i -g @bubblewrap/cli`), then in `apps/marketing/twa-invicta/` run
   `bubblewrap init --manifest https://www.elevateforhumanity.org/manifest-invicta.json`
   (or reuse the checked-in `twa-manifest.json`) and `bubblewrap build`.
   Bubblewrap generates the local signing keystore during this step — she
   keeps that keystore and its passwords safe; they cannot be recovered if
   lost (Play App Signing enrollment happens on first upload).
4. **Replace the assetlinks fingerprint** — after the first AAB upload,
   Play Console shows the **Play App Signing SHA-256 certificate
   fingerprint** (Play Console → Release → Setup → App integrity). Replace
   `REPLACE_WITH_PLAY_APP_SIGNING_SHA256_FINGERPRINT` in
   `apps/marketing/public/.well-known/assetlinks.json` with that value and
   redeploy the marketing app, then verify the file at the live
   `/.well-known/assetlinks.json` URL. The TWA will show a browser address
   bar until this matches.
5. **Store listing** — app name, short/full description, feature graphic,
   and screenshots of the Invicta studio; category and contact details.
6. **Privacy policy URL** — the platform privacy page:
   `https://www.elevateforhumanity.org/privacy` (a `/privacy-policy` page
   also exists; she picks the canonical one for the listing).
7. **Content rating + data safety** — complete the Play Console content
   rating questionnaire and the Data safety section for the TWA.
8. **Submission** — upload the AAB, choose the release track, and submit
   for review from Play Console.

## Explicit non-claims

- No Play developer account, signing key, keystore, or certificate
  fingerprint exists in or is implied by this package.
- The assetlinks fingerprint is a placeholder string, not a fingerprint.
- Nothing here submits, uploads, or publishes anything to Google Play.
