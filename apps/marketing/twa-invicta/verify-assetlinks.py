#!/usr/bin/env python3
"""Invicta Play guard: the published Digital Asset Links must name the
submitted package, or verification fails.

Ground truth: the app submitted to Google Play on Dec 25, 2026 (in review)
is package com.elevateforhumanity.invicta, built with the Bubblewrap TWA in
this directory. A Play package name can never change after submission, so
the live assetlinks.json and this folder's twa-manifest.json must agree with
it forever. This check exists because the retired Gradle pipeline
(infra/invicta-android) asserted a different package and nothing cross-checked
the published file.

Usage: python3 verify-assetlinks.py [--site https://joininvicta.com]
Exits 0 on PASS, 1 on any mismatch.
"""
import argparse, json, sys, urllib.request
from pathlib import Path

EXPECTED_PACKAGE = "com.elevateforhumanity.invicta"
SITES = ["https://joininvicta.com", "https://www.elevateforhumanity.org"]

def fetch_json(url):
    req = urllib.request.Request(url, headers={"User-Agent": "invicta-assetlinks-guard/1.0"})
    with urllib.request.urlopen(req, timeout=20) as res:
        if res.status != 200:
            raise SystemExit(f"FAIL: {url} returned HTTP {res.status}")
        return json.loads(res.read().decode("utf-8"))

def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--site", action="append", dest="sites")
    args = ap.parse_args()
    sites = args.sites or SITES

    manifest = json.loads((Path(__file__).parent / "twa-manifest.json").read_text())
    if manifest.get("packageId") != EXPECTED_PACKAGE:
        raise SystemExit(f"FAIL: twa-manifest.json packageId={manifest.get('packageId')!r} "
                         f"!= submitted package {EXPECTED_PACKAGE}")

    for site in sites:
        stmts = fetch_json(site.rstrip("/") + "/.well-known/assetlinks.json")
        apps = [s for s in stmts if s.get("target", {}).get("namespace") == "android_app"]
        if len(apps) != 1:
            raise SystemExit(f"FAIL: {site} assetlinks has {len(apps)} android_app statements, expected 1")
        target = apps[0]["target"]
        if target.get("package_name") != EXPECTED_PACKAGE:
            raise SystemExit(f"FAIL: {site} assetlinks package_name={target.get('package_name')!r} "
                             f"!= submitted package {EXPECTED_PACKAGE}")
        fps = target.get("sha256_cert_fingerprints") or []
        if len(fps) < 2 or any("REPLACE" in f or "PLACEHOLDER" in f.upper() for f in fps):
            raise SystemExit(f"FAIL: {site} assetlinks fingerprints look incomplete/placeholder: {fps}")
        print(f"PASS: {site} assetlinks package={target['package_name']} fingerprints={len(fps)}")
    print("PASS: published assetlinks match the submitted Play package")
    return 0

if __name__ == "__main__":
    sys.exit(main())
