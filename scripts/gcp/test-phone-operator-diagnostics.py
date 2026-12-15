"""Behavioral regression coverage for the owned operator's live PBX target."""
import contextlib
import importlib.util
import io
import json
from pathlib import Path
from types import SimpleNamespace
import unittest
from unittest.mock import patch


def load_script(name):
    spec = importlib.util.spec_from_file_location(name, Path(__file__).with_name(name + '.py'))
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


preflight = load_script('phone-acceptance-preflight')
diagnostics = load_script('phone-voicemail-diagnostics')
ENDPOINT_A = 'pwa-' + 'a' * 40
ENDPOINT_B = 'pwa-' + 'b' * 40


class PbxFixture:
    def __init__(self, admin='100', *, fallback=None, generated=None, mailboxes=None,
                 missing_prompt=None, failed_cli=None, paris_env=None):
        self.admin = admin
        self.paris_env = paris_env
        self.calls = []
        self.missing_prompt = missing_prompt
        self.failed_cli = failed_cli
        self.fallback = fallback if fallback is not None else (
            "[ Context 'elevate-operator' created by 'pbx_config' ]\n"
            "  's' => 1. Gosub(elevate-pwa-extensions," + admin + ",1) [extensions.conf:10]\n"
            "        2. VoiceMail(" + admin + "@elevate,u) [extensions.conf:11]\n"
        )
        self.generated = generated if generated is not None else (
            "[ Context 'elevate-pwa-extensions' created by 'pbx_config' ]\n"
            "  '" + admin + "' => 1. Set(PWA_CONTACTS=) [generated.conf:1]\n"
            "        2. Set(PWA_CONTACTS=${PJSIP_DIAL_CONTACTS(" + ENDPOINT_A + ")})\n"
            "        3. Set(PWA_CONTACTS=${PJSIP_DIAL_CONTACTS(" + ENDPOINT_A + ")})\n"
            "        4. Set(PWA_CONTACTS=${PJSIP_DIAL_CONTACTS(" + ENDPOINT_B + ")})\n"
            "        5. Return()\n"
        )
        self.mailboxes = mailboxes if mailboxes is not None else [admin]

    def response(self, args, **kwargs):
        self.calls.append(args)
        prefix = ['docker', 'exec', 'pbx_asterisk_1', 'asterisk', '-rx']
        if args[:5] == prefix:
            command = args[5]
            if command == self.failed_cli:
                return 1, 'PRIVATE_COMMAND_ERROR'
            if command == 'core show channels count':
                return 0, '0 active channels\n0 active calls\n'
            if command == 'dialplan show 0@internal':
                return 0, " '0' => 1. Gosub(elevate-operator,s,1)\n"
            if command == 'dialplan show s@elevate-operator':
                return 0, self.fallback
            if command == 'dialplan show ' + self.admin + '@elevate-pwa-extensions':
                return 0, self.generated
            if command == 'dialplan show 0@elevate-pwa-extensions':
                # Zero is merely the public alias, so scanning it misses both devices.
                return 0, " '0' => 1. Gosub(elevate-pwa-extensions," + self.admin + ",1)\n"
            if command.startswith('pjsip show aor '):
                endpoint = command.removeprefix('pjsip show aor ')
                if endpoint not in {ENDPOINT_A, ENDPOINT_B}:
                    raise AssertionError('Unexpected endpoint')
                return 0, ' Contact:  ' + endpoint + '/sip:private-device@example.invalid Avail\n'
            if command == 'voicemail show users':
                return 0, 'Context Mbox User\n' + ''.join('elevate ' + n + ' Operator\n' for n in self.mailboxes)
            if command == 'core show application VoiceMail':
                return 0, "Info about Application 'VoiceMail'"
            if command.startswith('module show like '):
                return 0, command.removeprefix('module show like ') + '  Description  Running\n'
            if command == 'core show settings':
                return 0, 'Root console verbosity: 3\nCurrent console verbosity: 3\n'
            if command == 'logger show channels':
                return 0, 'console Enabled notice,warning,error\n'
            raise AssertionError('Unexpected CLI command: ' + command)
        if args[0] == 'journalctl':
            return 0, ''
        if args == ['systemctl', 'is-active', 'elevate-voicemail-worker.service']:
            return 0, 'active\n'
        if args[:4] == ['docker', 'exec', 'pbx_asterisk_1', 'id']:
            return 0, '1000\n'
        if args[:4] == ['docker', 'exec', 'pbx_asterisk_1', 'stat']:
            return 0, '1000 1000 700\n'
        if 'test' in args:
            if self.missing_prompt and '/sounds/' in args[-1] and args[-1].rsplit('.', 1)[0].endswith('/' + self.missing_prompt):
                return 1, ''
            return 0, ''
        if args[:4] == ['docker', 'exec', 'pbx_asterisk_1', 'cat']:
            return 0, '[general]\nformat=wav\n[elevate]\n' + self.admin + ' => PRIVATE_PIN,PRIVATE_NAME\n'
        if args[:2] == ['docker', 'logs']:
            return 0, '\n'.join([
                'Executing [0@internal:1] Gosub("PRIVATE_CALLER", "PRIVATE_TOKEN")',
                'Executing [s@elevate-operator:1] Gosub("PRIVATE_CALLER", "PRIVATE_TOKEN")',
                'Executing [' + self.admin + '@elevate-pwa-extensions:2] Set("PRIVATE_CALLER", "PRIVATE_TOKEN")',
                'Executing [999@elevate-pwa-extensions:3] Dial("PRIVATE_CALLER", "PRIVATE_TOKEN")',
                'Executing [' + self.admin + '@unrelated-context:2] Dial("PRIVATE_CALLER", "PRIVATE_TOKEN")',
            ])
        if args[:4] == ['docker', 'exec', 'pbx_asterisk_1', 'tail']:
            return 0, ''
        if args[:4] == ['docker', 'exec', 'pbx_asterisk_1', 'find']:
            return 0, ''
        raise AssertionError('Unexpected command: ' + repr(args))

    def preflight_run(self, args):
        code, output = self.response(args)
        if code:
            raise ValueError('PHONE_ACCEPTANCE_COMMAND_FAILED')
        return output

    def prompt_run(self, args, **kwargs):
        code, output = self.response(args, **kwargs)
        return SimpleNamespace(returncode=code, stdout=output)

    def inspect_preflight(self):
        with patch.object(preflight, 'run', self.preflight_run), \
             patch.object(preflight, 'paris_application_registered', return_value=True), \
             patch.object(preflight, 'paris_env_operator_extension', lambda: self.paris_env), \
             patch.object(preflight.Path, 'is_file', return_value=False), \
             patch.object(preflight.subprocess, 'run', self.prompt_run):
            return preflight.preflight()

    def inspect_diagnostics(self):
        output = io.StringIO()
        with patch.object(diagnostics, 'run', self.response), contextlib.redirect_stdout(output):
            diagnostics.main()
        return json.loads(output.getvalue())


class OperatorPreflightTests(unittest.TestCase):
    def test_counts_admin_devices_behind_zero_alias_and_retains_legacy_zero(self):
        for admin in ['100', '0']:
            with self.subTest(admin=admin):
                fixture = PbxFixture(admin)
                result = fixture.inspect_preflight()
                self.assertEqual(result['operatorAdminExtension'], admin)
                self.assertEqual(result['operatorLeasedEndpointCount'], 2)
                self.assertEqual(result['operatorRegisteredContacts'], 2)
                self.assertTrue(result['operatorEntryVerified'])
                self.assertTrue(result['operatorDeviceRouteVerified'])
                self.assertTrue(result['operatorMailboxConfigured'])
                self.assertTrue(result['operatorVoicemailFallbackVerified'])
                self.assertEqual(result['callsPlaced'], 0)
                self.assertEqual(result['messagesSent'], 0)
                commands = [args[-1] for args in fixture.calls]
                self.assertIn('dialplan show 0@internal', commands)
                self.assertIn('dialplan show ' + admin + '@elevate-pwa-extensions', commands)
                if admin != '0':
                    self.assertNotIn('dialplan show 0@elevate-pwa-extensions', commands)

    def test_wrong_mailbox_does_not_satisfy_admin_mailbox_check(self):
        for mailboxes in [['0'], ['1000'], ['0100'], []]:
            with self.subTest(mailboxes=mailboxes):
                self.assertFalse(PbxFixture(mailboxes=mailboxes).inspect_preflight()['operatorMailboxConfigured'])

    def test_missing_or_wrong_generated_route_cannot_pass(self):
        for generated in ["There is no existence of '100@elevate-pwa-extensions' extension", " '0' => 1. Return()", " '1000' => 1. Return()", '']:
            with self.subTest(generated=generated):
                self.assertFalse(PbxFixture(generated=generated).inspect_preflight()['operatorDeviceRouteVerified'])

    def test_wrong_voicemail_fallback_does_not_satisfy_admin_check(self):
        fixture = PbxFixture()
        fixture.fallback = fixture.fallback.replace('VoiceMail(100@', 'VoiceMail(0@')
        self.assertFalse(fixture.inspect_preflight()['operatorVoicemailFallbackVerified'])

    def test_cellular_fallback_requires_direct_25_second_bridge(self):
        direct = (
            "[ Context 'elevate-operator' created by 'pbx_config' ]\n"
            "  's' => 1. Gosub(elevate-pwa-extensions,100,1) [extensions.conf:10]\n"
            "        2. Dial(PJSIP/+13179562748@twilio,25) [extensions.conf:11]\n"
            "        3. VoiceMail(100@elevate,u) [extensions.conf:12]\n"
        )
        self.assertTrue(PbxFixture(fallback=direct).inspect_preflight()['adminCellularFallbackConfigured'])
        self.assertFalse(PbxFixture(fallback=direct).inspect_preflight()['adminCallerAnnouncementConfigured'])
        announced = direct.replace(
            'Dial(PJSIP/+13179562748@twilio,25)',
            'Dial(PJSIP/+13179562748@twilio,25,U(elevate-owner-announce))')
        self.assertTrue(PbxFixture(fallback=announced).inspect_preflight()['adminCellularFallbackConfigured'])
        self.assertTrue(PbxFixture(fallback=announced).inspect_preflight()['adminCallerAnnouncementConfigured'])
        legacy = direct.replace(
            'Dial(PJSIP/+13179562748@twilio,25)',
            'Dial(PJSIP/+13179562748@twilio,20,U(elevate-owner-accept))')
        self.assertFalse(PbxFixture(fallback=legacy).inspect_preflight()['adminCellularFallbackConfigured'])

    def test_admin_digit_prompt_is_required_but_legacy_zero_does_not_need_it(self):
        self.assertFalse(PbxFixture('100', missing_prompt='digits/1').inspect_preflight()['operatorVoicemailPromptsReady'])
        self.assertTrue(PbxFixture('0', missing_prompt='digits/1').inspect_preflight()['operatorVoicemailPromptsReady'])

    def test_paris_env_operator_target_must_agree_with_live_dialplan(self):
        # All three operator-target sources agree: the live route rings 100
        # and the PARIS service env names 100.
        result = PbxFixture(paris_env='100').inspect_preflight()
        self.assertEqual(result['operatorParisEnvExtension'], '100')
        self.assertTrue(result['operatorTargetMatchesParisEnv'])
        # The admin extension moved but only some flows re-ran: the live
        # route still rings 100 while PARIS was written 101, so the probe
        # fails loudly instead of reporting a healthy operator route.
        with self.assertRaisesRegex(ValueError, '^PHONE_OPERATOR_TARGET_MISMATCH$'):
            PbxFixture(paris_env='101').inspect_preflight()
        with self.assertRaisesRegex(ValueError, '^PHONE_OPERATOR_TARGET_MISMATCH$'):
            PbxFixture(admin='0', paris_env='100').inspect_preflight()
        # A missing env value is unknown, not agreement: reported, not fatal.
        result = PbxFixture().inspect_preflight()
        self.assertIsNone(result['operatorParisEnvExtension'])
        self.assertIsNone(result['operatorTargetMatchesParisEnv'])


class VoicemailDiagnosticsTests(unittest.TestCase):
    def test_inbound_rows_are_counted_by_destination_without_exposing_callers(self):
        def row(caller, target='4632401404', context='elevate-paris-inbound', status='ANSWERED'):
            return ','.join(['', caller, target, context, '"PRIVATE_CALLER,NAME"', 'channel',
                             '', 'Stasis', 'PRIVATE_ARGS', '', '', '', '', '', status])
        history = '\n'.join([row('+12025550123'), row('anonymous', 's', status='NO ANSWER'),
                            row('4632401404', '+14632401404'), row('14632401404', '14632401404'),
                            row('4632401404', '0', 'internal'), row('+12025550123', '999'),
                            row('+12025550123', context='internal'), 'truncated,row'])
        result = diagnostics.inbound_counts(history)
        self.assertEqual(result['cdrRowsExamined'], 8)
        groups = result['ingress']
        self.assertEqual(groups['otherCallerId'], {'rows': 1, 'answered': 1, 'lastApplicationStasis': 1})
        self.assertEqual(groups['unknownCallerId']['rows'], 1)
        self.assertEqual(groups['unknownCallerId']['answered'], 0)
        self.assertEqual(groups['businessCallerId']['rows'], 2)
        self.assertNotRegex(json.dumps(result), r'PRIVATE|[0-9]{7}|anonymous')

    def test_unavailable_cdr_does_not_claim_zero_outside_calls(self):
        fixture = PbxFixture()
        original = fixture.response
        fixture.response = lambda args, **kw: ((1, 'PRIVATE_ERROR') if args[-1].endswith('Master.csv')
                                                 else original(args, **kw))
        result = fixture.inspect_diagnostics()
        self.assertIsNone(result['carrierCdrTail'])
        self.assertNotIn('PRIVATE_ERROR', json.dumps(result))
        self.assertEqual(result['callsPlaced'], 0)

    def test_mailbox_permissions_and_execution_follow_live_admin(self):
        for admin in ['100', '0']:
            with self.subTest(admin=admin):
                fixture = PbxFixture(admin)
                result = fixture.inspect_diagnostics()
                self.assertEqual(result['operatorAdminExtension'], admin)
                paths = [args[-1] for args in fixture.calls if 'stat' in args or '-w' in args]
                mailbox = '/var/spool/asterisk/voicemail/elevate/' + admin
                self.assertIn(mailbox, paths)
                self.assertIn(mailbox + '/INBOX', paths)
                if admin != '0':
                    self.assertNotIn('/var/spool/asterisk/voicemail/elevate/0', paths)
                self.assertEqual(result['recentOperatorExecution'], [
                    {'extension': '0', 'context': 'internal', 'priority': 1, 'application': 'Gosub'},
                    {'extension': 's', 'context': 'elevate-operator', 'priority': 1, 'application': 'Gosub'},
                    {'extension': admin, 'context': 'elevate-pwa-extensions', 'priority': 2, 'application': 'Set'},
                ])
                self.assertIn("'" + admin + "' =>", result['ownedOperatorDialplans']['operatorDeviceReturn'])
                self.assertNotIn('PRIVATE_', json.dumps(result))
                self.assertEqual(result['callsPlaced'], 0)
                self.assertFalse(result['configurationChanged'])

    def test_reports_missing_admin_digit_sound(self):
        result = PbxFixture('100', missing_prompt='digits/1').inspect_diagnostics()
        self.assertFalse(result['promptAvailability']['digits/1'])
        self.assertTrue(result['promptAvailability']['digits/0'])

    def test_failed_route_readback_stops_without_exposing_command_output(self):
        fixture = PbxFixture(failed_cli='dialplan show s@elevate-operator')
        with self.assertRaisesRegex(ValueError, '^PHONE_VOICEMAIL_COMMAND_FAILED$'):
            fixture.inspect_diagnostics()
        self.assertEqual(len(fixture.calls), 2)


class OperatorTargetValidationTests(unittest.TestCase):
    def test_invalid_missing_or_ambiguous_targets_stop_before_target_probes(self):
        invalid = ['', 'There is no existence of the operator context']
        invalid += ['Gosub(elevate-pwa-extensions,' + target + ')' for target in [
            '00,1', '010,1', '1234,1', '../100,1', '100;reload,1', '１００,1',
            '100,2', '100,1,extra', '100,1\n', '${ADMIN},1', ',1',
        ]]
        invalid += [
            'Gosub(elevate-pwa-extensions,100,1)\nGosub(elevate-pwa-extensions,101,1)',
            'Gosub(elevate-pwa-extensions,100,1)\nGosub(elevate-pwa-extensions,100,1)',
            'Gosub(elevate-pwa-extensions,100,1)\nGosub(elevate-pwa-extensions,PRIVATE_VALUE',
        ]
        for fallback in invalid:
            for method in ['inspect_preflight', 'inspect_diagnostics']:
                with self.subTest(fallback=fallback, method=method):
                    fixture = PbxFixture(fallback=fallback)
                    with self.assertRaisesRegex(ValueError, '^PHONE_OPERATOR_TARGET_UNVERIFIED$'):
                        getattr(fixture, method)()
                    self.assertFalse(any('@elevate-pwa-extensions' in arg for args in fixture.calls for arg in args))
                    self.assertFalse(any('stat' in args for args in fixture.calls))


if __name__ == '__main__':
    unittest.main()
