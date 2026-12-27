# RETIRED — do not build, do not upload

This Gradle Android project (`infra/invicta-android/`) is **RETIRED** as of
Dec 27, 2026. It was never submitted to Google Play.

Why: it carries package `org.elevateforhumanity.invicta`. The app that was
actually submitted to Google Play on Dec 25, 2026 (in review) is package
`com.elevateforhumanity.invicta`, built with the Bubblewrap TWA — the one true build path:

- Build project: `~/workspace/invicta-twa` (Bubblewrap 1.28.1), config in
  `apps/marketing/twa-invicta/`
- Live Digital Asset Links: `/.well-known/assetlinks.json` names
  `com.elevateforhumanity.invicta` with the real upload-key and Play App Signing
  fingerprints.

A Play listing's package name can never change after submission, so every
artifact must follow `com.elevateforhumanity.invicta`. An AAB built from this retired
project — even signed with the real upload key and "verified" by its own
`verify-android-package.py`, which asserts the `org.` package — would be
rejected by Play and must never be produced. The GitHub workflow that built
it (`build-invicta-android.yml`) was retired the same day; its archived copy
sits beside this file as `RETIRED-build-invicta-android.yml.txt`.

Kept for history only. Nothing live references this directory.
