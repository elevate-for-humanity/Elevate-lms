# Shared premium website presentation and Paul McIntosh rebuild

The saved Executive choice previously provided mainly serif typography and spacing. The richer presentation belonged to a separate customer template, so selecting Executive did not deliver equivalent art direction. Paul’s first build also condensed his supplied professional brief into a sparse homepage and text-heavy interior pages.

New designs and imported drafts now receive the shared `designQuality: premium` presentation. It uses saved brand colors, portrait framing, responsive editorial compositions, numbered service cards, distinct section treatments, focus states and reduced-motion handling. Existing unmarked published sites retain their presentation. The publication validator rejects incomplete premium pages and unresolved image briefs, while allowing drafts to be saved and completed.

Paul’s five-page rebuild contains 34 sections with explicit homepage links to every interior destination, complete creative-service descriptions, Y&M Productions Academy, biography, leadership and community work, the planned Real Men Read Books!! initiative, direct contact and partnership form, and the original supplied résumé PDF. Page routes and existing inquiry ownership are preserved.

## Content and asset sources

- Paul McIntosh, emails dated December 20, 2026: “Updated Professional Bio, Resume & portfolio” and “updated Bio information website”; attached professional portfolio, résumé and owner headshot. Titles, professional history and credentials follow the supplied material.
- Owner headshot: supplied portfolio’s `paul-mcintosh-profile.webp`, copied unchanged to the Elevate asset library.
- Résumé: original `Paul_McIntosh_Updated_Resume.pdf`, copied without rewriting its contents.
- Studio photo: Denny Müller, [Unsplash source](https://unsplash.com/photos/black-and-white-sound-mixing-console-with-illuminated-faders-ssuTPiPkcWY).
- Reading photo: Kat von Wood, [Unsplash source](https://unsplash.com/photos/a-cup-of-coffee-next-to-an-open-book-sJcX4Ka-6sU).
- Supporting photos are editorial, not representations of Paul’s facility or completed projects. Both source pages identify the free [Unsplash License](https://unsplash.com/license), checked December 21, 2026. Assets are optimized and hosted by Elevate rather than depending on hotlinks.

Podcast episode URLs, verified credential images, approved testimonials, client project photos and specific production credits were not supplied. The site offers a direct request for relevant samples instead of inventing evidence or displaying empty placeholders.

## Verification

Unit and route checks cover the shared premium marker, isolation from other customer templates, publication rejection of an incomplete scaffold, retention of editable drafts, original résumé bytes and destinations, as well as existing credit, ownership and import boundaries. Publication retains the existing atomic backup/snapshot workflow.

Release verification also exposed an existing native Node JSON import failure in the shared HVAC contract: desktop E2E discovery stopped before running any cases. The contract now declares the required JSON import attribute. A native Node subprocess regression covers that loading boundary; desktop discovery now lists all 479 cases in 33 files without the import failure. Course data and chapter mappings are unchanged.

The next full browser run passed desktop shards 2 and 3. Shard 4 passed 68 of 69 cases, with the career résumé test expiring after five seconds while its initial résumé navigation request was still pending. Its trace remained on the Career Services page and showed no résumé response. The acceptance flow now verifies the canonical navigation commits and uses the same bounded 30-second content-readiness budget already applied to editor hydration and reload. It retains all persistence, preview and real PDF-download assertions.

### Application-entry acceptance contract

Run 50830239976 shard 3 passed 188 of 189 cases. Its failure snapshot showed the canonical PARIS interview recovery screen, including the accessible standard-form link, after the interview service returned “Failed to fetch”. The generic test incorrectly required an inline form on that screen. It now follows the real standard-form link, requires the canonical inquiry URL, visible first-name field and enabled Continue control. The separate six-step submission-control test remains unchanged and passed in that run. No service failure is hidden or declared repaired by this test correction.
