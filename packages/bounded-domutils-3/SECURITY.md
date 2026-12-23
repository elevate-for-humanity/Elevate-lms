# Bounded domutils 3 fork

BSD-2-Clause domutils 3.2.2; original LICENSE retained. This private fork
backports the two fixes that upstream shipped only in domutils 4.1.0, for
which no patched 3.x release exists:

- GHSA-42h4-gpjh-8xhf — `removeSubsets()` used excessive CPU on deeply
  nested or wide documents. Advisory:
  https://github.com/advisories/GHSA-42h4-gpjh-8xhf
- GHSA-67qx-9g9r-35qr — nested feed items multiplied media objects in
  `getFeed()`. Advisory:
  https://github.com/advisories/GHSA-67qx-9g9r-35qr

Source: https://github.com/fb55/domutils (v3.2.2 tag)

Why a fork instead of the upstream fix: domutils 4 removed exports the
cheerio 1.2 stack (css-select 5, htmlparser2 10, dom-serializer 2) relies
on (`adapter.isTag is not a function` at runtime), and cheerio has no
release on the domutils 4 line. Forcing domutils 4 under that stack
breaks feed/HTML processing, so the 3.x API is kept intact here and only
the two vulnerable functions are replaced. Consumers on the domutils 4
line (htmlparser2 12) use the official domutils 4.1.x release via a
separate override.

Backports (both the CommonJS `lib/` and ESM `lib/esm/` builds):

- `lib/helpers.js` — `removeSubsets` is the domutils 4.1.0 algorithm:
  membership in a Set (repeats dropped, first occurrence kept), ancestor
  chains walked at most once with a containment memo. Same results as
  upstream 4.1.0; no other helper changed.
- `lib/feeds.js` — `getFeed` now collects feed items the way domutils
  4.1.0 does: outermost `item`/`entry` elements in document order via an
  iterative depth-first walk that never descends into a collected item,
  threaded into the Atom/RSS parsers. All other feed behavior (fields,
  media parsing, link handling) is byte-identical to upstream 3.2.2.

No audit advisory is suppressed. The local package identity records
maintained fork ownership; audit absence alone is not proof of safety.
Verify regressions with the repository consumer suites (scripts/gcp
homepage-content tests, course-factory and site-import consumers of
cheerio) before release. Replace with an official patched 3.x release —
or a cheerio release on the domutils 4 line — when available and
compatibility-tested.
