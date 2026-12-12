import importlib.util,unittest
from pathlib import Path
spec=importlib.util.spec_from_file_location('v',Path(__file__).with_name('configure-owned-voicemail.py'));v=importlib.util.module_from_spec(spec);spec.loader.exec_module(v)
GOOD="-= Info about Application 'VoiceMail' =-\n[Synopsis]\nLeave a voicemail message"
class Registration(unittest.TestCase):
 def test_cellular_fallback_is_only_for_verified_owner_and_number(self):
  # Production shape: the configured administrator extension is '100'.
  system={'id':'341f59a3-b1d6-4360-8463-0ce0402f86fe','tenant_id':None,'status':'active','admin_extension':'100'}
  owner={'profile_id':v.OWNER,'extension':'100','enabled':True,'admin_external_fallback':True,'external_fallback_number':v.FORWARD_NUMBER,'ring_mode':'ring'}
  plan=v.operator_route(system,owner)
  self.assertLess(plan.index('Gosub(elevate-pwa-extensions,100,1)'),plan.index('Dial(PJSIP/'))
  self.assertIn('Dial(PJSIP/+13179562748@twilio,25,U(elevate-owner-announce))',plan)
  self.assertIn('[elevate-owner-announce]',plan)
  self.assertIn('SayDigits(${ELEVATE_ANNOUNCE_NUMBER})',plan)
  self.assertIn('Set(GOSUB_RESULT=CONTINUE)',plan)
  self.assertIn('${MASTER_CHANNEL(ELEVATE_ORIGINAL_NUMBER)}',plan)
  self.assertNotIn('Read(',plan)
  self.assertIn('CALLERID(name)=Elevate for Humanity',plan)
  self.assertNotIn('elevate-owner-accept',plan)
  self.assertNotIn('ELEVATE_OWNER_ACCEPTED',plan)
  self.assertNotIn('ELEVATE_ACCEPT',plan)
  self.assertNotIn('custom/elevate-owner-call',plan)
  self.assertEqual(plan.count('GotoIf($["${DIALSTATUS}"="ANSWER"]?done)'),2)
  self.assertIn('VoiceMail(100@elevate,u)',plan)
  self.assertNotIn('3177607908',plan)
  legacy=v.legacy_press_one_operator_route(system,owner)
  self.assertIn('Dial(PJSIP/+13179562748@twilio,20,U(elevate-owner-accept))',legacy)
  self.assertIn('Read(ELEVATE_ACCEPT,custom/elevate-owner-call,1,,1,15)',legacy)
  self.assertIn('GotoIf($["${ELEVATE_OWNER_ACCEPTED}"="1"]?done)',legacy)
  self.assertIn(legacy,v.recognized_prior_operator_routes(system,owner))
  self.assertIn(plan,v.recognized_prior_operator_routes(system,owner))
  prior=v.prior_direct_bridge_operator_route(system,owner)
  self.assertIn('Dial(PJSIP/+13179562748@twilio,25)',prior)
  self.assertNotIn('elevate-owner-announce',prior)
  self.assertIn(prior,v.recognized_prior_operator_routes(system,owner))
  for bad in [{**owner,'profile_id':'other'},{**owner,'extension':'0'},{**owner,'extension':'104'},{**owner,'external_fallback_number':'+13177607908'}]:
   with self.assertRaises(ValueError):v.operator_route(system,bad)
  for bad in [{**system,'tenant_id':'customer'},{**system,'admin_extension':'104'}]:
   with self.assertRaises(ValueError):v.operator_route(bad,owner)
  self.assertEqual(v.operator_route(system,{**owner,'ring_mode':'do_not_disturb'}),v.operator_template('100'))
  offline=v.operator_route(system,{**owner,'ring_mode':'offline'})
  self.assertIn('Dial(PJSIP/+13179562748@twilio,25,U(elevate-owner-announce))',offline)
  self.assertNotIn('elevate-owner-accept',offline)
  self.assertLess(offline.index('Dial(PJSIP/'),offline.index('VoiceMail(100@elevate,u)'))
  self.assertEqual(v.operator_route(system,{**owner,'admin_external_fallback':False}),v.operator_template('100'))
 def test_prior_route_for_previous_admin_extension_is_recognized(self):
  # The live file was rendered when Elizabeth was extension 100; the
  # settings now say extension 0. Recognition must render candidates
  # for the extension the prior file itself references.
  system={'id':'341f59a3-b1d6-4360-8463-0ce0402f86fe','tenant_id':None,'status':'active','admin_extension':'0'}
  owner={'profile_id':v.OWNER,'extension':'0','enabled':True,'admin_external_fallback':True,'external_fallback_number':v.FORWARD_NUMBER,'ring_mode':'ring'}
  prior_system={**system,'admin_extension':'100'}
  prior_owner={**owner,'extension':'100'}
  legacy_prior=v.legacy_press_one_operator_route(prior_system,prior_owner)
  self.assertIn(legacy_prior,v.recognized_prior_operator_routes(system,owner,legacy_prior))
  direct_prior=v.operator_route(prior_system,prior_owner)
  self.assertIn(direct_prior,v.recognized_prior_operator_routes(system,owner,direct_prior))
  base_prior=v.operator_template('100')
  self.assertIn(base_prior,v.recognized_prior_operator_routes(system,owner,base_prior))
  # Without the prior file, candidates for 100 are not rendered.
  self.assertNotIn(legacy_prior,v.recognized_prior_operator_routes(system,owner))
  self.assertEqual(v.prior_operator_route_admin_extension(legacy_prior),'100')
 def test_unreviewed_prior_route_is_still_refused(self):
  system={'id':'341f59a3-b1d6-4360-8463-0ce0402f86fe','tenant_id':None,'status':'active','admin_extension':'0'}
  owner={'profile_id':v.OWNER,'extension':'0','enabled':True,'admin_external_fallback':True,'external_fallback_number':v.FORWARD_NUMBER,'ring_mode':'ring'}
  garbage='[elevate-operator]\nexten => s,1,NoOp(unreviewed)\n same => n,VoiceMail(100@elevate,u)\n'
  self.assertNotIn(garbage,v.recognized_prior_operator_routes(system,owner,garbage))
  prior_system={**system,'admin_extension':'100'}
  prior_owner={**owner,'extension':'100'}
  tampered=v.legacy_press_one_operator_route(prior_system,prior_owner).replace(',20,U(elevate-owner-accept))',',99,U(elevate-owner-accept))')
  self.assertNotIn(tampered,v.recognized_prior_operator_routes(system,owner,tampered))
  disagreeing=v.operator_template('100').replace('elevate-pwa-extensions,100,1','elevate-pwa-extensions,0,1')
  self.assertIsNone(v.prior_operator_route_admin_extension(disagreeing))
  self.assertNotIn(disagreeing,v.recognized_prior_operator_routes(system,owner,disagreeing))
 def test_activation_receipt_records_the_verified_route(self):
  receipt=v.activation_receipt('100',True,'2026-11-29T17:30:00Z','2026-11-29T17:00:00Z')
  self.assertEqual(receipt,{'forwarding_activation_state':'verified','forwarding_activation_admin_extension':'100','forwarding_activation_cellular':True,'forwarding_activation_verified_at':'2026-11-29T17:30:00Z','forwarding_activation_settings_changed_at':'2026-11-29T17:00:00Z'})
  self.assertFalse(v.activation_receipt('100',False,'2026-11-29T17:30:00Z','2026-11-29T17:00:00Z')['forwarding_activation_cellular'])
 def test_record_activation_binds_receipt_and_reverses_number_without_cellular_leg(self):
  calls=[]
  original=v.patch
  v.patch=lambda url,headers,body:calls.append((url,body))
  try:
   result=v.record_activation('https://example.invalid',{},'341f59a3-b1d6-4360-8463-0ce0402f86fe','100',False,'2026-11-29T17:00:00Z')
  finally:
   v.patch=original
  self.assertTrue(result['forwardingActivationReceiptRecorded'])
  self.assertFalse(result['forwardingNumberActivated'])
  self.assertTrue(result['forwardingNumberDeactivated'])
  receipt_call=[body for url,body in calls if 'phone_systems' in url][0]
  self.assertEqual(receipt_call['forwarding_activation_settings_changed_at'],'2026-11-29T17:00:00Z')
  self.assertFalse(receipt_call['forwarding_activation_cellular'])
  number_call=[(url,body) for url,body in calls if 'phone_numbers' in url][0]
  self.assertIn('status=eq.active',number_call[0])
  self.assertEqual(number_call[1],{'status':'pending'})
 def test_record_activation_activates_number_with_cellular_leg(self):
  calls=[]
  original=v.patch
  v.patch=lambda url,headers,body:calls.append((url,body))
  try:
   result=v.record_activation('https://example.invalid',{},'341f59a3-b1d6-4360-8463-0ce0402f86fe','100',True,'2026-11-29T17:00:00Z')
  finally:
   v.patch=original
  self.assertTrue(result['forwardingNumberActivated'])
  self.assertFalse(result['forwardingNumberDeactivated'])
  number_call=[(url,body) for url,body in calls if 'phone_numbers' in url][0]
  self.assertIn('status=eq.pending',number_call[0])
  self.assertEqual(number_call[1],{'status':'active'})
 def test_operator_target_follows_admin_extension(self):
  system={'id':'341f59a3-b1d6-4360-8463-0ce0402f86fe','tenant_id':None,'status':'active','admin_extension':'100'}
  owner={'profile_id':v.OWNER,'extension':'100','enabled':True,'admin_external_fallback':True,'external_fallback_number':v.FORWARD_NUMBER,'ring_mode':'ring'}
  plan=v.operator_route(system,owner)
  self.assertIn('Gosub(elevate-pwa-extensions,100,1)',plan)
  self.assertIn('VoiceMail(100@elevate,u)',plan)
  self.assertNotIn('elevate-pwa-extensions,0,1',plan)
  self.assertNotIn('VoiceMail(0@elevate,u)',plan)
  self.assertIn('exten => 0,1,Gosub(elevate-operator,s,1)',plan)
  self.assertEqual(v.operator_route(system,{**owner,'admin_external_fallback':False}),v.operator_template('100'))
  self.assertEqual(v.operator_template('0'),v.OPERATOR)
  self.assertNotEqual(v.operator_template('100'),v.OPERATOR)
  for bad in [{**owner,'extension':'0'},{**owner,'extension':'104'}]:
   with self.assertRaises(ValueError):v.operator_route(system,bad)
  for bad in [{**system,'admin_extension':'00'},{**system,'admin_extension':'1000'},{**system,'admin_extension':None}]:
   with self.assertRaises(ValueError):v.operator_route(bad,owner)
 def test_module_running_and_mailbox_definitions_do_not_prove_application_registration(self):
  self.assertFalse(v.application_registered('app_voicemail.so Comedian Mail 0 Not Running'))
  self.assertFalse(v.application_registered('Your application(s) is (are) not registered'))
  self.assertTrue(v.application_registered(GOOD))
 def test_missing_application_requires_normal_module_reinitialization_and_readback(self):
  calls=[];loaded=False
  def command(args):
   nonlocal loaded
   text=args[-1];calls.append(text)
   if text=='core show application VoiceMail':return GOOD if loaded else 'Your application(s) is (are) not registered'
   if text=='core show channels count':return '0 active channels\n0 active calls\n'
   if text=='module show like app_voicemail.so':return '0 modules loaded'
   if text=='module load app_voicemail.so':loaded=True
   return ''
  result=v.ensure_voicemail_application(command)
  self.assertTrue(result['applicationRegisteredAfter']);self.assertTrue(result['moduleReloadedFromDisk'])
  self.assertIn('module unload app_voicemail.so',calls);self.assertNotIn('module reload app_voicemail.so',calls)
  self.assertTrue(all('-f' not in call and 'force' not in call for call in calls))
 def test_only_alternate_storage_providers_are_disabled_persistently(self):
  original='[modules]\nautoload=yes\nrequire=res_ari.so\n'
  policy=v.voicemail_module_policy(original)
  self.assertIn('require=res_ari.so',policy);self.assertIn('noload=app_voicemail_imap.so',policy)
  self.assertIn('noload=app_voicemail_odbc.so',policy);self.assertNotIn('noload=app_voicemail.so',policy)
  self.assertEqual(v.voicemail_module_policy(policy),policy)
  with self.assertRaisesRegex(ValueError,'policy_conflict'):v.voicemail_module_policy('[modules]\nrequire=app_voicemail_imap.so\n')
 def test_refused_unload_can_use_only_the_explicit_idle_restart_callback(self):
  ready=False;commands=[]
  def command(args):
   text=args[-1];commands.append(text)
   if text=='core show application VoiceMail':return GOOD if ready else 'not registered'
   if text=='core show channels count':return '0 active channels\n0 active calls'
   if text=='module show like app_voicemail.so':return 'app_voicemail.so Comedian Mail 1 Running'
   return ''
  def restart():
   nonlocal ready
   ready=True
  result=v.ensure_voicemail_application(command,restart)
  self.assertTrue(result['existingContainerRestarted']);self.assertTrue(result['applicationRegisteredAfter'])
  self.assertNotIn('module load app_voicemail.so',commands)
 def test_registered_application_only_reloads_its_configuration(self):
  calls=[]
  def command(args):
   calls.append(args[-1]);return GOOD if args[-1]=='core show application VoiceMail' else ''
  self.assertFalse(v.ensure_voicemail_application(command)['moduleReloadedFromDisk'])
  self.assertEqual(calls,['core show application VoiceMail','module reload app_voicemail.so','core show application VoiceMail'])
 def test_active_calls_or_refused_module_unload_stop_without_forcing(self):
  for active in [True,False]:
   calls=[]
   def command(args):
    text=args[-1];calls.append(text)
    if text=='core show application VoiceMail':return 'not registered'
    if text=='core show channels count':return '1 active channels\n1 active call' if active else '0 active channels\n0 active calls'
    if text=='module show like app_voicemail.so':return 'app_voicemail.so Comedian Mail 0 Not Running'
    return ''
   with self.assertRaisesRegex(ValueError,'active_call|unload_refused'):v.ensure_voicemail_application(command)
   self.assertNotIn('module load app_voicemail.so',calls)
if __name__=='__main__':unittest.main()
