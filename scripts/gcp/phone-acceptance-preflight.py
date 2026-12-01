#!/usr/bin/env python3
# Branch refreshed to pick up main (a5daf49d): Course Builder merge; fresh CI after E2E shard 3/4 environment failure.
"""Read only the approved operator route and worker health; never emit caller data."""
import json,re,subprocess,hashlib,base64,urllib.request
from pathlib import Path

def run(args):
 result=subprocess.run(args,capture_output=True,text=True,timeout=20)
 if result.returncode:raise ValueError('PHONE_ACCEPTANCE_COMMAND_FAILED')
 return result.stdout

def operator_admin_extension(fallback):
 # These scripts run independently on the PBX. Match the provisioner's
 # extension policy and reject ambiguous readback before probing any target.
 marker='Gosub(elevate-pwa-extensions,'
 targets=re.findall(r'Gosub\(elevate-pwa-extensions,([^)]*)\)',fallback)
 if fallback.count(marker)!=1 or len(targets)!=1 or not re.fullmatch(r'(0|[1-9][0-9]{2}),1',targets[0]):
  raise ValueError('PHONE_OPERATOR_TARGET_UNVERIFIED')
 return targets[0].split(',')[0]

def paris_application_registered():
 try:
  values={}
  for line in Path('/etc/elevate-pbx/paris.conf').read_text().splitlines():
   m=re.fullmatch(r'([A-Z_0-9]+)=(.*)',line.strip())
   if m:values[m[1]]=m[2].strip().strip('"').strip("'")
  ref=values.get('PARIS_ARI_PASSWORD_SECRET','')
  if values.get('PARIS_ARI_USER')!='elevate-paris' or not re.fullmatch(r'projects/(elegant-racer-299721|484736877039)/secrets/[A-Za-z0-9_-]+/versions/([0-9]+|latest)',ref):return False
  def get(url,headers):
   with urllib.request.urlopen(urllib.request.Request(url,headers=headers),timeout=5) as response:return json.loads(response.read(1048576))
  identity=get('http://169.254.169.254/computeMetadata/v1/instance/service-accounts/default/token',{'Metadata-Flavor':'Google'})
  secret=get('https://secretmanager.googleapis.com/v1/'+ref+':access',{'Authorization':'Bearer '+identity['access_token']})
  password=base64.b64decode(secret['payload']['data']).decode().strip()
  app=get('http://127.0.0.1:8088/ari/applications/elevate-paris',{'Authorization':'Basic '+base64.b64encode(('elevate-paris:'+password).encode()).decode()})
  return app.get('name')=='elevate-paris' and isinstance(app.get('channel_ids'),list)
 except Exception:return False

def paris_env_operator_extension():
 # The PARIS service's configured operator target, as the settings flow
 # wrote it to the dashboard settings file. Missing or unreadable means the
 # value is unknown here, not that it agrees: the caller reports None and
 # does not raise. A present value that disagrees with the live dialplan
 # target is a mismatch the probe must fail loudly on.
 try:
  values={}
  for line in Path('/etc/elevate-pbx/paris-dashboard-settings.conf').read_text().splitlines():
   m=re.fullmatch(r'([A-Z_0-9]+)=(.*)',line.strip())
   if m:values[m[1]]=m[2].strip().strip('"').strip("'")
  value=values.get('PARIS_OPERATOR_EXTENSION')
  return value if isinstance(value,str) and value else None
 except Exception:return None

def preflight():
 cli=lambda value:run(['docker','exec','pbx_asterisk_1','asterisk','-rx',value])
 active=cli('core show channels count')
 idle=all(re.search(r'^0 active '+kind+r's?\s*$',active,re.M) for kind in ['call','channel'])
 operator=cli('dialplan show 0@internal');fallback=cli('dialplan show s@elevate-operator')
 # The administrator extension is whatever the live operator route dials —
 # it follows phone_systems.admin_extension (read back live on 2026-12-09
 # as '0'), so the route checks must derive it from the readback, never
 # assume a fixed value.
 admin_extension=operator_admin_extension(fallback)
 # Cross-check the third operator-target source: the PARIS service env value
 # must name the same target the live dialplan rings. If the admin extension
 # changed and only some flows re-ran, ARI would validate against the new
 # value while the dialplan rings the old one.
 paris_env=paris_env_operator_extension()
 if paris_env is not None and paris_env!=admin_extension:
  raise ValueError('PHONE_OPERATOR_TARGET_MISMATCH')
 generated=cli('dialplan show '+admin_extension+'@elevate-pwa-extensions')
 device_route_verified=bool(re.search(r"^\s*'"+re.escape(admin_extension)+r"'\s*=>\s*1[.]",generated,re.M)) and not re.search(r'no such|not exist',generated,re.I)
 targets=set(re.findall(r'PJSIP_DIAL_CONTACTS\((pwa-[a-f0-9]{40})\)',generated))
 contacts=sum(len(re.findall(r'^\s*Contact:\s+\S+',cli('pjsip show aor '+endpoint),re.M)) for endpoint in targets)
 journal=run(['journalctl','-u','elevate-voicemail-worker.service','--since','30 minutes ago','--no-pager','-o','cat'])
 files={}
 for label,path in [('gateway','/opt/elevate-pbx/paris/ari-media.mjs'),('voicemailWorker','/opt/elevate-pbx/voicemail/worker.mjs')]:
  p=Path(path)
  if p.is_file():files[label]=hashlib.sha256(p.read_bytes()).hexdigest()
 return {'phoneAcceptancePreflight':True,'callsPlaced':0,'messagesSent':0,'idle':idle,
  'gatewayARIApplicationRegistered':paris_application_registered(),
  'operatorEntryVerified':'Gosub(elevate-operator,s,1)' in operator,
  'operatorAdminExtension':admin_extension,
  'operatorParisEnvExtension':paris_env,
  'operatorTargetMatchesParisEnv':None if paris_env is None else paris_env==admin_extension,
  'operatorDeviceRouteVerified':device_route_verified,
  'operatorVoicemailFallbackVerified':bool(admin_extension) and ('VoiceMail('+admin_extension+'@elevate,u)' in fallback),
  'adminCellularFallbackConfigured':('Dial(PJSIP/+13179562748@twilio,25)' in fallback or 'Dial(PJSIP/+13179562748@twilio,25,' in fallback) and not any(token in fallback for token in ['elevate-owner-accept','ELEVATE_OWNER_ACCEPTED','custom/elevate-owner-call']),
  'adminCallerAnnouncementConfigured':'U(elevate-owner-announce)' in fallback,
  'adminBrandCallerIdConfigured':'CALLERID(name)=Elevate for Humanity' in fallback,
  'operatorRegisteredContacts':contacts,'operatorLeasedEndpointCount':len(targets),
  'operatorVoicemailPromptsReady':all(subprocess.run(['docker','exec','--user','asterisk','pbx_asterisk_1','test','-r','/var/lib/asterisk/sounds/en/'+name],capture_output=True,timeout=10).returncode==0 for name in ['beep.ulaw','vm-intro.ulaw','vm-theperson.ulaw','vm-isunavail.ulaw']+['digits/'+digit+'.ulaw' for digit in sorted(set(admin_extension))]),
  'operatorVoicemailApplicationRegistered':"Info about Application 'VoiceMail'" in cli('core show application VoiceMail'),
  'operatorMailboxConfigured':bool(re.search(r'^\s*elevate\s+'+re.escape(admin_extension)+r'\s+',cli('voicemail show users'),re.M)),
  'voicemailWorkerActive':run(['systemctl','is-active','elevate-voicemail-worker.service']).strip()=='active',
  'recentIngestRetryStatuses':sorted(set(re.findall(r'OWNED_VOICEMAIL_INGEST_REQUIRES_RETRY_(\d{3})',journal))),
  'recentMessageRetries':journal.count('OWNED_VOICEMAIL_MESSAGE_REQUIRES_RETRY'),'sourceSha256':files}
if __name__=='__main__':
 try:print(json.dumps(preflight()))
 except Exception:print(json.dumps({'phoneAcceptancePreflight':True,'error':'PHONE_ACCEPTANCE_PREFLIGHT_UNAVAILABLE','callsPlaced':0}));raise SystemExit(1)
