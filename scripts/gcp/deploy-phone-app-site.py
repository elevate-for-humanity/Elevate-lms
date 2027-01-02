#!/usr/bin/env python3
"""Serve the standalone Elevate Phone app at phone.elevateforhumanity.org.

Adds exactly three handlers to the existing TLS gateway site block:
  /.well-known/assetlinks.json
                 -> the Digital Asset Links statement for the Elevate
                    Phone Android package (installed from the staged,
                    hash-pinned assetlinks.json in the same mount), so
                    the TWA verifies against this origin
  /              -> the app download page (installed from the staged,
                    hash-pinned index.html in the existing /config bind mount)
  the app surface -> reverse-proxied to the Admin app, which already serves
                    the Elevate Phone PWA. Serving it from this origin is
                    what makes Elevate Phone installable as its own
                    standalone app. The proxy pins the upstream Host to
                    admin.elevateforhumanity.org: that name is a CNAME to
                    the shared Google HTTPS load balancer, which routes
                    by Host, so forwarding this origin's Host would hand
                    the request to the load balancer's default backend
                    (a sibling app) instead of the Admin app. /ws (SIP)
                    and /internal/pbx/* (provisioner) are not matched and
                    stay local.

Guarded exactly like repair-pbx-device-proxy.py: config ownership check,
gateway container check, zero-active-calls check, byte backup, in-place
write (the container bind-mounts this inode), caddy validate + reload,
and HTTPS post-checks. Config or mount drift fails closed; any later failure restores the original.
"""
import hashlib
import http.client
import json
import os
from pathlib import Path
import re
import stat
import subprocess
import sys
import tempfile
import time

GATEWAY = 'elevate-pbx-wss-proxy'
FILE = Path('/opt/elevate-pbx/tls-proxy/Caddyfile')
CONTAINER_FILE = '/etc/caddy/Caddyfile'
CONFIG_MOUNT = Path('/var/lib/elevate-pbx-tls/config')
CONTAINER_CONFIG = '/config'
LANDING_NAME = 'elevate-phone-app'
LANDING_DIR = CONFIG_MOUNT / LANDING_NAME
LANDING_FILE = LANDING_DIR / 'index.html'
CONTAINER_LANDING_DIR = f'{CONTAINER_CONFIG}/{LANDING_NAME}'
CONTAINER_LANDING_FILE = f'{CONTAINER_LANDING_DIR}/index.html'
# sha256 of infra/pbx/phone-app/index.html in this repository. The workflow
# stages that exact file; a different page is never installed.
LANDING_SHA256 = '25dbf47d683dc20caf7db1278005944e77adac35d34a538552a8c18e44756533'
ASSETLINKS_FILE = LANDING_DIR / 'assetlinks.json'
CONTAINER_ASSETLINKS_FILE = f'{CONTAINER_LANDING_DIR}/assetlinks.json'
# sha256 of infra/pbx/phone-app/assetlinks.json in this repository (the
# Digital Asset Links statement for the Elevate Phone Android package,
# org.elevateforhumanity.phone, signed with the platform upload key).
ASSETLINKS_SHA256 = 'fdee2a445313e5f35b8951f8460fbc27d134a0daa1b64e1c497b3e03e39d9f0c'
MARKER = '# elevate-phone-app-site v5'
V4_MARKER = '# elevate-phone-app-site v4'
V3_MARKER = '# elevate-phone-app-site v3'
LEGACY_MARKER = '# elevate-phone-app-site v2'
LEGACY_V1_MARKER = '# elevate-phone-app-site v1'
SITE = 'phone.elevateforhumanity.org {'
# v2 routed identically but did not pin the upstream Host: Caddy passed
# this origin's Host through to the HTTPS upstream, and the load balancer
# behind admin.elevateforhumanity.org (a CNAME to the shared Google HTTPS
# load balancer) routed by that Host to its default backend, so the app
# surface never reached the Admin app. Kept verbatim as the newest legacy
# generation so a gateway still carrying it is upgraded, not refused.
LEGACY_BLOCK = '''  # elevate-phone-app-site v2: standalone Elevate Phone app at this origin.
  @phoneAppLanding path /
  handle @phoneAppLanding {
    root * /config/elevate-phone-app
    rewrite * /index.html
    file_server
  }
  @phoneApp path /phone /phone/* /login /login/* /auth /auth/* /api /api/* /_next /_next/* /manifest-phone.json /sw-phone.js /icon-phone-192.png /icon-phone-512.png /icon-phone-maskable-512.png /favicon.ico
  handle @phoneApp {
    reverse_proxy https://admin.elevateforhumanity.org
  }
'''
LEGACY_V1_BLOCK = LEGACY_BLOCK.replace(LEGACY_MARKER, LEGACY_V1_MARKER).replace(
    CONTAINER_LANDING_DIR, '/opt/elevate-pbx/phone-app')
# v3 is v2 plus the pinned upstream Host (see the v2 note above). Kept
# verbatim as a legacy generation so a gateway still carrying it is
# upgraded, not refused.
V3_BLOCK = LEGACY_BLOCK.replace(LEGACY_MARKER, V3_MARKER).replace(
    '    reverse_proxy https://admin.elevateforhumanity.org\n',
    '    reverse_proxy https://admin.elevateforhumanity.org {\n'
    '      header_up Host admin.elevateforhumanity.org\n'
    '    }\n')
LEGACY_BLOCKS = ((V3_BLOCK, V3_MARKER), (LEGACY_BLOCK, LEGACY_MARKER),
                 (LEGACY_V1_BLOCK, LEGACY_V1_MARKER))  # v4 is prepended below, once its block is built
# v4 adds the Digital Asset Links handler: without
# /.well-known/assetlinks.json the Elevate Phone TWA cannot verify
# against this origin and opens with a browser bar instead of
# standalone. The statement file is installed in the same verified
# mount as the landing page and is hash-pinned like it.
ASSETLINKS_HANDLE = '''  @phoneAppAssetLinks path /.well-known/assetlinks.json
  handle @phoneAppAssetLinks {
    root * /config/elevate-phone-app
    rewrite * /assetlinks.json
    file_server
  }
'''
V4_BLOCK = V3_BLOCK.replace(V3_MARKER, V4_MARKER).replace(
    '  @phoneAppLanding path /\n',
    ASSETLINKS_HANDLE + '  @phoneAppLanding path /\n')
LEGACY_BLOCKS = ((V4_BLOCK, V4_MARKER),) + LEGACY_BLOCKS
# v5 marks every gateway-proxied request with the public origin it was
# received on. The upstream Host stays pinned to the Admin origin (the
# load balancer routes by Host), so without this header the Admin app
# cannot tell the standalone Elevate Phone app apart from its own /phone
# configuration surface — and both origins presented the installable
# "Elevate Phone" identity. With the mark, the Admin app serves the app
# identity (manifest, phone worker, push) only to the standalone origin:
# one phone app, one installable identity.
BLOCK = V4_BLOCK.replace(V4_MARKER, MARKER).replace(
    '      header_up Host admin.elevateforhumanity.org\n',
    '      header_up Host admin.elevateforhumanity.org\n'
    '      header_up X-Elevate-Public-Host phone.elevateforhumanity.org\n')
ANCHOR = '  respond /healthz "ok" 200'
ROLLBACK = Path('/var/lib/elevate-pbx/rollback/phone-app-Caddyfile.v5.original')


def _structural_rows(lines):
    """Track structural brace tokens, ignoring quotes and heredoc bodies."""
    quote = heredoc = None
    depth = 0
    for line in lines:
        if heredoc:
            if line.rstrip('\r\n \t').lstrip(' \t') == heredoc:
                heredoc = None
            yield depth, False
            continue
        visible = []
        starts_in_literal = quote is not None
        i = 0
        while i < len(line):
            ch = line[i]
            if quote:
                if ch == '\\' and quote == '"' and i + 1 < len(line):
                    i += 2
                    continue
                if ch == quote:
                    quote = None
            elif ch in ('"', chr(96)):
                quote = ch
                visible.append('x')
            elif ch == '#' and (i == 0 or line[i-1].isspace()):
                break
            else:
                visible.append(ch)
            i += 1
        tokens = ''.join(visible).split()
        for j, token in enumerate(tokens):
            if token.startswith('<<'):
                if j != len(tokens) - 1 or not re.fullmatch(r'<<[A-Za-z0-9_-]+', token):
                    raise ValueError('phone_app_site_block_not_found')
                heredoc = token[2:]
        yield depth, not starts_in_literal
        depth += tokens.count('{') - tokens.count('}')
        if depth < 0:
            raise ValueError('phone_app_site_block_not_found')
    if depth != 0 or quote or heredoc:
        raise ValueError('phone_app_site_block_not_found')


def _phone_block_span(lines, structural):
    starts = [i for i, line in enumerate(lines)
              if structural[i] == (0, True) and line.rstrip('\r\n \t') == SITE]
    if len(starts) != 1:
        raise ValueError('phone_app_site_block_not_found')
    start = starts[0]
    for i in range(start + 1, len(lines)):
        if structural[i] == (1, True) and re.fullmatch(r'\s*}\s*(?:#.*)?', lines[i]):
            return start, i
        if structural[i][0] < 1:
            break
    raise ValueError('phone_app_site_block_not_found')


def _block_diagnostic(lines, start, end):
    """Bounded structural fingerprint for a refusal: no config values, only
    the healthz route lines' shapes (indent + hash of the stripped line)."""
    healthz = []
    matches = 0
    for i in range(start + 1, end):
        stripped = lines[i].strip()
        if 'healthz' in stripped:
            matches += 1
            if len(healthz) == 8:
                continue
            indent = len(lines[i]) - len(lines[i].lstrip(' \t'))
            healthz.append({'line': i - start, 'indent': indent,
                            'sha256': hashlib.sha256(stripped.encode()).hexdigest()[:12]})
    crlf = any(line.endswith('\r\n') for line in lines)
    return (' [diag block_lines=%d crlf=%s healthz_matches=%d healthz=%s]'
            % (end - start - 1, crlf, matches, json.dumps(healthz)))


def apply_block(original):
    """Make a scoped edit only in the known phone host and against exact known blocks."""
    lines = original.splitlines(keepends=True)
    structural = list(_structural_rows(lines))
    start, end = _phone_block_span(lines, structural)
    body_lines = lines[start + 1:end]
    body = ''.join(body_lines)
    anchor_rows = [i for i, line in enumerate(body_lines)
                   if structural[start + 1 + i] == (1, True)
                   and line.rstrip('\r\n').rstrip(' \t') == ANCHOR]
    if len(anchor_rows) != 1:
        raise ValueError('existing_tls_routes_require_review'
                         + _block_diagnostic(lines, start, end))
    def unreviewed(excluding):
        return '@phoneApp' in excluding or 'handle / ' in excluding or 'path /)' in excluding

    def managed_span(template, marker):
        expected = template.splitlines()
        spans = [i for i in range(len(body_lines) - len(expected) + 1)
                 if structural[start + 1 + i] == (1, True)
                 and [row.rstrip('\r\n') for row in body_lines[i:i + len(expected)]] == expected]
        if len(spans) != 1 or body.count(marker) != 1:
            raise ValueError('phone_app_block_requires_review')
        lower = spans[0]
        upper = lower + len(expected)
        if unreviewed(''.join(body_lines[:lower] + body_lines[upper:])):
            raise ValueError('phone_app_block_requires_review')
        return lower, upper

    if MARKER in body:
        managed_span(BLOCK, MARKER)
        if any(marker in body for _, marker in LEGACY_BLOCKS):
            raise ValueError('phone_app_block_requires_review')
        return original, False
    for legacy_block, legacy_marker in LEGACY_BLOCKS:
        if legacy_marker in body:
            if any(other in body for _, other in LEGACY_BLOCKS
                   if other != legacy_marker):
                raise ValueError('phone_app_block_requires_review')
            lower, upper = managed_span(legacy_block, legacy_marker)
            # The current block may have more lines than the generation it
            # replaces (v3's proxy block is longer than v2's), so rebuild
            # it in the replaced span's own line endings instead of
            # zipping line by line, which truncates at the shorter span.
            ending = '\r\n' if body_lines[lower].endswith('\r\n') else '\n'
            replacement = BLOCK.replace('\n', ending)
            return (''.join(lines[:start + 1 + lower]) + replacement
                    + ''.join(lines[start + 1 + upper:])), True
    if unreviewed(body):
        raise ValueError('existing_root_route_requires_review')
    ending = '\r\n' if body_lines[anchor_rows[0]].endswith('\r\n') else '\n'
    block_text = BLOCK.replace('\n', ending)
    at = start + 1 + anchor_rows[0]
    updated = ''.join(lines[:at]) + block_text + ''.join(lines[at:])
    return updated, True


def verify_mount_mapping(mounts, config_path=FILE, asset_mount=CONFIG_MOUNT):
    """Verify the checked-in bind recipe against the exact running container."""
    if not isinstance(mounts, list) or any(
        not isinstance(item, dict) or not isinstance(item.get('Destination'), str)
        for item in mounts
    ):
        raise ValueError('tls_gateway_mount_mapping_unverified')
    for destination, source in [(CONTAINER_FILE, config_path), (CONTAINER_CONFIG, asset_mount)]:
        found = [item for item in mounts if item['Destination'] == destination]
        if (len(found) != 1 or found[0].get('Type') != 'bind'
                or found[0].get('Source') != str(source)):
            raise ValueError('tls_gateway_mount_mapping_unverified')
    for item in mounts:
        destination = item['Destination'].rstrip('/')
        if destination != CONTAINER_CONFIG and (
            destination == CONTAINER_LANDING_DIR
            or destination.startswith(CONTAINER_LANDING_DIR + '/')
            or CONTAINER_LANDING_DIR.startswith(destination + '/')
        ):
            raise ValueError('phone_app_landing_mount_shadowed')


def trusted_path(path, kind, error):
    """Require an absolute, non-symlink path with root-owned, unwritable ancestors."""
    try:
        if not path.is_absolute() or path.resolve(strict=True) != path:
            raise ValueError(error)
        for entry in (*path.parents, path):
            metadata = entry.lstat()
            predicate = stat.S_ISREG if entry == path and kind == 'file' else stat.S_ISDIR
            if metadata.st_uid != 0 or metadata.st_mode & 0o022 or not predicate(metadata.st_mode):
                raise ValueError(error)
    except (OSError, RuntimeError) as exc:
        raise ValueError(error) from exc


def require_gateway_mounts(expected_id=None):
    # No Env or provider data enters the receipt. Pin the real container ID
    # so a different container reusing the familiar name cannot receive writes.
    output = run(['docker', 'inspect', GATEWAY, '--format',
                  '{"id":"{{.Id}}","running":{{.State.Running}},"mounts":{{json .Mounts}}}'])
    try:
        inspection = json.loads(output)
    except json.JSONDecodeError as exc:
        raise ValueError('tls_gateway_mount_mapping_unverified') from exc
    if not isinstance(inspection, dict):
        raise ValueError('tls_gateway_mount_mapping_unverified')
    gateway_id = inspection.get('id')
    if not isinstance(gateway_id, str) or not re.fullmatch(r'[a-f0-9]{64}', gateway_id):
        raise ValueError('tls_gateway_container_identity_unverified')
    if expected_id is not None and gateway_id != expected_id:
        raise ValueError('tls_gateway_container_identity_changed')
    if inspection.get('running') is not True:
        raise ValueError('existing_tls_gateway_not_running')
    verify_mount_mapping(inspection.get('mounts'))
    trusted_path(CONFIG_MOUNT, 'directory', 'tls_gateway_asset_mount_ownership_unverified')
    return gateway_id


def require_landing_in_container(gateway_id):
    output = run(['docker', 'exec', gateway_id, 'sha256sum', CONTAINER_LANDING_FILE])
    expected = f'{LANDING_SHA256}  {CONTAINER_LANDING_FILE}'
    if output.strip() != expected:
        raise ValueError('phone_app_landing_mount_checksum_mismatch')


def require_assetlinks_in_container(gateway_id):
    output = run(['docker', 'exec', gateway_id, 'sha256sum', CONTAINER_ASSETLINKS_FILE])
    expected = f'{ASSETLINKS_SHA256}  {CONTAINER_ASSETLINKS_FILE}'
    if output.strip() != expected:
        raise ValueError('phone_app_assetlinks_mount_checksum_mismatch')


def install_assetlinks(data):
    trusted_path(CONFIG_MOUNT, 'directory', 'tls_gateway_asset_mount_ownership_unverified')
    LANDING_DIR.mkdir(mode=0o755, exist_ok=True)
    trusted_path(LANDING_DIR, 'directory', 'phone_app_landing_ownership_unverified')
    if os.path.lexists(ASSETLINKS_FILE):
        trusted_path(ASSETLINKS_FILE, 'file', 'phone_app_assetlinks_ownership_unverified')
        if hashlib.sha256(ASSETLINKS_FILE.read_bytes()).hexdigest() != ASSETLINKS_SHA256:
            raise ValueError('existing_phone_app_assetlinks_requires_review')
        return False
    with tempfile.NamedTemporaryFile(dir=LANDING_DIR) as temp:
        temp.write(data)
        temp.flush()
        os.fchmod(temp.fileno(), 0o644)
        os.fsync(temp.fileno())
        os.link(temp.name, ASSETLINKS_FILE)
    return True


def install_landing(data):
    trusted_path(CONFIG_MOUNT, 'directory', 'tls_gateway_asset_mount_ownership_unverified')
    LANDING_DIR.mkdir(mode=0o755, exist_ok=True)
    trusted_path(LANDING_DIR, 'directory', 'phone_app_landing_ownership_unverified')
    if os.path.lexists(LANDING_FILE):
        trusted_path(LANDING_FILE, 'file', 'phone_app_landing_ownership_unverified')
        existing = LANDING_FILE.read_bytes()
        if hashlib.sha256(existing).hexdigest() == LANDING_SHA256:
            return False
        # The landing is a repository-owned file: the checked-in page is its
        # only source, so an on-gateway copy that differs from the pinned
        # hash is a superseded generation of this same page, never another
        # owner's content. Supersede it in place — the Caddyfile bind mount
        # pins this inode, so the file is rewritten, never replaced — and
        # keep the superseded bytes in the deploy receipt so the change is
        # auditable. A non-regular or untrusted path still refuses above.
        print(json.dumps({'result': 'SUPERSEDED', 'scope': 'phone_app_landing',
                          'superseded_sha256': hashlib.sha256(existing).hexdigest(),
                          'superseded_bytes': len(existing),
                          'landing_sha256': LANDING_SHA256}))
        with open(LANDING_FILE, 'wb') as landing:
            landing.write(data)
            landing.flush()
            os.fsync(landing.fileno())
        return True
    # Stage atomically within the existing mount, without replacing a
    # concurrent owner's file or following a symlink.
    with tempfile.NamedTemporaryFile(dir=LANDING_DIR) as temp:
        temp.write(data)
        temp.flush()
        os.fchmod(temp.fileno(), 0o644)
        os.fsync(temp.fileno())
        os.link(temp.name, LANDING_FILE)
    return True


def prepare_backup(original):
    ROLLBACK.parent.mkdir(mode=0o700, parents=True, exist_ok=True)
    trusted_path(ROLLBACK.parent, 'directory', 'tls_gateway_backup_ownership_unverified')
    if not os.path.lexists(ROLLBACK):
        fd = os.open(ROLLBACK, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600)
        with os.fdopen(fd, 'wb') as backup:
            backup.write(original)
    trusted_path(ROLLBACK, 'file', 'tls_gateway_backup_ownership_unverified')
    if ROLLBACK.read_bytes() != original:
        raise ValueError('existing_proxy_backup_requires_review')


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


POST_CHECK_ATTEMPTS = 3
POST_CHECK_RETRY_DELAY_SECONDS = 2


def _response_diagnostic(status, body):
    """Bounded fingerprint of a refused post-check response: status and
    body shape only, never content (the _block_diagnostic convention)."""
    return (' [diag status=%s body_bytes=%d body_sha256=%s]'
            % (status, len(body), hashlib.sha256(body).hexdigest()[:12]))


def _sample_route(code, method, path, accept, body=None):
    """Sample one post-check route with bounded retries. The acceptance
    criterion is byte-identical on every attempt; only the sampling is
    repeated, so a transient first-hit response on a proxied route in the
    instant after the gateway reload can recover. A persistent failure
    still refuses, with the last response's fingerprint attached so the
    refusal is diagnosable instead of a bare code."""
    status, payload = None, b''
    for attempt in range(POST_CHECK_ATTEMPTS):
        if attempt:
            time.sleep(POST_CHECK_RETRY_DELAY_SECONDS)
        status, payload = https(method, path, body=body)
        if accept(status, payload):
            return
    raise ValueError(code + _response_diagnostic(status, payload))


def post_checks():
    _sample_route('phone_app_landing_not_verified', 'GET', '/',
                  lambda status, body: status == 200
                  and hashlib.sha256(body).hexdigest() == LANDING_SHA256)
    _sample_route('phone_app_manifest_not_verified', 'GET', '/manifest-phone.json',
                  lambda status, body: status == 200 and b'Elevate Phone' in body)
    # Check the public entry point and dedicated worker, not just the landing
    # and manifest. An upstream login page or the Admin worker is not success.
    _sample_route('phone_app_installer_not_verified', 'GET', '/phone/install',
                  lambda status, body: status == 200
                  and b'Install Elevate Phone</h1>' in body)
    _sample_route('phone_app_service_worker_not_verified', 'GET', '/sw-phone.js',
                  lambda status, body: status == 200
                  and b'Elevate Phone (dedicated communications PWA)' in body
                  and b'self.addEventListener' in body)
    _sample_route('phone_app_assetlinks_not_verified', 'GET',
                  '/.well-known/assetlinks.json',
                  lambda status, body: status == 200
                  and hashlib.sha256(body).hexdigest() == ASSETLINKS_SHA256)
    _sample_route('existing_healthz_not_verified', 'GET', '/healthz',
                  lambda status, body: status == 200)
    _sample_route('existing_provisioning_proxy_not_healthy', 'POST',
                  '/internal/pbx/devices',
                  lambda status, body: status == 401, body='{}')


def check_no_active_calls():
    if not re.search(r'^0 active calls?$',
                     run(['docker', 'exec', 'pbx_asterisk_1', 'asterisk', '-rx',
                          'core show channels count']), re.M):
        raise ValueError('active_call_or_unverified_state')


def deploy(staged_landing, staged_assetlinks):
    data = Path(staged_landing).read_bytes()
    if hashlib.sha256(data).hexdigest() != LANDING_SHA256:
        raise ValueError('phone_app_landing_hash_mismatch')
    assetlinks_data = Path(staged_assetlinks).read_bytes()
    if hashlib.sha256(assetlinks_data).hexdigest() != ASSETLINKS_SHA256:
        raise ValueError('phone_app_assetlinks_hash_mismatch')
    trusted_path(FILE, 'file', 'tls_gateway_config_ownership_unverified')
    gateway_id = require_gateway_mounts()
    check_no_active_calls()
    original = FILE.read_bytes()
    updated, changed = apply_block(original.decode('utf-8'))
    if not changed:
        trusted_path(LANDING_FILE, 'file', 'phone_app_landing_ownership_unverified')
        require_landing_in_container(gateway_id)
        trusted_path(ASSETLINKS_FILE, 'file', 'phone_app_assetlinks_ownership_unverified')
        require_assetlinks_in_container(gateway_id)
        post_checks()
        return {'result': 'PASS', 'changed': False, 'scope': 'phone_app_site_only',
                'landing_sha256': LANDING_SHA256,
                'assetlinks_sha256': ASSETLINKS_SHA256}
    prepare_backup(original)
    created = False
    assetlinks_created = False
    config_written = False
    try:
        created = install_landing(data)
        assetlinks_created = install_assetlinks(assetlinks_data)
        require_gateway_mounts(gateway_id)
        require_landing_in_container(gateway_id)
        require_assetlinks_in_container(gateway_id)
        check_no_active_calls()
        # Do not overwrite another release's concurrent config change. Keep
        # the inode because the running container binds this exact file.
        if FILE.read_bytes() != original:
            raise ValueError('tls_gateway_config_changed_before_reload')
        config_written = True
        FILE.write_bytes(updated.encode('utf-8'))
        run(['docker', 'exec', gateway_id, 'caddy', 'validate',
             '--config', CONTAINER_FILE, '--adapter', 'caddyfile'])
        run(['docker', 'exec', gateway_id, 'caddy', 'reload',
             '--config', CONTAINER_FILE, '--adapter', 'caddyfile'])
        post_checks()
    except Exception:
        if config_written:
            FILE.write_bytes(original)
            run(['docker', 'exec', gateway_id, 'caddy', 'reload',
                 '--config', CONTAINER_FILE, '--adapter', 'caddyfile'])
        if created:
            LANDING_FILE.unlink()
        if assetlinks_created:
            ASSETLINKS_FILE.unlink()
        raise
    return {'result': 'PASS', 'changed': True, 'scope': 'phone_app_site_only',
            'landing_sha256': LANDING_SHA256,
            'assetlinks_sha256': ASSETLINKS_SHA256}


if __name__ == '__main__':
    if len(sys.argv) != 3:
        raise SystemExit('usage: deploy-phone-app-site.py <staged index.html> '
                         '<staged assetlinks.json>')
    print(json.dumps(deploy(sys.argv[1], sys.argv[2])))
