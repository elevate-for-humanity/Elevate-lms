"""Read-only, bounded runner startup evidence; never print raw serial output."""
import json
import re
import subprocess

PROJECT = 'elegant-racer-299721'
ZONE = 'us-central1-a'
NAME = re.compile(r'jit-(critical|verify|ci|priority)-([1-9][0-9]*)')
REJECTION = re.compile(r'(?:runner|registration|jit)[^\n]{0,160}(?:unauthorized|not authorized|expired|already registered|registration failed|invalid token)', re.I)
TOKENISH = re.compile(r'[A-Za-z0-9_\-]{24,}')


def owned_instances(rows):
    if not isinstance(rows, list):
        raise ValueError('RUNNER_INVENTORY_UNVERIFIED')
    selected = []
    for row in rows:
        if not isinstance(row, dict):
            raise ValueError('RUNNER_INVENTORY_UNVERIFIED')
        match = NAME.fullmatch(row.get('name', ''))
        if not match:
            continue
        labels = row.get('labels', {})
        if (row.get('zone') not in {ZONE, f'https://www.googleapis.com/compute/v1/projects/{PROJECT}/zones/{ZONE}', f'https://compute.googleapis.com/compute/v1/projects/{PROJECT}/zones/{ZONE}'}
            or labels.get('lane') != f'elevate-{match[1]}'
            or labels.get('job-id') != match[2]
            or not str(row.get('id', '')).isdigit()):
            continue
        selected.append((row, match[2]))
    return sorted(selected, key=lambda x: x[0].get('creationTimestamp', ''), reverse=True)


def classify_serial(serial):
    return {
        'connected': bool(re.search(r'connected to github', serial, re.I)),
        'listening': bool(re.search(r'listening for jobs', serial, re.I)),
        'job_started': bool(re.search(r'Running job:', serial, re.I)),
        'job_terminal': bool(re.search(r'Job monitor completed with result', serial, re.I)),
        'agent_exited': bool(re.search(r'jit-runner[^\n]*(?:exited|failed)|runner\.listener[^\n]*(?:exited|failed)', serial, re.I)),
        'registration_rejected': bool(REJECTION.search(serial)),
    }


def _sanitize(line):
    return TOKENISH.sub('[redacted]', line.strip())[:200]


def extract_evidence(serial):
    """Name what the agent actually did: which jobs it started (the agent
    prints 'Running job: <name>' on its console) and the exact bounded,
    token-redacted lines behind a registration_rejected classification.
    Booleans alone could not distinguish a runner executing a different
    queued job from a registration rejection; the names and lines can."""
    jobs = []
    for match in re.finditer(r'Running job:\s*([^\n]{1,120})', serial):
        name = match.group(1).strip()
        if name and name not in jobs:
            jobs.append(name)
        if len(jobs) >= 5:
            break
    rejections = []
    for match in REJECTION.finditer(serial):
        line = _sanitize(match.group(0))
        if line and line not in rejections:
            rejections.append(line)
        if len(rejections) >= 3:
            break
    terminals = []
    for match in re.finditer(r'Job monitor completed with result:\s*([^\n]{1,80})', serial):
        name = match.group(1).strip()
        if name and name not in terminals:
            terminals.append(name)
        if len(terminals) >= 5:
            break
    return {'jobs_started': jobs, 'job_results': terminals,
            'rejection_lines': rejections}


def read_gcloud(args):
    try:
        result = subprocess.run(['gcloud', *args, '--project='+PROJECT, '--quiet'], capture_output=True, text=True, timeout=40, check=False)
        return result.stdout if result.returncode == 0 else None
    except (subprocess.TimeoutExpired, OSError):
        return None


def main():
    inventory = read_gcloud(['compute', 'instances', 'list', '--filter=zone:us-central1-a AND name~^jit-', '--format=json(name,id,zone,labels,status,creationTimestamp)'])
    if inventory is None:
        raise SystemExit('RUNNER_INVENTORY_UNAVAILABLE')
    try:
        rows = owned_instances(json.loads(inventory))
    except (ValueError, TypeError, AttributeError):
        raise SystemExit('RUNNER_INVENTORY_UNVERIFIED') from None
    print(json.dumps({'owned_count': len(rows), 'max_serial_probes': 4}))
    for row, job_id in rows[:4]:
        out = read_gcloud(['compute', 'instances', 'get-serial-port-output', row['name'], '--zone='+ZONE, '--port=1'])
        evidence = {'job_id': job_id, 'vm_id': str(row['id']), 'state': row.get('status') if row.get('status') in {'RUNNING','STAGING','PROVISIONING','STOPPING','TERMINATED','SUSPENDING','SUSPENDED','REPAIRING'} else 'UNKNOWN', 'serial_read': out is not None}
        if out is not None:
            evidence.update(classify_serial(out))
            evidence.update(extract_evidence(out))
        print(json.dumps(evidence))


if __name__ == '__main__':
    main()
