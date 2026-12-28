#!/usr/bin/env python3
"""Fixture tests for deploy-phone-app-site.py's pure insertion logic.

Run: python3 scripts/gcp/test-deploy-phone-app-site.py
"""
import hashlib
from unittest.mock import Mock, patch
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
        # A refusal may carry a bounded '[diag ...]' structural fingerprint
        # after the machine-readable code; the code stays the exact prefix.
        assert str(error) == code or str(error).startswith(code + ' [diag '), \
            f'expected {code}, got {error}'
        return
    raise AssertionError(f'expected refusal {code}')



def expect_failure(action, code):
    try:
        action()
    except ValueError as error:
        assert str(error) == code, f'expected {code}, got {error}'
        return
    raise AssertionError(f'expected refusal {code}')


def expect_post_check_refusal(action, code):
    try:
        action()
    except ValueError as error:
        # A post-check refusal carries the bounded '[diag status=...]'
        # response fingerprint after the machine-readable code; the code
        # stays the exact prefix (the expect_refusal pattern).
        message = str(error)
        assert message.startswith(code + ' [diag status='), \
            f'expected {code} with diag fingerprint, got {error}'
        assert ' body_bytes=' in message and ' body_sha256=' in message, \
            f'expected a bounded response fingerprint, got {error}'
        return message
    raise AssertionError(f'expected refusal {code}')


def verify_upstream_host_pin(updated):
    # Regression (2026-12-13; every deploy-phone-app run since Dec 4
    # failed here): the v2 block proxied the app surface to the Admin app
    # without pinning the upstream Host. Caddy passes the client's Host
    # through to HTTPS upstreams, and admin.elevateforhumanity.org is a
    # CNAME to the shared Google HTTPS load balancer, which routes by
    # Host. The phone origin's Host has no host rule, so the request fell
    # to the load balancer's default backend — a sibling app. That app
    # serves the shared static manifest from the repository-root public/
    # directory, so the manifest post-check passed and masked the
    # misroute, but it has no /phone/install route, so the installer
    # post-check received its 404 page (status=404, body_bytes=93333 in
    # runs 49044393625 and 49109583239) and every deploy rolled back.
    # The generated block must pin the upstream Host so the load balancer
    # routes to the Admin app regardless of the gateway's Caddy version.
    handle = deploy.BLOCK.split('handle @phoneApp {', 1)[1]
    assert 'reverse_proxy https://admin.elevateforhumanity.org {' in handle
    assert 'header_up Host admin.elevateforhumanity.org' in handle
    # v5 also marks proxied requests with the public origin, so the Admin
    # app serves the installable Elevate Phone identity only to the
    # standalone origin (one phone app, not one per origin).
    assert 'header_up X-Elevate-Public-Host phone.elevateforhumanity.org' in handle
    assert 'X-Elevate-Public-Host' not in deploy.V4_BLOCK
    upgraded_v4, changed_v4 = deploy.apply_block(
        FIXTURE.replace(deploy.ANCHOR, deploy.V4_BLOCK + deploy.ANCHOR))
    assert changed_v4 is True and upgraded_v4 == updated
    # The defective generations carry no Host pin; they are recognized as
    # legacy and upgraded to the pinned block, never left in place.
    assert 'header_up Host' not in deploy.LEGACY_BLOCK
    assert 'header_up Host' not in deploy.LEGACY_V1_BLOCK
    for legacy_block in (deploy.LEGACY_BLOCK, deploy.LEGACY_V1_BLOCK):
        upgraded, changed = deploy.apply_block(
            FIXTURE.replace(deploy.ANCHOR, legacy_block + deploy.ANCHOR))
        assert changed is True and upgraded == updated
    # A current block whose Host pin was removed is drift, not a deployable
    # variant: it must refuse, not silently restore the misroute.
    drifted = updated.replace(
        '      header_up Host admin.elevateforhumanity.org\n', '')
    assert 'header_up Host' not in drifted
    expect_refusal(drifted, 'phone_app_block_requires_review')


def verify_gateway_fixtures():
    expected = [
        {'Type': 'bind', 'Source': str(deploy.FILE), 'Destination': deploy.CONTAINER_FILE},
        {'Type': 'bind', 'Source': str(deploy.CONFIG_MOUNT), 'Destination': '/config'},
        {'Type': 'bind', 'Source': '/var/lib/elevate-pbx-tls/data', 'Destination': '/data'},
    ]
    deploy.verify_mount_mapping(expected)
    expect_failure(lambda: deploy.verify_mount_mapping(expected[:1]),
                   'tls_gateway_mount_mapping_unverified')
    expect_failure(lambda: deploy.verify_mount_mapping(
        [expected[0], {**expected[1], 'Source': '/unexpected/config'}]),
        'tls_gateway_mount_mapping_unverified')
    expect_failure(lambda: deploy.verify_mount_mapping(
        [{**expected[0], 'Type': 'volume'}, *expected[1:]]),
        'tls_gateway_mount_mapping_unverified')
    expect_failure(lambda: deploy.verify_mount_mapping(
        [*expected, {'Type': 'bind', 'Source': '/tmp/x',
                     'Destination': deploy.CONTAINER_LANDING_FILE}]),
        'phone_app_landing_mount_shadowed')

    gateway_id = 'a' * 64
    inspection = {'id': gateway_id, 'running': True, 'mounts': expected}
    with patch.object(deploy, 'trusted_path'), patch.object(deploy, 'run', return_value=deploy.json.dumps(inspection)):
        assert deploy.require_gateway_mounts() == gateway_id
        expect_failure(lambda: deploy.require_gateway_mounts('b' * 64),
                       'tls_gateway_container_identity_changed')
    with patch.object(deploy, 'run', return_value=(
            deploy.LANDING_SHA256 + '  ' + deploy.CONTAINER_LANDING_FILE + '\n')) as run:
        deploy.require_landing_in_container(gateway_id)
        run.assert_called_once_with(
            ['docker', 'exec', gateway_id, 'sha256sum', deploy.CONTAINER_LANDING_FILE])
    with patch.object(deploy, 'run', return_value='wrong content'):
        expect_failure(lambda: deploy.require_landing_in_container(gateway_id),
                       'phone_app_landing_mount_checksum_mismatch')


def verify_roll_back_and_positive_receipts(page_bytes):
    assetlinks_bytes = (HERE.parent.parent / 'infra' / 'pbx' / 'phone-app'
                        / 'assetlinks.json').read_bytes()
    assert hashlib.sha256(assetlinks_bytes).hexdigest() == deploy.ASSETLINKS_SHA256
    # A similarly named page or captive response cannot stand in for the exact asset.
    responses = [
        (200, page_bytes), (200, b'Elevate Phone'),
        (200, b'<h1>Install Elevate Phone</h1>'),
        (200, b'// Elevate Phone (dedicated communications PWA)\nself.addEventListener'),
        (200, assetlinks_bytes),
        (200, b'ok'), (401, b''),
    ]
    with patch.object(deploy, 'https', side_effect=responses) as probes:
        deploy.post_checks()
        assert [call.args[:2] for call in probes.call_args_list] == [
            ('GET', '/'), ('GET', '/manifest-phone.json'),
            ('GET', '/phone/install'), ('GET', '/sw-phone.js'),
            ('GET', '/.well-known/assetlinks.json'), ('GET', '/healthz'),
            ('POST', '/internal/pbx/devices'),
        ]
    good_by_path = {
        '/': responses[0],
        '/manifest-phone.json': responses[1],
        '/phone/install': responses[2],
        '/sw-phone.js': responses[3],
        '/.well-known/assetlinks.json': responses[4],
        '/healthz': responses[5],
        '/internal/pbx/devices': responses[6],
    }

    def routed(table):
        def _https(method, path, body=None):
            return table[path]
        return _https

    with patch.object(deploy, 'POST_CHECK_RETRY_DELAY_SECONDS', 0):
        # A similarly named page never satisfies the landing check, on any
        # attempt; the refusal names the last response's shape.
        with patch.object(deploy, 'https', return_value=(
                200, b'<title>Install Elevate Phone</title>')) as probes:
            message = expect_post_check_refusal(
                deploy.post_checks, 'phone_app_landing_not_verified')
            assert probes.call_count == deploy.POST_CHECK_ATTEMPTS
            assert 'status=200' in message

        # Transient-then-good passes: the first hit on a proxied route in
        # the instant after the reload can be a bad response; the identical
        # acceptance criterion accepts the recovered response on a later
        # sample, and only that route is re-sampled.
        for flaky_path in ('/phone/install', '/healthz'):
            seen = []

            def flaky(method, path, body=None, _path=flaky_path):
                if path == _path and not seen:
                    seen.append(path)
                    return 503, b'Bad Gateway'
                return good_by_path[path]

            with patch.object(deploy, 'https', side_effect=flaky) as probes:
                deploy.post_checks()
                hits = [call for call in probes.call_args_list
                        if call.args[:2] == ('GET', flaky_path)]
                assert len(hits) == 2

        # Persistent failure refuses after the bounded attempts, with the
        # refused response's fingerprint on the error.
        for path, code in (
            ('/phone/install', 'phone_app_installer_not_verified'),
            ('/sw-phone.js', 'phone_app_service_worker_not_verified'),
            ('/.well-known/assetlinks.json', 'phone_app_assetlinks_not_verified'),
        ):
            for bad_response in ((404, b'Not Found'), (200, b'<h1>Sign in</h1>')):
                table = dict(good_by_path)
                table[path] = bad_response
                with patch.object(deploy, 'https', side_effect=routed(table)) as probes:
                    message = expect_post_check_refusal(deploy.post_checks, code)
                    hits = [call for call in probes.call_args_list
                            if call.args[1] == path]
                    assert len(hits) == deploy.POST_CHECK_ATTEMPTS
                    assert message == code + deploy._response_diagnostic(*bad_response)

    for failure_phase in ('mount', 'https', None):
        candidate, original = Mock(), FIXTURE.encode()
        candidate.read_bytes.return_value = page_bytes
        assetlinks_candidate = Mock()
        assetlinks_candidate.read_bytes.return_value = assetlinks_bytes
        config = Mock()
        config.read_bytes.return_value = original
        asset = Mock()
        assetlinks_asset = Mock()
        with patch.multiple(
            deploy,
            Path=Mock(side_effect=[candidate, assetlinks_candidate]),
            FILE=config, LANDING_FILE=asset, ASSETLINKS_FILE=assetlinks_asset,
            trusted_path=Mock(), require_gateway_mounts=Mock(return_value='a' * 64),
            check_no_active_calls=Mock(),
            prepare_backup=Mock(), install_landing=Mock(return_value=True),
            install_assetlinks=Mock(return_value=True), run=Mock(),
            require_landing_in_container=Mock(
                side_effect=ValueError('mount') if failure_phase == 'mount' else None),
            require_assetlinks_in_container=Mock(),
            post_checks=Mock(
                side_effect=ValueError('https') if failure_phase == 'https' else None),
        ):
            if failure_phase:
                expect_failure(lambda: deploy.deploy('staged fixture', 'staged assetlinks'),
                               failure_phase)
            else:
                assert deploy.deploy('staged fixture', 'staged assetlinks')['changed'] is True
            deploy.require_landing_in_container.assert_called_once_with('a' * 64)
            assert [c.args for c in deploy.require_gateway_mounts.call_args_list] == [(), ('a' * 64,)]
            assert all(c.args[0][2] == 'a' * 64 for c in deploy.run.call_args_list)
            if failure_phase == 'mount':
                config.write_bytes.assert_not_called()
                deploy.run.assert_not_called()
            elif failure_phase == 'https':
                assert config.write_bytes.call_count == 2
                assert config.write_bytes.call_args_list[-1].args == (original,)
                caddy = [call.args[0][3:5] for call in deploy.run.call_args_list]
                assert caddy == [['caddy', 'validate'], ['caddy', 'reload'], ['caddy', 'reload']]
            else:
                config.write_bytes.assert_called_once_with(deploy.apply_block(FIXTURE)[0].encode())
                assert [c.args[0][4] for c in deploy.run.call_args_list] == ['validate', 'reload']
            if failure_phase:
                asset.unlink.assert_called_once_with()
                assetlinks_asset.unlink.assert_called_once_with()
            else:
                asset.unlink.assert_not_called()
                assetlinks_asset.unlink.assert_not_called()


def verify_install_landing_supersede():
    """The on-gateway landing is this repository's own page: an older
    generation of it is superseded in place (same inode), never refused;
    the current page is left untouched."""
    import io
    import contextlib
    import tempfile
    old_bytes = b'<html>previous generation of the phone landing</html>'
    new_bytes = b'<html>current phone landing</html>'
    with tempfile.TemporaryDirectory() as tmp:
        root = Path(tmp)
        mount = root / 'config'
        landing_dir = mount / deploy.LANDING_NAME
        landing_dir.mkdir(parents=True)
        landing = landing_dir / 'index.html'
        landing.write_bytes(old_bytes)
        inode_before = landing.stat().st_ino
        with patch.multiple(
            deploy,
            CONFIG_MOUNT=mount, LANDING_DIR=landing_dir, LANDING_FILE=landing,
            LANDING_SHA256=hashlib.sha256(new_bytes).hexdigest(),
            trusted_path=Mock(),
        ):
            receipt = io.StringIO()
            with contextlib.redirect_stdout(receipt):
                assert deploy.install_landing(new_bytes) is True
            assert landing.read_bytes() == new_bytes
            assert landing.stat().st_ino == inode_before
            assert hashlib.sha256(old_bytes).hexdigest() in receipt.getvalue()
            # Already current: no rewrite, no receipt, not a change.
            receipt = io.StringIO()
            with contextlib.redirect_stdout(receipt):
                assert deploy.install_landing(new_bytes) is False
            assert receipt.getvalue() == ''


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

    # Another virtual host's matching health anchor is unchanged.
    sibling = FIXTURE.replace('phone.elevateforhumanity.org', 'sibling.example')
    both, _ = deploy.apply_block(sibling + FIXTURE)
    assert both.startswith(sibling) and both[len(sibling):] == updated
    legacy = FIXTURE.replace(deploy.ANCHOR, deploy.LEGACY_BLOCK + deploy.ANCHOR)
    assert deploy.apply_block(legacy) == (updated, True)
    expect_refusal(legacy.replace('/config/elevate-phone-app', '/unexpected/path'),
                   'phone_app_block_requires_review')
    legacy_v1 = FIXTURE.replace(deploy.ANCHOR, deploy.LEGACY_V1_BLOCK + deploy.ANCHOR)
    assert deploy.apply_block(legacy_v1) == (updated, True)
    expect_refusal(legacy_v1.replace('/opt/elevate-pbx/phone-app', '/unexpected/path'),
                   'phone_app_block_requires_review')
    expect_refusal(FIXTURE + FIXTURE, 'phone_app_site_block_not_found')

    # Idempotent: a second application changes nothing.
    again, changed_again = deploy.apply_block(updated)
    assert changed_again is False and again == updated

    # Refusals: drifted block, missing anchor, missing site block, and a
    # pre-existing root route all fail closed.
    drifted = updated.replace(deploy.CONTAINER_LANDING_DIR, '/tmp/elsewhere')
    expect_refusal(drifted, 'phone_app_block_requires_review')
    expect_refusal(FIXTURE.replace(deploy.ANCHOR, '  respond /healthz "ok" 201'),
                   'existing_tls_routes_require_review')
    expect_refusal('example.com {\n  respond /healthz "ok" 200\n}\n',
                   'phone_app_site_block_not_found')
    expect_refusal(FIXTURE.replace('  respond /healthz',
                                   '  handle / {\n    respond "hi" 200\n  }\n  respond /healthz'),
                   'existing_root_route_requires_review')

    # Regression (2026-12-09 live refusal): the gateway file's shape may
    # drift from the fixture in line endings or brace placement. CRLF files
    # deploy with their endings preserved, and a nested block whose closing
    # brace sits at column 0 no longer truncates the site block.
    crlf = FIXTURE.replace('\n', '\r\n')
    crlf_updated, crlf_changed = deploy.apply_block(crlf)
    assert crlf_changed is True
    assert crlf_updated == updated.replace('\n', '\r\n')
    flat_inner = ('phone.elevateforhumanity.org {\n'
                  '  handle /ws {\n'
                  '    reverse_proxy 127.0.0.1:8088\n'
                  '}\n'
                  '  respond /healthz \"ok\" 200\n'
                  '  respond \"Not Found\" 404\n'
                  '}\n')
    flat_updated, flat_changed = deploy.apply_block(flat_inner)
    assert flat_changed is True and deploy.BLOCK in flat_updated
    assert flat_updated.index(deploy.BLOCK) < flat_updated.index(deploy.ANCHOR)

    assert deploy.apply_block(crlf_updated) == (crlf_updated, False)
    assert deploy.apply_block(legacy.replace('\n', '\r\n')) == (crlf_updated, True)
    nested = FIXTURE.replace(deploy.ANCHOR, '  handle /healthz {\n'
                             + deploy.ANCHOR + '\n  }')
    expect_refusal(nested, 'existing_tls_routes_require_review')
    tick = chr(96)
    for literal in (f'  respond {tick}line\n{{\nphone.elevateforhumanity.org {{\ntext{tick} 200',
                    '  respond <<BODY\n{\nphone.elevateforhumanity.org {\nBODY'):
        sample = FIXTURE.replace(deploy.ANCHOR, literal + '\n' + deploy.ANCHOR)
        assert deploy.apply_block(sample)[0] == updated.replace(
            deploy.BLOCK, literal + '\n' + deploy.BLOCK)
    try:
        deploy.apply_block(FIXTURE.replace(deploy.ANCHOR, '  # healthz\n' * 100))
    except ValueError as error:
        assert 'healthz_matches=100' in str(error) and len(str(error)) < 700
    else:
        raise AssertionError('expected a bounded refusal')

    # The anchor refusal carries the structural fingerprint for the next
    # diagnosis instead of a bare code.
    try:
        deploy.apply_block(FIXTURE.replace(deploy.ANCHOR, '  respond /healthz \"ok\" 201'))
        raise AssertionError('expected the drifted-anchor refusal')
    except ValueError as error:
        assert '[diag ' in str(error) and 'healthz' in str(error)

    # The pinned landing hash matches the repository page byte for byte.
    page = HERE.parent.parent / 'infra' / 'pbx' / 'phone-app' / 'index.html'
    assert hashlib.sha256(page.read_bytes()).hexdigest() == deploy.LANDING_SHA256

    # The documented fragment carries the identical block the script inserts.
    fragment = (HERE.parent.parent / 'infra' / 'pbx' / 'phone-app'
                / 'Caddyfile.fragment').read_text()
    assert deploy.BLOCK in fragment
    verify_upstream_host_pin(updated)
    verify_gateway_fixtures()
    verify_roll_back_and_positive_receipts(page.read_bytes())
    verify_install_landing_supersede()

    print('PASS deploy-phone-app-site scoped insertion, mounts, checksum, and rollback tests')


if __name__ == '__main__':
    main()
