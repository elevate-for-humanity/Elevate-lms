import importlib.util
from pathlib import Path
import unittest
import tempfile
import json
from unittest.mock import patch
spec = importlib.util.spec_from_file_location('repair', Path(__file__).with_name('repair-paris-settings.py'))
m = importlib.util.module_from_spec(spec); spec.loader.exec_module(m)
class SettingsTests(unittest.TestCase):
    def system(self):
        return dict(status='active', ai_enabled=True, greeting='Welcome to Elevate.', ai_instructions='Ask one question at a time.', admin_extension='0')
    def test_authoritative_settings_and_extensions(self):
        result=m.settings(self.system(), [{'extension':'105'},{'extension':'0'},{'extension':'102'}])
        self.assertEqual(result['PARIS_GREETING'],'Welcome to Elevate.')
        self.assertEqual(result['PARIS_ALLOWED_EXTENSIONS'],'102,105')
    def test_rejects_disabled_missing_injected_or_duplicate_settings(self):
        for override in [dict(status='inactive'),dict(ai_enabled=False),dict(greeting=''),dict(ai_instructions='\0')]:
            with self.assertRaises(ValueError): m.settings({**self.system(),**override},[{'extension':'0'}])
        for extensions in [[{'extension':'102'},{'extension':'102'}],[{'extension':'SIP/attacker'}],[]]:
            with self.assertRaises(ValueError):m.settings(self.system(),extensions)
    def test_systemd_quoting_preserves_text_without_shell_evaluation(self):
        self.assertEqual(m.environment_text({'PARIS_GREETING':'Hi "there"\\next\nnew line $HOME `date`'}),'PARIS_GREETING="Hi \\"there\\"\\\\next\nnew line $HOME `date`"\n')
    def test_saved_menu_resolves_only_enabled_owned_extension_destinations(self):
        extensions=[{'extension':'0','destination_id':'admin'},{'extension':'105','destination_id':'beauty'}]
        menu=[{'digit':0,'label':'Administration','destination_id':'admin'},{'digit':5,'label':'Beauty Programs','destination_id':'beauty'}]
        result=m.settings(self.system(),extensions,menu)
        self.assertEqual(json.loads(result['PARIS_MENU_OPTIONS']),[
            {'digit':'0','label':'Administration','extension':'0'}, {'digit':'5','label':'Beauty Programs','extension':'105'}])
        for invalid in [[{**menu[1],'destination_id':'outside-workspace'}],[menu[1],menu[1]],[{**menu[1],'digit':0}],[{**menu[1],'label':'bad\nlabel'}]]:
            with self.assertRaises(ValueError):m.settings(self.system(),extensions,invalid)
        with self.assertRaises(ValueError):m.settings({**self.system(),'greeting':'x'*1200},extensions,menu)
    def test_operator_extension_comes_from_admin_extension(self):
        result=m.settings(self.system(), [{'extension':'105'},{'extension':'102'}])
        self.assertEqual(result['PARIS_OPERATOR_EXTENSION'],'0')
        system={**self.system(),'admin_extension':'100'}
        extensions=[{'extension':'100','destination_id':'admin'},{'extension':'105','destination_id':'beauty'}]
        menu=[{'digit':0,'label':'Administration','destination_id':'admin'},{'digit':5,'label':'Beauty Programs','destination_id':'beauty'}]
        result=m.settings(system,extensions,menu)
        self.assertEqual(result['PARIS_OPERATOR_EXTENSION'],'100')
        self.assertEqual(result['PARIS_ALLOWED_EXTENSIONS'],'105')
        self.assertEqual(json.loads(result['PARIS_MENU_OPTIONS']),[
            {'digit':'0','label':'Administration','extension':'100'}, {'digit':'5','label':'Beauty Programs','extension':'105'}])
        stale=[{'extension':'0','destination_id':'admin'},{'extension':'105','destination_id':'beauty'}]
        with self.assertRaises(ValueError):m.settings(system,stale,menu)
        for bad in ['00','1000','',None]:
            with self.assertRaises(ValueError):m.settings({**self.system(),'admin_extension':bad},[{'extension':'105'}])
    def test_operator_target_parses_ring_and_voicemail_from_file_and_readback(self):
        file_text = ('; Managed Elevate operator fallback\n[elevate-operator]\n'
            'exten => s,1,GotoIf($[${DIALPLAN_EXISTS(elevate-pwa-extensions,100,1)}=0]?voicemail)\n'
            ' same => n,Gosub(elevate-pwa-extensions,100,1)\n'
            ' same => n(voicemail),VoiceMail(100@elevate,u)\n')
        self.assertEqual(m.operator_target(file_text), '100')
        readback = ("[ Context 'elevate-operator' created by 'pbx_config' ]\n"
            "  's' => 1. Gosub(elevate-pwa-extensions,100,1) [extensions.conf:10]\n"
            "        2. VoiceMail(100@elevate,u) [extensions.conf:11]\n")
        self.assertEqual(m.operator_target(readback), '100')
        for bad in ['', 'Gosub(elevate-pwa-extensions,100,1)', 'VoiceMail(100@elevate,u)',
                    'Gosub(elevate-pwa-extensions,100,1)\nVoiceMail(101@elevate,u)',
                    'Gosub(elevate-pwa-extensions,100,1)\nGosub(elevate-pwa-extensions,101,1)\nVoiceMail(100@elevate,u)',
                    'Gosub(elevate-pwa-extensions,100,1)\nVoiceMail(100@elevate,u)\nVoiceMail(100@elevate,u)']:
            with self.assertRaisesRegex(ValueError, 'PARIS_OPERATOR_TARGET_UNVERIFIED'):
                m.operator_target(bad)
    def test_operator_cross_check_fails_when_any_source_disagrees(self):
        live = 'Gosub(elevate-pwa-extensions,100,1)\nVoiceMail(100@elevate,u)'
        self.assertEqual(m.check_operator_target('100', live, '100'), '100')
        cases = [
            ('100', live.replace('100', '0'), '100', 'live_operator_target=0'),
            ('100', live, '101', 'PARIS_OPERATOR_EXTENSION=101'),
            ('0', live, '0', 'admin_extension=0 live_operator_target=100'),
        ]
        for admin, text, env, fragment in cases:
            with self.assertRaisesRegex(ValueError, 'PARIS_OPERATOR_TARGET_MISMATCH admin_extension=' + admin + r' live_operator_target=\S+ PARIS_OPERATOR_EXTENSION=' + env):
                m.check_operator_target(admin, text, env)
            try:
                m.check_operator_target(admin, text, env)
            except ValueError as error:
                self.assertIn(fragment, str(error))
    def test_refuses_active_or_unknown_calls(self):
        for output in ['1 active call','unknown','']:
            with patch.object(m,'run',return_value=output),self.assertRaises(ValueError):m.require_idle()
        with patch.object(m,'run',return_value='0 active calls\n'):m.require_idle()
    def test_directory_falls_back_to_assigned_mailbox_without_device_registration(self):
        text=m.directory_text({'PARIS_ALLOWED_EXTENSIONS':'102,105'})
        self.assertIn('DIALPLAN_EXISTS(elevate-pwa-extensions,102,1)',text)
        self.assertIn('Gosub(elevate-pwa-extensions,102,1)',text)
        self.assertIn('VoiceMail(102@elevate,u)',text)
        self.assertIn('VoiceMail(105@elevate,u)',text)
        self.assertNotIn('Return()',text)
        with self.assertRaises(ValueError):m.directory_text({'PARIS_ALLOWED_EXTENSIONS':'SIP/attacker'})
    def test_rolls_back_source_and_settings_after_failed_restart(self):
        with tempfile.TemporaryDirectory() as temporary:
            real_path=Path
            root=Path(temporary)
            live=root/'live';live.mkdir()
            source=root/'source';source.mkdir()
            for name in ['launch.mjs','turn-adapter.mjs','ari-media.mjs','menu.mjs']:
                (live/name).write_text('old-'+name);(source/name).write_text('new-'+name)
            config=root/'etc/elevate-pbx/paris-dashboard-settings.conf'
            config.parent.mkdir(parents=True);config.write_text('old-settings')
            main=root/'opt/elevate-pbx/repo/infra/pbx/asterisk/extensions.conf'
            main.parent.mkdir(parents=True);main.write_text('old-dialplan')
            operator=main.parent/'elevate-operator.conf'
            operator.write_text('[elevate-operator]\nexten => s,1,Gosub(elevate-pwa-extensions,0,1)\n same => n(voicemail),VoiceMail(0@elevate,u)\n')
            def mapped(value):
                text=str(value)
                return root/text.lstrip('/') if text.startswith(('/etc/','/var/lib/','/opt/elevate-pbx/')) else real_path(value)
            failed=False
            def command(args):
                nonlocal failed
                if args[:2]==['systemctl','is-active']:return 'active'
                if args[-3:]==['id','-g','asterisk']:return '0'
                if args[-1]=='dialplan show s@elevate-operator':
                    return " 's' => 1. Gosub(elevate-pwa-extensions,0,1)\n        2. VoiceMail(0@elevate,u)\n"
                if args==['systemctl','restart','elevate-paris-gateway.service'] and not failed:
                    failed=True;raise ValueError('restart failed')
                return ''
            with patch.object(m,'Path',side_effect=mapped),patch.object(m,'ROOT',live),patch.object(m,'run',side_effect=command),patch.object(m,'require_idle'),patch.object(m,'read_authority',return_value=m.settings(self.system(),[{'extension':'0'}])):
                with self.assertRaises(ValueError):m.repair(source)
            self.assertTrue(failed)
            self.assertEqual(config.read_text(),'old-settings')
            self.assertEqual(main.read_text(),'old-dialplan')
            for name in ['launch.mjs','turn-adapter.mjs','ari-media.mjs','menu.mjs']:
                self.assertEqual((live/name).read_text(),'old-'+name)
            self.assertFalse((root/'etc/systemd/system/elevate-paris-turn.service.d/30-dashboard-settings.conf').exists())
    def test_repair_refuses_operator_target_mismatch_before_writing(self):
        with tempfile.TemporaryDirectory() as temporary:
            real_path=Path
            root=Path(temporary)
            live=root/'live';live.mkdir()
            source=root/'source';source.mkdir()
            for name in ['launch.mjs','turn-adapter.mjs','ari-media.mjs','menu.mjs']:
                (live/name).write_text('old-'+name);(source/name).write_text('new-'+name)
            config=root/'etc/elevate-pbx/paris-dashboard-settings.conf'
            config.parent.mkdir(parents=True);config.write_text('old-settings')
            main=root/'opt/elevate-pbx/repo/infra/pbx/asterisk/extensions.conf'
            main.parent.mkdir(parents=True);main.write_text('old-dialplan')
            operator=main.parent/'elevate-operator.conf'
            operator.write_text('[elevate-operator]\nexten => s,1,Gosub(elevate-pwa-extensions,100,1)\n same => n(voicemail),VoiceMail(100@elevate,u)\n')
            def mapped(value):
                text=str(value)
                return root/text.lstrip('/') if text.startswith(('/etc/','/var/lib/','/opt/elevate-pbx/')) else real_path(value)
            def command(args):
                if args[:2]==['systemctl','is-active']:return 'active'
                if args[-3:]==['id','-g','asterisk']:return '0'
                return ''
            with patch.object(m,'Path',side_effect=mapped),patch.object(m,'ROOT',live),patch.object(m,'run',side_effect=command),patch.object(m,'require_idle'),patch.object(m,'read_authority',return_value=m.settings(self.system(),[{'extension':'0'}])):
                with self.assertRaisesRegex(ValueError,'PARIS_OPERATOR_TARGET_MISMATCH admin_extension=0 live_operator_target=100 PARIS_OPERATOR_EXTENSION=0'):
                    m.repair(source)
            self.assertEqual(config.read_text(),'old-settings')
            self.assertEqual(main.read_text(),'old-dialplan')
            self.assertEqual(operator.read_text(),'[elevate-operator]\nexten => s,1,Gosub(elevate-pwa-extensions,100,1)\n same => n(voicemail),VoiceMail(100@elevate,u)\n')
            for name in ['launch.mjs','turn-adapter.mjs','ari-media.mjs','menu.mjs']:
                self.assertEqual((live/name).read_text(),'old-'+name)
if __name__=='__main__': unittest.main()
