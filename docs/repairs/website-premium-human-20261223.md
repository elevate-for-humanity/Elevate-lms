# Premium website presentation, reworked: human, editorial, vibrant (Dec 23, 2026)

Elizabeth's direction, Dec 23, 2026: "I don't want my website builder to generate AI-looking. I want it humanized and vibrant and professional." Clarified the same day: the target is PREMIUM — genuinely premium, the way a high-end human-designed site looks. The `designQuality: 'premium'` layer shipped Dec 21 failed that bar precisely because it read as AI-generated. This change reworks the premium layer itself; it does not demote sites to plain/standard.

## What made the old premium layer read "AI-generated"

One shared stylesheet (`components/tenant/website-premium.css`) stamped an identical treatment on every premium site, whatever the business or template:

- Every hero painted near-black: `--premium-hero: color-mix(primary 45%, #08111c)` with white text — the uniform dark-hero look of generated templates.
- Every hero portrait forced into the same tall 4/5 frame with a 120px arch corner, a decorative offset outline (`::before`), and a hard center-25% crop.
- The mobile menu reused the same near-black hero color.
- Identical section rhythm: one padding scale, one h2 size, one card treatment (4px radius, oversized 40px serif numerals) repeated down every page.
- Focus rings drawn for a dark background (white outline + dark halo), wrong on light surfaces.

The generation prompt (`apps/marketing/app/api/apps/website-builder/ai-generate/route.ts`) compounded it at the content level: it asked for three distinct compositions but never told the model to vary hero layout, section order, or image treatment from page to page, so generated sites repeated one composition everywhere (Paul's site: all five page heroes were `split`, and the same portrait was the hero image on four of five pages).

## What changed

**`components/tenant/website-premium.css` — rewritten as a human editorial system:**
- Light paper canvas. The hero sits on a brand-tinted paper wash (a soft gradient mixed from the site's own accent and primary into its paper color), with the headline in the deep brand primary and one italic serif accent phrase in a deepened gold — editorial, not dark.
- Photography shown naturally: no forced aspect ratio, no arch crop, no offset outline frame; a modest 10px radius, a warm soft shadow, faces kept with a center-25% focal point, height capped at 560px. Cover/editorial hero layouts keep their full-frame treatment at the same radius.
- Vibrancy is deliberate: the one saturated moment on a page is the closing call to action, which carries the full brand primary with a gold top rule — instead of saturation (or darkness) spread uniformly over every hero.
- Rhythm varies by composition: card bands keep a barely-there warm wash with hairline rules, editorial splits get wider gaps and natural image presentation, section eyebrows and card numerals use the deepened accent tone, cards move to a 10px radius with softer shadows and smaller (30px) serif numerals.
- Mobile menu is light paper with hairline rules; focus states are drawn for light surfaces (accent outline + soft brand halo).

**Generation prompt:** PARIS is now instructed to art-direct each page like a human designer — vary hero composition (split, cover, editorial) and section order from page to page, alternate the image side in split editorial sections, and write in a specific human voice grounded in the supplied facts — so generated sites stop repeating one composition everywhere.

**Regression pins:** `tests/unit/website-premium-presentation.test.ts` fails if the near-black hero mix, the forced 4/5 portrait frame, the offset outline frame, or the arch corner return, and requires the light paper-wash hero and the CTA-reserved saturation.

Elizabeth's existing design rules are unchanged and still enforced: no check marks, no colored-background decorative blocks, no badge/checklist clutter, no duplicate pictures on a page, consistent photo quality across a page. Publication validation (`premium_repetitive_layout`, `premium_missing_image`, `premium_unresolved_image`) is untouched.

## Paul McIntosh — reference pass (live config, Dec 23, 2026)

Assessment of his live site against the new standard: strong bones — a real premium palette (deep navy `#102B3F`, gold `#CAA96C`, warm paper `#FBF8F1`), Georgia editorial headings, varied section compositions on every page (9 sections on home alone), real photography. Two template-sameness defects in composition: all five heroes were the identical `split` layout, and his portrait was the hero image on four of five pages.

Config changes applied to both his draft (`user_websites.site_config`) and published snapshot (`website_publications`), with pre-change backups in `~/workspace/paul-setup-20261223/` (`*-before-premium-human-pass-20261223.json`):

- `/creative-community` hero: `split` → `cover` — his landscape studio editorial photo now runs as a full-width banner.
- `/contact` hero: portrait removed — the contact page now leads with type alone, the way human-designed contact pages do, and his portrait no longer repeats as a fourth hero.

`designQuality` stays `standard` on the live snapshot **only until this branch deploys**: flipping it to `premium` before the reworked stylesheet is live would restore the rejected dark layer. Once the train deploys, set `meta.designQuality` back to `premium` in his draft + snapshot (his source file `scripts/content/paul-mcintosh-site.json` already carries `premium` plus these same hero changes) and his navy/gold/paper palette gets the full new treatment — light editorial heroes, natural portrait framing, gold-accented rhythm, navy CTA moment.

Verified anonymously after the config pass (fetched live HTML): all five pages return 200; `/creative-community` serves `data-layout="cover"`; `/contact` no longer renders the portrait in the page body (the one remaining reference is the share-preview `og:image` tag).
