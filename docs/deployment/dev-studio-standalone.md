# Standalone Dev Studio

- Same-origin install: `https://admin.elevateforhumanity.org/studio/install`.
- Dedicated entry: `https://studio.elevateforhumanity.org/`, which opens the same Admin-owned Studio. Install from `/studio/install` on that origin. Browser app identities are origin-bound, so install once on the origin you intend to launch from.
- The Admin Dashboard link still opens `admin.elevateforhumanity.org/dashboard`. There is no second application database, worker, or permission set.

## Protected rollout

1. Release the Admin build through the existing protected deployment pipeline. Confirm the exact running commit and same-origin standalone install first.
2. Verify authoritative DNS and strict TLS for the new hostname and that it reaches the existing Google ingress. Do not alter canonical Admin domains or point at another backend. If using password recovery or another provider callback on the new origin, verify the existing Supabase redirect allowlist permits exactly `https://studio.elevateforhumanity.org/auth/confirm` before offering recovery there.
3. Inspect the routing plan without modifying Google Cloud: `node scripts/gcp/prepare-dev-studio-domain.mjs`. Once the Admin release and ingress prerequisites are confirmed, an authorized deployment operator can run the narrowly scoped `--apply --expected-commit=<40-character deployed Admin SHA>` mode. Before changing anything, it checks the live Admin health commit, manifest scope, and the already mapped dev-studio alias’s new root behavior. It adds only the exact Studio hostname to the verified existing Admin matcher and checks other routes remain unchanged.
4. Verify direct launch from the installed icon, sign-in, role-denied behavior for a non-Admin test identity, Admin backlink, and a read-only Studio action. The routing probe alone does not test an authenticated session or native installation. An older release or a working HTML page alone is insufficient.

Do not widen authentication, add wildcard auth redirects, or duplicate the Admin service for this hostname. To roll back the edge change, remove only the new exact host rule, leaving canonical Admin and the existing dev-studio alias unchanged.
