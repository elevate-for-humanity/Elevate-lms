"""Fail-fast watchdog for the private CPU inference server.

llama-server does not cancel a generation when its HTTP client disconnects.
In the pinned llama.cpp revision, cancelling a stream only stops readers
pulling output: "this does not interrupt the underlying generation itself,
which keeps running to its own natural stop condition (EOS/max_tokens)"
(tools/server/server-stream.cpp). Every caller reaches this service through
Cloud Run, whose request timeout is 300s, so a task still processing past
that bound is serving nobody: its caller is gone, yet it keeps its slot.
With two slots, two orphaned tasks block every later request while the
process stays alive and answers as healthy.

Nothing recycles a wedged-but-alive instance: Cloud Run replaces instances
only on process exit, crash, or a new deployment, and the server has no
supervisor of its own. This watchdog is that supervisor. It polls the
server's own /slots endpoint and terminates the server when a task overruns
the bound, when the HTTP layer stops answering while the process lives, or
when the server never becomes ready. The entrypoint then exits non-zero and
Cloud Run replaces the instance automatically.
"""
import json
import os
import signal
import sys
import time
import urllib.error
import urllib.request

# Every request is bounded by the 300s Cloud Run timeout; 360s leaves a
# minute of grace before a still-processing task is declared orphaned.
DEFAULT_MAX_TASK_SECONDS = 360
DEFAULT_UNREACHABLE_SECONDS = 180
# The Cloud Run startup probe allows 240s; the watchdog is more patient so
# it never pre-empts the platform's own startup verdict.
DEFAULT_STARTUP_SECONDS = 600
DEFAULT_POLL_SECONDS = 15
KILL_GRACE_SECONDS = 5
API_KEY_FILE = '/tmp/model-api-key'


def slot_tasks(slots):
    """(slot id, task id) pairs currently processing, from a /slots payload."""
    tasks = []
    if not isinstance(slots, list):
        return tasks
    for slot in slots:
        if not isinstance(slot, dict) or slot.get('is_processing') is not True:
            continue
        task = slot.get('id_task')
        if isinstance(task, int):
            tasks.append((slot.get('id'), task))
    return tasks


def overdue_tasks(slots, first_seen, now, max_task_seconds):
    """Track first-seen times per (slot, task); return tasks past the bound."""
    live = set()
    overdue = []
    for key in slot_tasks(slots):
        live.add(key)
        first_seen.setdefault(key, now)
        if now - first_seen[key] > max_task_seconds:
            overdue.append(key)
    for key in list(first_seen):
        if key not in live:
            del first_seen[key]
    return overdue


def http_json(port, path, api_key, timeout):
    request = urllib.request.Request(
        f'http://127.0.0.1:{port}{path}',
        headers={'Authorization': 'Bearer ' + api_key})
    with urllib.request.urlopen(request, timeout=timeout) as response:
        return json.loads(response.read().decode('utf-8'))


def http_status(port, path, timeout):
    request = urllib.request.Request(f'http://127.0.0.1:{port}{path}')
    try:
        with urllib.request.urlopen(request, timeout=timeout) as response:
            return response.status
    except urllib.error.HTTPError as error:
        return error.code


def process_alive(pid):
    try:
        os.kill(pid, 0)
    except ProcessLookupError:
        return False
    except PermissionError:
        return True
    return True


def stop_server(pid, kill, sleep, alive):
    try:
        kill(pid, signal.SIGTERM)
    except ProcessLookupError:
        return
    waited = 0
    while waited < KILL_GRACE_SECONDS and alive(pid):
        sleep(1)
        waited += 1
    if alive(pid):
        try:
            kill(pid, signal.SIGKILL)
        except ProcessLookupError:
            pass


def supervise(*, port, api_key, server_pid,
              max_task_seconds=DEFAULT_MAX_TASK_SECONDS,
              unreachable_seconds=DEFAULT_UNREACHABLE_SECONDS,
              startup_seconds=DEFAULT_STARTUP_SECONDS,
              poll_seconds=DEFAULT_POLL_SECONDS,
              fetch_json=http_json, fetch_status=http_status,
              alive=process_alive, kill=os.kill,
              now=time.monotonic, sleep=time.sleep, log=print):
    """Watch the server; return 0 when it exits on its own, 1 on a wedge."""
    started = now()
    ready = False
    first_seen = {}
    unreachable_since = None
    while True:
        if not alive(server_pid):
            return 0
        current = now()
        if not ready:
            try:
                ready = fetch_status(port, '/health', 10) == 200
            except Exception:
                ready = False
            if not ready:
                if current - started > startup_seconds:
                    log('MODEL_WATCHDOG_STARTUP_TIMEOUT', file=sys.stderr)
                    stop_server(server_pid, kill, sleep, alive)
                    return 1
                sleep(poll_seconds)
                continue
        try:
            slots = fetch_json(port, '/slots', api_key, 10)
        except Exception:
            if unreachable_since is None:
                unreachable_since = current
            if current - unreachable_since > unreachable_seconds:
                log('MODEL_WATCHDOG_SERVER_UNREACHABLE', file=sys.stderr)
                stop_server(server_pid, kill, sleep, alive)
                return 1
            sleep(poll_seconds)
            continue
        unreachable_since = None
        overdue = overdue_tasks(slots, first_seen, current, max_task_seconds)
        if overdue:
            slot_id, task_id = overdue[0]
            log(f'MODEL_WATCHDOG_TASK_OVERRUN slot={slot_id} task={task_id}',
                file=sys.stderr)
            stop_server(server_pid, kill, sleep, alive)
            return 1
        sleep(poll_seconds)


def _seconds(name, default):
    value = os.environ.get(name)
    if value is None or value == '':
        return default
    parsed = int(value)
    if parsed <= 0:
        raise ValueError('MODEL_WATCHDOG_CONFIGURATION_REQUIRED')
    return parsed


if __name__ == '__main__':
    with open(API_KEY_FILE, encoding='utf-8') as handle:
        worker_key = handle.read().strip()
    sys.exit(supervise(
        port=int(os.environ.get('PORT', '8080')),
        api_key=worker_key,
        server_pid=int(sys.argv[1]),
        max_task_seconds=_seconds('MODEL_WATCHDOG_MAX_TASK_SECONDS',
                                  DEFAULT_MAX_TASK_SECONDS),
        unreachable_seconds=_seconds('MODEL_WATCHDOG_UNREACHABLE_SECONDS',
                                     DEFAULT_UNREACHABLE_SECONDS),
        startup_seconds=_seconds('MODEL_WATCHDOG_STARTUP_SECONDS',
                                 DEFAULT_STARTUP_SECONDS),
        poll_seconds=_seconds('MODEL_WATCHDOG_POLL_SECONDS',
                              DEFAULT_POLL_SECONDS)))
