#!/usr/bin/env python3
"""Validate the real Android artifacts; unsigned rehearsal never masquerades as release."""
import argparse, hashlib, json, os, re, subprocess, xml.etree.ElementTree as ET
from pathlib import Path
p=argparse.ArgumentParser()
p.add_argument('--aab',required=True,type=Path);p.add_argument('--apk',required=True,type=Path)
p.add_argument('--bundletool',required=True,type=Path);p.add_argument('--build-tools',required=True,type=Path)
p.add_argument('--unsigned-rehearsal',action='store_true')
a=p.parse_args()
def run(*args):
 r=subprocess.run([str(x) for x in args],text=True,capture_output=True,check=True)
 return r.stdout
def require(cond,code):
 if not cond: raise SystemExit(code)
def sha(path): return hashlib.sha256(path.read_bytes()).hexdigest()
for f in [a.aab,a.apk,a.bundletool]:require(f.is_file() and f.stat().st_size>0,'ARTIFACT_MISSING')
require(sha(a.bundletool)=='a099cfa1543f55593bc2ed16a70a7c67fe54b1747bb7301f37fdfd6d91028e29','BUNDLETOOL_DIGEST_MISMATCH')
run('java','-jar',a.bundletool,'validate','--bundle='+str(a.aab))
manifest=run('java','-jar',a.bundletool,'dump','manifest','--bundle='+str(a.aab),'--module=base')
root=ET.fromstring(manifest)
ns='{http://schemas.android.com/apk/res/android}'
require(root.attrib.get('package')=='org.elevateforhumanity.invicta','PACKAGE_ID_MISMATCH')
sdk=root.find('uses-sdk')
require(sdk is not None and int(sdk.attrib.get(ns+'targetSdkVersion','0'))>=36,'TARGET_SDK_BELOW_PLAY_REQUIREMENT')
app=root.find('application')
require(app is not None and app.attrib.get(ns+'allowBackup')=='false' and app.attrib.get(ns+'usesCleartextTraffic')=='false','ANDROID_PRIVACY_DEFAULTS_MISMATCH')
launcher=next((i for i in app.findall('activity') if i.attrib.get(ns+'name','').endswith('.PlayLauncherActivity')),None)
require(launcher is not None,'PLAY_LAUNCHER_NOT_FOUND')
require([i for i in app.findall('activity') if i.attrib.get(ns+'exported')=='true']==[launcher],'UNEXPECTED_EXPORTED_ACTIVITY')
require(all(i.attrib.get(ns+'name') not in ('com.google.androidbrowserhelper.trusted.ShortcutTrampolineActivity','com.google.androidbrowserhelper.trusted.ColdShortcutActivity') for i in app.findall('activity')),'UNUSED_SHORTCUT_ACTIVITY_PRESENT')
meta=next((i for i in launcher.findall('meta-data') if i.attrib.get(ns+'name')=='android.support.customtabs.trusted.DEFAULT_URL'),None)
require(meta is not None,'PLAY_HOME_MISSING')
badging=run(a.build_tools/'aapt2','dump','badging',a.apk)
require(re.search(r"package: name='org\.elevateforhumanity\.invicta'",badging) is not None,'APK_PACKAGE_MISMATCH')
require(int(re.search(r"targetSdkVersion:'(\d+)'",badging).group(1))>=36,'APK_TARGET_MISMATCH')
resources=run(a.build_tools/'aapt2','dump','resources',a.apk)
require('https://www.elevateforhumanity.org/apps/invicta/play' in resources,'APK_PLAY_LAUNCH_URL_MISMATCH')
proof={'package':'org.elevateforhumanity.invicta','targetSdk':int(sdk.attrib[ns+'targetSdkVersion']),'aabSha256':sha(a.aab),'apkSha256':sha(a.apk),'signed':False,'googlePlayAccepted':False}
if not a.unsigned_rehearsal:
 expected=re.sub(r'[^a-fA-F0-9]','',os.environ.get('EXPECTED_UPLOAD_CERT_SHA256','')).lower()
 require(len(expected)==64,'EXPECTED_UPLOAD_CERT_SHA256_REQUIRED')
 apk=run(a.build_tools/'apksigner','verify','--print-certs',a.apk)
 ma=re.search(r'certificate SHA-256 digest:\s*([a-fA-F0-9:]+)',apk)
 require(ma is not None and ma.group(1).replace(':','').lower()==expected,'APK_UPLOAD_CERT_MISMATCH')
 require('jar verified.' in run('jarsigner','-verify',a.aab).lower(),'AAB_SIGNATURE_FAILED')
 cert=run('keytool','-printcert','-jarfile',a.aab)
 ca=re.search(r'SHA256:\s*([a-fA-F0-9:]+)',cert)
 require(ca is not None and ca.group(1).replace(':','').lower()==expected,'AAB_UPLOAD_CERT_MISMATCH')
 proof.update(signed=True,uploadCertSha256=expected)
else:
 proof['mode']='unsigned-rehearsal-only'
print(json.dumps(proof,indent=2))
