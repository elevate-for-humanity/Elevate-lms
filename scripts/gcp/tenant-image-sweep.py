#!/usr/bin/env python3
"""
Tenant image-ownership sweep (owner order, Dec 25, 2026).

Post-publish counterpart to the builder's publish QA gate: crawls every
published tenant site's rendered pages and flags any image reference that
belongs to a different tenant —

  * a website-assets upload whose {userId}/{websiteId} path segments name
    a different site or owner  -> cross_tenant_asset_live
  * a partner-library photo (/images/partners/{slug}/) on a site that does
    not declare that partner    -> partner_image_live

This is the check that would have caught the Salon Saloon twitter:image
leftover on Paul McIntosh's homepage without Elizabeth finding it first:
share-image meta tags are extracted alongside <img> references.

Defects are filed, not just printed: every newly seen defect is appended
to defects.jsonl in the state dir (default ~/workspace/tenant-image-sweep)
with a stable fingerprint, and latest-report.md is rewritten each run.
Exit code is 1 when new defects were filed, 0 otherwise, so the standing
watcher (cron: tenant-image-ownership-sweep) reports only on change.

Usage:
  sweep.py                      # crawl all published tenant sites
  sweep.py --site paul          # crawl one subdomain only
  sweep.py --fixture page.html --website-id <uuid> --owner-user-id <uuid>
                                # check a local HTML file as one page of
                                # the given site (planted-reference proof)
"""
import argparse
import hashlib
import html as html_lib
import json
import os
import re
import subprocess
import sys
import urllib.request
import urllib.error
from datetime import datetime, timezone
from urllib.parse import urljoin, urlparse

SB_QUERY = os.path.expanduser("~/workspace/custom-connectors/custom.supabase/bin/sb-query.py")
STATE_DIR = os.path.expanduser("~/workspace/tenant-image-sweep")
UA = {"User-Agent": "TenantImageSweep/1.0 (+elevateforhumanity.org)"}

ASSET_RE = re.compile(r"/storage/v1/object/public/website-assets/([0-9a-fA-F-]{36})/([0-9a-fA-F-]{36})/")
PARTNER_RE = re.compile(r"/images/partners/([^/\"'?#]+)/")
META_RE = re.compile(r"<meta[^>]+(?:property|name)=\"(og:image(?::secure_url)?|twitter:image)\"[^>]*>", re.I)
CONTENT_RE = re.compile(r"content=\"([^\"]+)\"", re.I)
IMG_RE = re.compile(r"<img[^>]+src=\"([^\"]+)\"", re.I)
SRCSET_RE = re.compile(r"srcset=\"([^\"]+)\"", re.I)
POSTER_RE = re.compile(r"poster=\"([^\"]+)\"", re.I)
BG_RE = re.compile(r"background-image\s*:\s*url\(([^)]+)\)", re.I)


def now_iso():
    return datetime.now(timezone.utc).isoformat()


def extract_refs(page_html):
    """All image references a visitor's browser would see, meta included."""
    refs = []
    for tag in META_RE.findall(page_html):
        pass  # names only; contents pulled below per-tag
    for m in re.finditer(r"<meta[^>]+>", page_html, re.I):
        tag = m.group(0)
        name = re.search(r"(?:property|name)=\"(og:image(?::secure_url)?|twitter:image)\"", tag, re.I)
        if name:
            content = CONTENT_RE.search(tag)
            if content:
                refs.append((f"meta:{name.group(1)}", html_lib.unescape(content.group(1))))
    for m in IMG_RE.finditer(page_html):
        refs.append(("img", html_lib.unescape(m.group(1))))
    for m in SRCSET_RE.finditer(page_html):
        for candidate in m.group(1).split(","):
            url = candidate.strip().split(" ")[0]
            if url:
                refs.append(("srcset", html_lib.unescape(url)))
    for m in POSTER_RE.finditer(page_html):
        refs.append(("poster", html_lib.unescape(m.group(1))))
    for m in BG_RE.finditer(page_html):
        refs.append(("background", html_lib.unescape(m.group(1).strip("\"' "))))
    return refs


def classify(ref_url, site):
    """Return a defect dict or None. Mirrors lib/website-builder/publish-qa.ts."""
    asset = ASSET_RE.search(ref_url)
    if asset:
        uid, wid = asset.group(1), asset.group(2)
        if wid != site["id"] or (site.get("user_id") and uid != site["user_id"]):
            return {
                "code": "cross_tenant_asset_live",
                "detail": f"image uploaded to a different website (asset owner {uid}, website {wid})",
            }
        return None
    partner = PARTNER_RE.search(ref_url)
    if partner:
        slug = partner.group(1).lower()
        if slug != (site.get("partner_slug") or ""):
            return {
                "code": "partner_image_live",
                "detail": f"photo from the '{slug}' partner library on a site that does not declare that partner",
            }
    return None


def fetch(url):
    req = urllib.request.Request(url, headers=UA)
    with urllib.request.urlopen(req, timeout=20) as resp:
        return resp.status, resp.read().decode("utf-8", "replace")


def check_page(site, page_url, page_html, findings):
    for via, raw in extract_refs(page_html):
        absolute = urljoin(page_url, raw)
        defect = classify(absolute, site)
        if defect:
            fingerprint = hashlib.sha1(
                f"{site['id']}|{page_url}|{defect['code']}|{absolute}".encode()
            ).hexdigest()
            findings.append({
                "fingerprint": fingerprint,
                "site": site.get("site_name") or site.get("subdomain"),
                "subdomain": site.get("subdomain"),
                "website_id": site["id"],
                "page": page_url,
                "via": via,
                "ref": absolute,
                **defect,
                "found_at": now_iso(),
            })


def load_sites(only=None):
    sql = (
        "select id, user_id, subdomain, site_name, "
        "site_config->'meta'->>'partnerSlug' as partner_slug, "
        "coalesce((select jsonb_agg(p->>'slug') from jsonb_array_elements(coalesce(site_config->'pages','[]'::jsonb)) p), '[]'::jsonb) as slugs "
        "from user_websites where is_published = true"
    )
    if only:
        sql += f" and subdomain = '{only}'"
    out = subprocess.run(["python3", SB_QUERY, sql], capture_output=True, text=True, timeout=120)
    rows = json.loads(out.stdout)
    sites = []
    for row in rows:
        slugs = row.get("slugs") or ["/"]
        sites.append({**row, "page_slugs": slugs})
    return sites


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--site", help="only crawl this subdomain")
    parser.add_argument("--fixture", help="local HTML file to check instead of crawling")
    parser.add_argument("--website-id")
    parser.add_argument("--owner-user-id")
    parser.add_argument("--partner-slug")
    parser.add_argument("--state-dir", default=STATE_DIR)
    args = parser.parse_args()

    findings = []
    pages_checked = 0
    refs_checked = 0
    warnings = []

    if args.fixture:
        if not args.website_id:
            parser.error("--fixture requires --website-id")
        site = {
            "id": args.website_id,
            "user_id": args.owner_user_id,
            "subdomain": "fixture",
            "site_name": "fixture",
            "partner_slug": args.partner_slug,
        }
        with open(args.fixture, encoding="utf-8", errors="replace") as fh:
            page_html = fh.read()
        pages_checked = 1
        refs_checked = len(extract_refs(page_html))
        check_page(site, "fixture://page", page_html, findings)
    else:
        for site in load_sites(args.site):
            base = f"https://{site['subdomain']}.elevateforhumanity.org"
            for slug in site["page_slugs"]:
                url = base + ("" if slug == "/" else slug)
                try:
                    status, page_html = fetch(url)
                except Exception as exc:  # noqa: BLE001 - a dead page is a warning, not a defect
                    warnings.append(f"{url}: {exc}")
                    continue
                if status != 200:
                    warnings.append(f"{url}: HTTP {status}")
                    continue
                pages_checked += 1
                refs_checked += len(extract_refs(page_html))
                check_page(site, url, page_html, findings)

    # File new defects (dedupe by fingerprint against everything ever filed).
    os.makedirs(args.state_dir, exist_ok=True)
    known_path = os.path.join(args.state_dir, "known.json")
    ledger_path = os.path.join(args.state_dir, "defects.jsonl")
    known = set()
    if os.path.exists(known_path):
        known = set(json.load(open(known_path)))
    new_defects = [f for f in findings if f["fingerprint"] not in known]
    if new_defects:
        with open(ledger_path, "a", encoding="utf-8") as fh:
            for defect in new_defects:
                fh.write(json.dumps(defect) + "\n")
        known.update(f["fingerprint"] for f in new_defects)
        json.dump(sorted(known), open(known_path, "w"))

    report = [
        f"# Tenant image-ownership sweep — {now_iso()}",
        "",
        f"Pages checked: {pages_checked} · image references checked: {refs_checked}",
        f"Defects on live pages now: {len(findings)} · newly filed this run: {len(new_defects)}",
        "",
    ]
    for defect in findings:
        marker = "NEW " if defect in new_defects else ""
        report.append(
            f"- {marker}[{defect['code']}] {defect['site']} ({defect['subdomain']}) "
            f"{defect['page']} via {defect['via']}: {defect['ref']} — {defect['detail']}"
        )
    if warnings:
        report += ["", "Warnings (pages not checked):"] + [f"- {w}" for w in warnings]
    with open(os.path.join(args.state_dir, "latest-report.md"), "w", encoding="utf-8") as fh:
        fh.write("\n".join(report) + "\n")
    with open(os.path.join(args.state_dir, "last-run.json"), "w", encoding="utf-8") as fh:
        json.dump({
            "ran_at": now_iso(), "pages_checked": pages_checked, "refs_checked": refs_checked,
            "defects_now": len(findings), "new_defects": len(new_defects), "warnings": warnings,
        }, fh, indent=1)

    for defect in findings:
        tag = "NEW DEFECT" if defect in new_defects else "DEFECT"
        print(f"{tag} [{defect['code']}] {defect['site']} {defect['page']} via {defect['via']}: {defect['ref']} — {defect['detail']}")
    for warning in warnings:
        print(f"WARNING {warning}")
    print(f"SWEEP pages={pages_checked} refs={refs_checked} defects={len(findings)} new={len(new_defects)}")
    return 1 if new_defects else 0


if __name__ == "__main__":
    sys.exit(main())
