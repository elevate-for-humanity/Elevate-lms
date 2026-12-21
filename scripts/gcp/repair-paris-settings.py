#!/usr/bin/env python3
"""Apply authoritative phone settings to PARIS; refuse active calls; roll back on failure.
Run on the existing PBX using the protected Google deployment identity.
Never emit settings, secrets, caller data, or provider responses.
"""
import base64
import hashlib
import json
import os
from pathlib import Path
import re
import shutil
import subprocess
import tempfile
import urllib.request

ROOT = Path('/opt/elevate-pbx/paris')
UNITS = ['elevate-paris-turn.service', 'elevate-paris-gateway.service']

def run(args):
    result = subprocess.run(args, capture_output=True, text=True, timeout=40)
    if result.returncode:
        raise ValueError('PARIS_COMMAND_FAILED')
    return result.stdout

def get(url, headers):
    with urllib.request.urlopen(urllib.request.Request(url, headers=headers), timeout=20) as response:
        return json.loads(response.read(1048576))

def settings(system, extensions, menu_options=None):
    if system.get('status') != 'active' or system.get('ai_enabled') is not True:
        raise ValueError('PARIS_DISABLED_IN_AUTHORITATIVE_SETTINGS')
    result = {}
    for key, field, limit in [('PARIS_GREETING', 'greeting', 1200), ('PARIS_SYSTEM_INSTRUCTIONS', 'ai_instructions', 16000)]:
        value = system.get(field)
        if not isinstance(value, str) or not value.strip() or len(value) > limit or '\0' in value:
            raise ValueError('PARIS_SAVED_SETTINGS_INVALID')
        result[key] = value
    admin_extension = system.get('admin_extension')
    if not isinstance(admin_extension, str) or not re.fullmatch(r'0|[1-9][0-9]{2}', admin_extension):
        raise ValueError('PARIS_SAVED_SETTINGS_INVALID')
    result['PARIS_OPERATOR_EXTENSION'] = admin_extension
    numbers = [row.get('extension') for row in extensions]
    if not numbers or any(not isinstance(n, str) or not re.fullmatch(r'0|[1-9][0-9]{2}', n) for n in numbers) or len(numbers) != len(set(numbers)):
        raise ValueError('PARIS_SAVED_EXTENSIONS_INVALID')
    result['PARIS_ALLOWED_EXTENSIONS'] = ','.join(sorted(n for n in numbers if n != admin_extension))
    menu = []
    digits = set()
    for option in menu_options or []:
        digit, label = option.get('digit'), option.get('label')
        targets = [row['extension'] for row in extensions if row.get('destination_id') and row.get('destination_id') == option.get('destination_id')]
        if (type(digit) is not int or not 0 <= digit <= 9 or digit in digits or
                not isinstance(label, str) or not label.strip() or len(label) > 160 or any(ord(c) < 32 for c in label) or
                len(targets) != 1 or (digit == 0 and targets[0] != admin_extension)):
            raise ValueError('PARIS_SAVED_MENU_INVALID')
        digits.add(digit)
        menu.append({'digit': str(digit), 'label': label.strip(), 'extension': targets[0]})
    opening = ' '.join([result['PARIS_GREETING'].strip()] + [f"For {row['label']}, press {row['digit']}." for row in menu])
    if len(opening) > 1200:
        raise ValueError('PARIS_SAVED_MENU_GREETING_TOO_LONG')
    result['PARIS_MENU_OPTIONS'] = json.dumps(menu, separators=(',', ':'))
    # Extended dashboard settings (shell audit P1): every field the Admin
    # form saves is rendered into the live PARIS environment and consumed by
    # turn-adapter.mjs / ari-media.mjs. Absent columns keep safe defaults so
    # a pre-migration row still applies exactly as before.
    def text_field(field, default, limit):
        value = system.get(field)
        if value is None:
            return default
        if not isinstance(value, str) or len(value) > limit or '\0' in value:
            raise ValueError('PARIS_SAVED_SETTINGS_INVALID')
        return value.strip() or default
    result['PARIS_AFTER_HOURS_MESSAGE'] = text_field('after_hours_message', '', 1200)
    result['PARIS_TIMEZONE'] = text_field('timezone', 'America/Indiana/Indianapolis', 64)
    routing = text_field('routing_mode', 'menu', 32)
    if routing not in ('menu', 'ai_receptionist'):
        raise ValueError('PARIS_SAVED_SETTINGS_INVALID')
    result['PARIS_ROUTING_MODE'] = routing
    hours = system.get('business_hours')
    if hours is None:
        hours = {}
    if not isinstance(hours, dict) or any(
            key not in ('mon','tue','wed','thu','fri','sat','sun') or
            not isinstance(value, list) or len(value) != 2 or
            any(not isinstance(t, str) or not re.fullmatch(r'([01][0-9]|2[0-3]):[0-5][0-9]', t) for t in value)
            for key, value in hours.items()):
        raise ValueError('PARIS_SAVED_SETTINGS_INVALID')
    result['PARIS_BUSINESS_HOURS'] = json.dumps(hours, separators=(',', ':'), sort_keys=True)
    queue = system.get('max_queue_seconds')
    if queue is None:
        queue = 90
    if type(queue) is not int or not 15 <= queue <= 600:
        raise ValueError('PARIS_SAVED_SETTINGS_INVALID')
    result['PARIS_MAX_QUEUE_SECONDS'] = str(queue)
    result['PARIS_AI_NAME'] = text_field('ai_name', 'PARIS', 80)
    result['PARIS_AI_VOICE'] = text_field('ai_voice', 'natural', 64)
    result['PARIS_AI_LANGUAGE'] = text_field('ai_language', 'en-US', 16)
    result['PARIS_RECORDING_DISCLOSURE'] = text_field('recording_disclosure', '', 600)
    for key, field, default in [
            ('PARIS_VOICEMAIL_ENABLED', 'voicemail_enabled', True),
            ('PARIS_VOICEMAIL_TRANSCRIPTION_ENABLED', 'voicemail_transcription_enabled', True),
            ('PARIS_RECORDING_ENABLED', 'call_recording_enabled', False),
            ('PARIS_AI_ALLOW_INTERRUPTIONS', 'ai_allow_interruptions', True),
            ('PARIS_AI_HUMAN_HANDOFF_ENABLED', 'ai_human_handoff_enabled', True)]:
        value = system.get(field)
        if value is None:
            value = default
        if type(value) is not bool:
            raise ValueError('PARIS_SAVED_SETTINGS_INVALID')
        result[key] = 'true' if value else 'false'
    return result

def operator_target(text):
    """The single extension an operator route rings and falls back to voicemail for.

    Both the PWA ring target and the voicemail box must name the same
    extension; an ambiguous, split, or missing route is unverified, never a
    default. Accepts either the elevate-operator.conf file text or a
    `dialplan show s@elevate-operator` readback.
    """
    ring = re.findall(r'Gosub\(elevate-pwa-extensions,([0-9]+),1\)', text)
    mailbox = re.findall(r'VoiceMail\(([0-9]+)@elevate,u\)', text)
    if len(ring) != 1 or len(mailbox) != 1 or ring[0] != mailbox[0]:
        raise ValueError('PARIS_OPERATOR_TARGET_UNVERIFIED')
    return ring[0]

def check_operator_target(admin_extension, operator_text, env_extension):
    """Fail loudly when the three operator-target sources disagree.

    admin_extension is phone_systems.admin_extension (the database), the
    operator route text is the live elevate-operator.conf file or its loaded
    dialplan readback, and env_extension is the PARIS_OPERATOR_EXTENSION
    value about to be written for the PARIS service. The settings flow
    derives the env value from admin_extension in the same run, so the live
    route comparison is the real check and the env comparison guards any
    future flow that supplies it independently. The error names all three
    values so the drift is visible without re-reading three sources.
    """
    live = operator_target(operator_text)
    if live != admin_extension or env_extension != admin_extension:
        raise ValueError('PARIS_OPERATOR_TARGET_MISMATCH admin_extension=' + admin_extension +
                         ' live_operator_target=' + live +
                         ' PARIS_OPERATOR_EXTENSION=' + env_extension)
    return live

def environment_text(values):
    # systemd EnvironmentFile supports literal newlines inside double quotes.
    # Escape backslashes and quotes; never interpolate these values into a shell.
    return ''.join(key + '="' + value.replace('\\', '\\\\').replace('"', '\\"') + '"\n' for key, value in values.items())

def require_idle():
    output = run(['docker', 'exec', 'pbx_asterisk_1', 'asterisk', '-rx', 'core show channels count'])
    if not re.search(r'^0 active calls?$', output, re.M):
        raise ValueError('PARIS_ACTIVE_CALLS_OR_UNKNOWN_STATE')

def directory_text(values):
    lines = ['; Managed PARIS approved extension calls and voicemail', '[elevate-paris-directory]']
    for extension in values['PARIS_ALLOWED_EXTENSIONS'].split(','):
        if not extension:
            continue
        if not re.fullmatch(r'[1-9][0-9]{2}', extension):
            raise ValueError('PARIS_DIRECTORY_INVALID')
        lines += [f'exten => {extension},1,Set(DIALSTATUS=CHANUNAVAIL)',
                  f' same => n,GotoIf($[${{DIALPLAN_EXISTS(elevate-pwa-extensions,{extension},1)}}=0]?voicemail)',
                  f' same => n,Gosub(elevate-pwa-extensions,{extension},1)',
                  ' same => n,GotoIf($["${DIALSTATUS}"="ANSWER"]?done)',
                  f' same => n(voicemail),VoiceMail({extension}@elevate,u)',
                  ' same => n(done),Hangup()']
    return '\n'.join(lines) + '\n'

_WRITEBACK = {}

def _patch(path, headers, payload):
    request = urllib.request.Request(path, data=json.dumps(payload).encode(), method='PATCH',
        headers={**headers, 'Content-Type': 'application/json', 'Prefer': 'return=minimal'})
    with urllib.request.urlopen(request, timeout=20) as response:
        response.read(65536)

def writeback(status, revision=None, error=None):
    """Close the apply loop (P1): terminal state on the newest open job row
    and on phone_systems, so Admin shows applied only on PBX confirmation.
    Best-effort: a writeback failure never rolls back a verified apply."""
    context = _WRITEBACK
    if not context:
        return
    import datetime
    now = datetime.datetime.now(datetime.timezone.utc).isoformat()
    try:
        jobs = get(context['base'] + '/rest/v1/phone_config_apply_jobs?select=id&phone_system_id=eq.'
                   + context['system_id'] + '&status=in.(pending,dispatched)&order=created_at.desc&limit=1',
                   context['headers'])
        if jobs:
            _patch(context['base'] + '/rest/v1/phone_config_apply_jobs?id=eq.' + jobs[0]['id'],
                   context['headers'],
                   {'status': status, 'revision': revision, 'error': error,
                    'finished_at': now, 'updated_at': now})
        _patch(context['base'] + '/rest/v1/phone_systems?id=eq.' + context['system_id'],
               context['headers'],
               {'apply_status': status, 'apply_error': error,
                **({'applied_at': now, 'applied_revision': revision} if status == 'applied' else {})})
    except Exception:
        pass

def read_authority():
    config = {}
    for line in Path('/etc/elevate-pbx/provisioner.conf').read_text().splitlines():
        match = re.fullmatch(r'([A-Z_0-9]+)=(.*)', line.strip())
        if match:
            config[match[1]] = match[2].strip().strip('"').strip("'")
    if config.get('SUPABASE_URL', '').rstrip('/') != 'https://cuxzzpsyufcewtmicszk.supabase.co':
        raise ValueError('PARIS_DATABASE_UNVERIFIED')
    system_id = config.get('PBX_PHONE_SYSTEM_ID', '')
    reference = config.get('SUPABASE_SERVICE_ROLE_KEY_SECRET', '')
    if not re.fullmatch(r'[0-9a-f-]{36}', system_id) or not re.fullmatch(r'projects/(elegant-racer-299721|484736877039)/secrets/[A-Za-z0-9_-]+/versions/([0-9]+|latest)', reference):
        raise ValueError('PARIS_IDENTITY_UNVERIFIED')
    identity = get('http://169.254.169.254/computeMetadata/v1/instance/service-accounts/default/token', {'Metadata-Flavor': 'Google'})
    secret = get('https://secretmanager.googleapis.com/v1/' + reference + ':access', {'Authorization': 'Bearer ' + identity['access_token']})
    key = base64.b64decode(secret['payload']['data']).decode().strip()
    headers = {'apikey': key, 'Authorization': 'Bearer ' + key}
    base = config['SUPABASE_URL'].rstrip('/') + '/rest/v1/'
    _WRITEBACK.update({'base': config['SUPABASE_URL'].rstrip('/'), 'headers': headers, 'system_id': system_id})
    systems = get(base + 'phone_systems?select=status,ai_enabled,greeting,ai_instructions,admin_extension,after_hours_message,timezone,routing_mode,business_hours,max_queue_seconds,voicemail_enabled,voicemail_transcription_enabled,call_recording_enabled,recording_disclosure,ai_name,ai_voice,ai_language,ai_allow_interruptions,ai_human_handoff_enabled&id=eq.' + system_id, headers)
    workspaces = get(base + 'communication_workspaces?select=id&phone_system_id=eq.' + system_id, headers)
    if len(systems) != 1 or len(workspaces) != 1:
        raise ValueError('PARIS_SETTINGS_SCOPE_UNVERIFIED')
    extensions = get(base + 'communication_extensions?select=extension,destination_id&enabled=eq.true&workspace_id=eq.' + workspaces[0]['id'], headers)
    menu = get(base + 'phone_menu_options?select=digit,label,destination_id&enabled=eq.true&order=position.asc,digit.asc&phone_system_id=eq.' + system_id, headers)
    return settings(systems[0], extensions, menu)

def repair(source):
    require_idle()
    values = read_authority()
    for unit in UNITS:
        if run(['systemctl', 'is-active', unit]).strip() != 'active':
            raise ValueError('PARIS_EXISTING_RUNTIME_NOT_ACTIVE')
    # Source must already have passed the repository's complete PARIS tests.
    source = Path(source)
    names = ['launch.mjs', 'turn-adapter.mjs', 'ari-media.mjs', 'menu.mjs']
    for name in names:
        if not (source / name).is_file() or (ROOT / name).is_symlink():
            raise ValueError('PARIS_SOURCE_UNVERIFIED')
        run(['/usr/bin/node', '--check', str(source / name)])
    config = Path('/etc/elevate-pbx/paris-dashboard-settings.conf')
    asterisk = Path('/opt/elevate-pbx/repo/infra/pbx/asterisk')
    main = asterisk / 'extensions.conf'
    directory = asterisk / 'elevate-paris-directory.conf'
    if not main.is_file() or main.is_symlink():
        raise ValueError('PARIS_DIALPLAN_UNVERIFIED')
    original_main = main.read_text()
    if directory.exists() and not directory.read_text().startswith('; Managed PARIS approved extension calls and voicemail'):
        raise ValueError('PARIS_DIRECTORY_OWNERSHIP_UNVERIFIED')
    # The operator target is resolved from three sources (database admin
    # extension, live elevate-operator.conf, PARIS env value). Cross-check
    # them before changing anything: if the live route still rings the old
    # target after an admin_extension change, ARI would validate against the
    # new value while the dialplan rings the old one.
    operator_path = asterisk / 'elevate-operator.conf'
    if not operator_path.is_file() or operator_path.is_symlink():
        raise ValueError('PARIS_OPERATOR_ROUTE_UNVERIFIED')
    check_operator_target(values['PARIS_OPERATOR_EXTENSION'], operator_path.read_text(), values['PARIS_OPERATOR_EXTENSION'])
    users = run(['docker', 'exec', 'pbx_asterisk_1', 'asterisk', '-rx', 'voicemail show users'])
    for extension in filter(None, values['PARIS_ALLOWED_EXTENSIONS'].split(',')):
        if not re.search(r'^\s*elevate\s+' + extension + r'\s+', users, re.M):
            raise ValueError('PARIS_TARGET_MAILBOX_UNVERIFIED')
    gid = run(['docker', 'exec', 'pbx_asterisk_1', 'id', '-g', 'asterisk']).strip()
    if not gid.isdigit():
        raise ValueError('PARIS_ASTERISK_GROUP_UNVERIFIED')
    dropins = [Path('/etc/systemd/system/' + unit + '.d/30-dashboard-settings.conf') for unit in UNITS]
    targets = [ROOT / name for name in names] + [config] + dropins + [main, directory]
    if any(path.is_symlink() for path in targets):
        raise ValueError('PARIS_TARGET_SYMLINK_REJECTED')
    backup_root = Path('/var/lib/elevate-pbx/paris-rollback')
    backup_root.mkdir(mode=0o700, parents=True, exist_ok=True)
    backup = Path(tempfile.mkdtemp(prefix='settings-', dir=backup_root))
    existed = {}
    for index, target in enumerate(targets):
        existed[target] = target.exists()
        if target.exists():
            shutil.copy2(target, backup / str(index))
    require_idle()
    try:
        for name in names:
            shutil.copy2(source / name, ROOT / name)
            os.chmod(ROOT / name, 0o644)
        config.write_text(environment_text(values)); os.chmod(config, 0o600)
        for path in dropins:
            path.parent.mkdir(mode=0o755, parents=True, exist_ok=True)
            path.write_text('[Service]\nEnvironmentFile=/etc/elevate-pbx/paris-dashboard-settings.conf\n')
            os.chmod(path, 0o644)
        directory.write_text(directory_text(values)); os.chmod(directory, 0o640); os.chown(directory, 0, int(gid))
        if '#include elevate-paris-directory.conf' not in original_main:
            main.write_text(original_main + '\n#include elevate-paris-directory.conf\n')
        run(['docker', 'exec', 'pbx_asterisk_1', 'asterisk', '-rx', 'dialplan reload'])
        for extension in filter(None, values['PARIS_ALLOWED_EXTENSIONS'].split(',')):
            plan = run(['docker', 'exec', 'pbx_asterisk_1', 'asterisk', '-rx', 'dialplan show ' + extension + '@elevate-paris-directory'])
            if not re.search(r"^\s*'" + extension + r"'\s*=>\s*1\.", plan, re.M) or 'VoiceMail(' + extension + '@elevate,u)' not in plan:
                raise ValueError('PARIS_CALLER_ROUTE_NOT_LOADED')
        # The loaded dialplan, not just the file on disk, must ring the same
        # target the settings flow just wrote for PARIS.
        operator_plan = run(['docker', 'exec', 'pbx_asterisk_1', 'asterisk', '-rx', 'dialplan show s@elevate-operator'])
        check_operator_target(values['PARIS_OPERATOR_EXTENSION'], operator_plan, values['PARIS_OPERATOR_EXTENSION'])
        run(['systemctl', 'daemon-reload'])
        require_idle()
        for unit in UNITS:
            run(['systemctl', 'restart', unit])
            if run(['systemctl', 'is-active', unit]).strip() != 'active':
                raise ValueError('PARIS_RESTART_VERIFICATION_FAILED')
        for unit in UNITS:
            pid = run(['systemctl', 'show', unit, '--property=MainPID', '--value']).strip()
            if not re.fullmatch(r'[1-9][0-9]*', pid):
                raise ValueError('PARIS_PID_UNVERIFIED')
            environment = dict(item.decode().split('=', 1) for item in Path('/proc/' + pid + '/environ').read_bytes().split(b'\0') if b'=' in item)
            if any(environment.get(key) != value for key, value in values.items()):
                raise ValueError('PARIS_RUNNING_SETTINGS_MISMATCH')
    except Exception:
        for index, target in enumerate(targets):
            if existed[target]:
                shutil.copy2(backup / str(index), target)
            else:
                target.unlink(missing_ok=True)
        run(['systemctl', 'daemon-reload'])
        run(['docker', 'exec', 'pbx_asterisk_1', 'asterisk', '-rx', 'dialplan reload'])
        for unit in UNITS:
            run(['systemctl', 'restart', unit])
        raise
    revision = hashlib.sha256(environment_text(values).encode()).hexdigest()[:16]
    writeback('applied', revision=revision)
    return {'result': 'PASS', 'scope': 'paris_saved_settings_and_reviewed_source', 'carrierRoutingChanged': False, 'liveCallAcceptance': 'NOT_TESTED', 'appliedRevision': revision}

if __name__ == '__main__':
    import sys
    try:
        print(json.dumps(repair(sys.argv[1])))
    except Exception as error:
        text = str(error) if isinstance(error, ValueError) else ''
        match = re.fullmatch(r'(PARIS_[A-Z_]+)(?: (.*))?', text, re.S)
        output = {'result': 'FAIL', 'code': match.group(1) if match else 'PARIS_SETTINGS_REPAIR_NOT_CONFIRMED'}
        if match and match.group(2):
            output['detail'] = match.group(2)
        # Fold union: lane's failure writeback, main's detailed output.
        writeback('failed', error=output['code'])
        print(json.dumps(output))
        sys.exit(1)
