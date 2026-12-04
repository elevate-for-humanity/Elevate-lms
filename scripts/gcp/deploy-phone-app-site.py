#!/usr/bin/env python3
"""Serve the standalone Elevate Phone app at phone.elevateforhumanity.org.

Adds exactly two handlers to the existing TLS gateway site block:
  /              -> the app download page (installed from the staged,
                    hash-pinned index.html)
  the app surface -> reverse-proxied to the Admin app, which already serves
                    the Elevate Phone PWA. Serving it from this origin is
                    what makes Elevate Phone installable as its own
                    standalone app. /ws (SIP) and /internal/pbx/*
                    (provisioner) are not matched and stay local.

Guarded exactly like repair-pbx-device-proxy.py: config ownership check,
gateway container check, zero-active-calls check, byte backup, in-place
write (the container bind-mounts this inode), caddy validate + reload,
and HTTPS post-checks. Any refusal raises before a single byte changes.
"""
import hashlib
import http.client
import json
from pathlib import Path
import re
import subprocess
import sys

FILE = Path('/opt/elevate-pbx/tls-proxy/Caddyfile')
LANDING_DIR = Path('/opt/elevate-pbx/phone-app')
LANDING_FILE = LANDING_DIR / 'index.html'
# sha256 of infra/pbx/phone-app/index.html in this repository. The workflow
# stages that exact file; a different page is never installed.
LANDING_SHA256 = '1feab3d420d34e6fcd80181d9cf62e723026c109fce0d5fed014c783fc0ae4e5'
MARKER = '# elevate-phone-app-site v1'
BLOCK = '''  # elevate-phone-app-site v1: standalone Elevate Phone app at this origin.
  @phoneAppLanding path /
  handle @phoneAppLanding {
    root * /opt/elevate-pbx/phone-app
    rewrite * /index.html
    file_server
  }
  @phoneApp path /phone /phone/* /login /login/* /auth /auth/* /api /api/* /_next /_next/* /manifest-phone.json /sw-phone.js /icon-phone-192.png /icon-phone-512.png /icon-phone-maskable-512.png /favicon.ico
  handle @phoneApp {
    reverse_proxy https://admin.elevateforhumanity.org
  }
'''
ANCHOR = '  respond /healthz "ok" 200'


def apply_block(original):
    """Pure insertion. Returns (updated_text, changed). Raises ValueError
    with a fixed diagnostic class on anything unreviewed."""
    if 'phone.elevateforhumanity.org {' not in original:
        raise ValueError('phone_app_site_block_not_found')
    if ANCHOR not in original:
        raise ValueError('existing_tls_routes_require_review')
    if MARKER in original:
        if BLOCK in original:
            return original, False
        raise ValueError('phone_app_block_requires_review')
    if '@phoneApp' in original or 'handle / ' in original or 'path /)' in original:
        raise ValueError('existing_root_route_requires_review')
    return original.replace(ANCHOR, BLOCK + ANCHOR, 1), True


def run(args):
    result = subprocess.run(args, capture_output=True, text=True, timeout=60)
    if result.returncode:
        raise ValueError('existing_tls_gateway_command_failed')
    return result.stdout


def https(method, path, body=None):
    connection = http.client.HTTPSConnection('phone.elevateforhumanity.org', 443, timeout=15)
    try:
        connection.request(method, path, body=body,
                           headers={'Content-Type': 'application/json'} if body else {})
        response = connection.getresponse()
        return response.status, response.read()
    finally:
        connection.close()


def post_checks():
    status, body = https('GET', '/')
    if status != 200 or b'Install Elevate Phone' not in body:
        raise ValueError('phone_app_landing_not_verified')
    status, body = https('GET', '/manifest-phone.json')
    if status != 200 or b'Elevate Phone' not in body:
        raise ValueError('phone_app_manifest_not_verified')
    status, _ = https('GET', '/healthz')
    if status != 200:
        raise ValueError('existing_healthz_not_verified')
    status, _ = https('POST', '/internal/pbx/devices', body='{}')
    if status != 401:
        raise ValueError('existing_provisioning_proxy_not_healthy')


def deploy(staged_landing):
    staged = Path(staged_landing)
    digest = hashlib.sha256(staged.read_bytes()).hexdigest()
    if digest != LANDING_SHA256:
        raise ValueError('phone_app_landing_hash_mismatch')
    if FILE.is_symlink() or FILE.stat().st_uid != 0 or FILE.stat().st_mode & 0o022:
        raise ValueError('tls_gateway_config_ownership_unverified')
    running = run(['docker', 'inspect', 'elevate-pbx-wss-proxy',
                   '--format', '{{.State.Running}}']).strip()
    if running != 'true':
        raise ValueError('existing_tls_gateway_not_running')
    if not re.search(r'^0 active calls?$',
                     run(['docker', 'exec', 'pbx_asterisk_1', 'asterisk', '-rx',
                          'core show channels count']), re.M):
        raise ValueError('active_call_or_unverified_state')
    original = FILE.read_text()
    updated, changed = apply_block(original)
    landing_current = (LANDING_FILE.is_file()
                       and hashlib.sha256(LANDING_FILE.read_bytes()).hexdigest() == LANDING_SHA256)
    if not changed:
        if not landing_current:
            raise ValueError('phone_app_landing_missing_after_block')
        post_checks()
        return {'result': 'PASS', 'changed': False, 'scope': 'phone_app_site_only'}
    backup = Path('/var/lib/elevate-pbx/rollback/phone-app-Caddyfile.original')
    backup.parent.mkdir(mode=0o700, parents=True, exist_ok=True)
    if backup.exists() and backup.read_text() != original:
        raise ValueError('existing_proxy_backup_requires_review')
    if not backup.exists():
        backup.write_text(original)
        backup.chmod(0o600)
    LANDING_DIR.mkdir(mode=0o755, parents=True, exist_ok=True)
    landing_tmp = LANDING_DIR / 'index.html.new'
    landing_tmp.write_bytes(staged.read_bytes())
    landing_tmp.chmod(0o644)
    landing_tmp.replace(LANDING_FILE)
    try:
        # Keep the inode: the established container bind-mounts this exact file.
        FILE.write_text(updated)
        run(['docker', 'exec', 'elevate-pbx-wss-proxy', 'caddy', 'validate',
             '--config', '/etc/caddy/Caddyfile', '--adapter', 'caddyfile'])
        run(['docker', 'exec', 'elevate-pbx-wss-proxy', 'caddy', 'reload',
             '--config', '/etc/caddy/Caddyfile', '--adapter', 'caddyfile'])
        post_checks()
    except Exception:
        FILE.write_text(original)
        run(['docker', 'exec', 'elevate-pbx-wss-proxy', 'caddy', 'reload',
             '--config', '/etc/caddy/Caddyfile', '--adapter', 'caddyfile'])
        raise
    return {'result': 'PASS', 'changed': True, 'scope': 'phone_app_site_only'}


if __name__ == '__main__':
    if len(sys.argv) != 2:
        raise SystemExit('usage: deploy-phone-app-site.py <staged index.html>')
    print(json.dumps(deploy(sys.argv[1])))
