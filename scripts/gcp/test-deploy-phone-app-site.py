#!/usr/bin/env python3
"""Fixture tests for deploy-phone-app-site.py's pure insertion logic.

Run: python3 scripts/gcp/test-deploy-phone-app-site.py
"""
import hashlib
from importlib.machinery import SourceFileLoader
from pathlib import Path

HERE = Path(__file__).resolve().parent
deploy = SourceFileLoader('deploy_phone_app_site', str(HERE / 'deploy-phone-app-site.py')).load_module()

FIXTURE = '''phone.elevateforhumanity.org {
  tls {
    issuer acme {
      disable_tlsalpn_challenge
    }
  }
  @sipws path /ws
  handle @sipws {
    reverse_proxy 127.0.0.1:8088
  }
  @pbxProvisioner path /internal/pbx/devices /internal/pbx/devices/status /internal/pbx/devices/revoke
  handle @pbxProvisioner {
    reverse_proxy 127.0.0.1:8090
  }
  respond /healthz "ok" 200
  respond "Not Found" 404
}
'''


def expect_refusal(text, code):
    try:
        deploy.apply_block(text)
    except ValueError as error:
        assert str(error) == code, f'expected {code}, got {error}'
        return
    raise AssertionError(f'expected refusal {code}')


def main():
    # Happy path: block inserted once, before the healthz anchor, and the
    # pre-existing SIP + provisioner handlers are untouched.
    updated, changed = deploy.apply_block(FIXTURE)
    assert changed is True
    assert updated.count(deploy.MARKER) == 1
    assert updated.index(deploy.MARKER) < updated.index(deploy.ANCHOR)
    assert '@sipws' in updated and '@pbxProvisioner' in updated
    assert 'reverse_proxy https://admin.elevateforhumanity.org' in updated
    # The proxy matcher must never swallow the SIP or provisioner paths.
    assert '/ws' not in deploy.BLOCK.split('@phoneApp path')[1].split('\n')[0]
    assert '/internal/' not in deploy.BLOCK

    # Idempotent: a second application changes nothing.
    again, changed_again = deploy.apply_block(updated)
    assert changed_again is False and again == updated

    # Refusals: drifted block, missing anchor, missing site block, and a
    # pre-existing root route all fail closed.
    drifted = updated.replace('/opt/elevate-pbx/phone-app', '/tmp/elsewhere')
    expect_refusal(drifted, 'phone_app_block_requires_review')
    expect_refusal(FIXTURE.replace(deploy.ANCHOR, '  respond /healthz "ok" 201'),
                   'existing_tls_routes_require_review')
    expect_refusal('example.com {\n  respond /healthz "ok" 200\n}\n',
                   'phone_app_site_block_not_found')
    expect_refusal(FIXTURE.replace('  respond /healthz',
                                   '  handle / {\n    respond "hi" 200\n  }\n  respond /healthz'),
                   'existing_root_route_requires_review')

    # The pinned landing hash matches the repository page byte for byte.
    page = HERE.parent.parent / 'infra' / 'pbx' / 'phone-app' / 'index.html'
    assert hashlib.sha256(page.read_bytes()).hexdigest() == deploy.LANDING_SHA256

    # The documented fragment carries the identical block the script inserts.
    fragment = (HERE.parent.parent / 'infra' / 'pbx' / 'phone-app'
                / 'Caddyfile.fragment').read_text()
    assert deploy.BLOCK in fragment

    print('PASS deploy-phone-app-site insertion tests')


if __name__ == '__main__':
    main()
