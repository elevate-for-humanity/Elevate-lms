"""Elevate JIT runner waker.

Event-driven self-hosted GitHub Actions capacity (owner architecture,
Dec 24 2026): a GitHub `workflow_job` webhook lands here the moment a job
for one of our self-hosted lane labels queues. We mint a just-in-time
runner config with the PARIS GitHub App (self-held key in Secret Manager;
the App self-mints its installation tokens, nothing human in the loop),
create exactly one Compute Engine VM from the runner template with the
JIT config in its metadata, and delete the VM when the job completes.
No standing fleet, no idle runners, nothing sits in a queue.

The platform's 5-minute drain watcher is the safety net: it POSTs /wake
(same create path) for any queued lane job whose webhook was missed, and
re-creates when a booted VM never picks its job up.

Lanes (label -> machine type):
  elevate-critical -> e2-standard-4  (PARIS tick + production deploys)
  elevate-verify   -> e2-standard-4  (post-merge checks on main)
  elevate-ci       -> e2-standard-4  (general overflow)
  elevate-priority -> e2-standard-4  (owner-designated PARIS repair stages;
    a dedicated label pool so the shared critical FIFO — thousands of
    queued monitor ticks — can never starve a repair the owner has
    designated priority: GitHub schedules on matching labels, so a
    runner minted for this lane can only be assigned a priority job)
"""
import base64
import hashlib
import hmac
import json
import os
import re
import time
import uuid
from datetime import datetime, timedelta, timezone

import functions_framework
import google.auth
import requests
from cryptography.hazmat.primitives import hashes, serialization
from cryptography.hazmat.primitives.asymmetric import padding
from google.cloud import secretmanager

PROJECT = os.environ.get("GCP_PROJECT", "elegant-racer-299721")
ZONE = os.environ.get("RUNNER_ZONE", "us-central1-a")
TEMPLATE = os.environ.get("RUNNER_TEMPLATE", "elevate-runner-jit")
OWNER = "elevate-for-humanity"
REPO = "Elevate-lms"
APP_ID = "5477907"
INSTALLATION_ID = "178075626"
RUNNER_SA = f"gh-runner-fleet@{PROJECT}.iam.gserviceaccount.com"
LANES = {
    "elevate-critical": "e2-standard-4",
    "elevate-verify": "e2-standard-4",
    "elevate-ci": "e2-standard-4",
    "elevate-priority": "e2-standard-4",
}
GH = "https://api.github.com"
GCE = "https://compute.googleapis.com/compute/v1"

_secrets = secretmanager.SecretManagerServiceClient()
_secret_cache = {}


def _secret(name: str) -> str:
    if name not in _secret_cache:
        resp = _secrets.access_secret_version(
            request={"name": f"projects/{PROJECT}/secrets/{name}/versions/latest"})
        _secret_cache[name] = resp.payload.data.decode("utf-8").strip()
    return _secret_cache[name]


def _b64url(raw: bytes) -> str:
    return base64.urlsafe_b64encode(raw).rstrip(b"=").decode()


def _app_jwt() -> str:
    pem = _secret("paris-github-app-private-key")
    key = serialization.load_pem_private_key(pem.encode(), password=None)
    now = int(time.time())
    header = _b64url(json.dumps({"alg": "RS256", "typ": "JWT"}).encode())
    claims = _b64url(json.dumps(
        {"iat": now - 60, "exp": now + 540, "iss": APP_ID}).encode())
    signing = f"{header}.{claims}".encode()
    sig = key.sign(signing, padding.PKCS1v15(), hashes.SHA256())
    return f"{header}.{claims}.{_b64url(sig)}"


def _gh_token(permissions: dict) -> str:
    jwt = _app_jwt()
    resp = requests.post(
        f"{GH}/app/installations/{INSTALLATION_ID}/access_tokens",
        headers={"Authorization": f"Bearer {jwt}",
                 "Accept": "application/vnd.github+json"},
        json={"repositories": [REPO], "permissions": permissions}, timeout=30)
    resp.raise_for_status()
    return resp.json()["token"]


def _gce_headers() -> dict:
    creds, _ = google.auth.default()
    creds.refresh(google.auth.transport.requests.Request())
    return {"Authorization": f"Bearer {creds.token}",
            "Content-Type": "application/json"}


def _lane_of(labels) -> str | None:
    for label in labels or []:
        if label in LANES:
            return label
    return None


def _find_runner_registration(name: str, token: str):
    """Exact-name query, not a bounded prefix of the 1000+ runner inventory."""
    resp = requests.get(
        f"{GH}/repos/{OWNER}/{REPO}/actions/runners",
        params={"name": name, "per_page": 100},
        headers={"Authorization": f"Bearer {token}",
                 "Accept": "application/vnd.github+json"}, timeout=30)
    resp.raise_for_status()
    data = resp.json()
    runners = data.get("runners")
    if not isinstance(runners, list) or data.get("total_count") != len(runners) or len(runners) > 1:
        raise RuntimeError("RUNNER_REGISTRATION_INVENTORY_UNVERIFIED")
    if runners and (runners[0].get("name") != name or not isinstance(runners[0].get("id"), int)):
        raise RuntimeError("RUNNER_REGISTRATION_IDENTITY_UNVERIFIED")
    return runners[0] if runners else None


def _runner_quiescent(runner) -> bool:
    return runner is None or (runner.get("status") == "offline" and runner.get("busy") is False)


def _delete_runner_registration(name: str, token: str) -> bool:
    runner = _find_runner_registration(name, token)
    if runner is None:
        return True
    # Never deregister a live or busy runner because a duplicate mint returned 409.
    if not _runner_quiescent(runner):
        return False
    gone = requests.delete(
        f"{GH}/repos/{OWNER}/{REPO}/actions/runners/{runner['id']}",
        headers={"Authorization": f"Bearer {token}",
                 "Accept": "application/vnd.github+json"}, timeout=30)
    return gone.status_code in (204, 404)


def _read_job(job_id, token=None) -> dict:
    if not re.fullmatch(r"[1-9][0-9]*", str(job_id)):
        raise RuntimeError("RUNNER_JOB_ID_INVALID")
    token = token or _gh_token({"actions": "read", "metadata": "read"})
    resp = requests.get(
        f"{GH}/repos/{OWNER}/{REPO}/actions/jobs/{job_id}",
        headers={"Authorization": f"Bearer {token}",
                 "Accept": "application/vnd.github+json"}, timeout=30)
    resp.raise_for_status()
    data = resp.json()
    if str(data.get("id")) != str(job_id) or data.get("status") not in ("queued", "in_progress", "completed", "waiting", "pending"):
        raise RuntimeError("RUNNER_JOB_IDENTITY_UNVERIFIED")
    return data


def _zone_url():
    return f"{GCE}/projects/{PROJECT}/zones/{ZONE}"


def _read_instance(name):
    resp = requests.get(f"{_zone_url()}/instances/{name}", headers=_gce_headers(), timeout=30)
    if resp.status_code == 404:
        return None
    resp.raise_for_status()
    return resp.json()


def _owned_instance(instance, name, lane, job_id):
    return (isinstance(instance, dict) and instance.get("name") == name
            and str(instance.get("id", "")).isdigit()
            and instance.get("zone") in (f"https://www.googleapis.com/compute/v1/projects/{PROJECT}/zones/{ZONE}", f"{GCE}/projects/{PROJECT}/zones/{ZONE}")
            and instance.get("labels", {}).get("lane") == lane
            and instance.get("labels", {}).get("job-id") == str(job_id))


def _read_owned_pool():
    resp = requests.get(f"{_zone_url()}/instances", headers=_gce_headers(), timeout=30)
    resp.raise_for_status()
    data = resp.json()
    if data.get("nextPageToken") or not isinstance(data.get("items", []), list):
        raise RuntimeError("RUNNER_POOL_INVENTORY_INCOMPLETE")
    result = []
    for vm in data.get("items", []):
        match = re.fullmatch(r"jit-(critical|verify|ci|priority)-([1-9][0-9]*)", vm.get("name", ""))
        if match and _owned_instance(vm, vm["name"], "elevate-"+match[1], match[2]):
            result.append((vm, "elevate-"+match[1], match[2]))
    return result


def _address_capacity() -> bool:
    region = ZONE.rsplit("-", 1)[0]
    resp = requests.get(f"{GCE}/projects/{PROJECT}/regions/{region}",headers=_gce_headers(),timeout=30)
    resp.raise_for_status()
    quotas = [q for q in resp.json().get("quotas", []) if q.get("metric") == "IN_USE_ADDRESSES"]
    if len(quotas) != 1 or not all(isinstance(quotas[0].get(k), (int,float)) for k in ("limit","usage")):
        raise RuntimeError("RUNNER_ADDRESS_QUOTA_UNVERIFIED")
    return quotas[0]["usage"] < quotas[0]["limit"]

def _await_orphan_window(name: str, token: str) -> bool:
    """Bounded proof that a conflicting registration is a true orphan.

    A duplicate create for the same job (the workflow_job webhook and
    the drain watcher's /wake land near-simultaneously) can reach the
    generate-jitconfig 409 while its sibling is between mint and VM
    insert: the sibling's registration then reads offline/idle and no
    instance exists yet, so an immediate delete kills the sibling's
    live registration and its VM boots to registration_rejected
    (diagnosed Dec 26, run 51903887246). Poll briefly instead: if the
    sibling's instance appears, or the registration connects
    (non-quiescent) or vanishes, it is not ours to delete. Only a
    registration that stays present, quiescent, and instanceless for
    the whole window is an orphan from an attempt whose insert never
    happened, and only then may the 409 path delete and re-mint.
    """
    deadline = time.time() + 40
    while True:
        if _read_instance(name) is not None:
            return False
        registration = _find_runner_registration(name, token)
        if registration is None or not _runner_quiescent(registration):
            return False
        if time.time() >= deadline:
            return True
        time.sleep(5)


def _mint_jitconfig(name: str, labels, token: str) -> str:
    headers = {"Authorization": f"Bearer {token}",
               "Accept": "application/vnd.github+json"}
    body = {"name": name, "runner_group_id": 1,
            "labels": list(labels), "work_folder": "_work"}
    resp = requests.post(
        f"{GH}/repos/{OWNER}/{REPO}/actions/runners/generate-jitconfig",
        headers=headers, json=body, timeout=30)
    if resp.status_code == 409:
        # Orphaned registration from an earlier attempt whose VM never
        # ran the job. Delete it and mint once more; never let a stale
        # registration permanently block this job's runner. The delete
        # is gated on the orphan window above: a registration whose
        # owning create may still be mid-insert is never deleted here.
        if not _await_orphan_window(name, token) or not _delete_runner_registration(name, token):
            raise RuntimeError("RUNNER_REGISTRATION_ACTIVE_OR_UNVERIFIED")
        resp = requests.post(
            f"{GH}/repos/{OWNER}/{REPO}/actions/runners/generate-jitconfig",
            headers=headers, json=body, timeout=30)
    resp.raise_for_status()
    return resp.json()["encoded_jit_config"]


def _await_insert_operation(operation: str, name: str) -> None:
    """Surface asynchronous insert failures instead of hiding them.

    The insert call returns HTTP 200 with a pending operation even when
    the VM can never be created (the Dec 25, 2026 freeze: every insert
    failed with QUOTA_EXCEEDED IN_USE_ADDRESSES while this function
    reported success). Poll the operation briefly; on a terminal error,
    raise so the failure is logged and answered as an error, and the
    caller's retry path can heal. A still-running operation is fine:
    the VM may yet materialize, and a later re-wake is now safe.
    """
    deadline = time.time() + 50
    while time.time() < deadline:
        resp = requests.get(
            f"{GCE}/projects/{PROJECT}/zones/{ZONE}/operations/{operation}",
            headers=_gce_headers(), timeout=30)
        resp.raise_for_status()
        payload = resp.json()
        if payload.get("status") == "DONE":
            error = payload.get("error") or {}
            errors = error.get("errors") or []
            if errors:
                first = errors[0]
                raise RuntimeError(
                    f"GCE insert operation failed for {name}: "
                    f"{first.get('code')}: {first.get('message')}")
            return
        time.sleep(5)


def _vm_name(lane: str, job_id) -> str:
    return f"jit-{lane.replace('elevate-', '')}-{job_id}"


def create_runner_for_job(job_id, labels) -> dict:
    """Mint a JIT config and create its one-job VM. Idempotent by VM name."""
    lane = _lane_of(labels)
    if not lane or "self-hosted" not in (labels or []) or not re.fullmatch(r"[1-9][0-9]*", str(job_id)):
        return {"created": False, "reason": "not-a-lane-job"}
    name = _vm_name(lane, job_id)
    current = _read_job(job_id)
    if current.get("status") != "queued" or _lane_of(current.get("labels")) != lane or "self-hosted" not in current.get("labels", []):
        return {"created": False, "reason": "job-not-authoritatively-queued"}
    existing = _read_instance(name)
    if existing is not None:
        if not _owned_instance(existing, name, lane, job_id):
            raise RuntimeError("RUNNER_VM_OWNERSHIP_UNVERIFIED")
        return {"created": False, "reason": "already-exists", "vm": name}
    # The existing region is capped at eight addresses, four are standing services.
    # No new infrastructure or quota is requested; defer instead of minting
    # another orphan registration on every quota-exhausted webhook.
    if len(_read_owned_pool()) >= 4 or not _address_capacity():
        return {"created": False, "reason": "runner-address-capacity"}
    token = _gh_token({"administration": "write", "metadata": "read"})
    registration = _find_runner_registration(name, token)
    if registration is not None and not _runner_quiescent(registration):
        # A live or connecting runner already holds this job's exact
        # name; a second mint can only race its registration. Defer to
        # the VM that is already coming up for this job.
        return {"created": False, "reason": "already-exists", "vm": name}
    # A quiescent registration with no instance is ambiguous — a
    # sibling create mid-insert or an orphan from a failed attempt.
    # Fall through to the mint; its guarded 409 path refuses to delete
    # anything until the orphan window proves which one it is.
    jitconfig = _mint_jitconfig(name, current["labels"], token)
    body = {
        "name": name,
        "machineType": f"zones/{ZONE}/machineTypes/{LANES[lane]}",
        "metadata": {"items": [{"key": "jitconfig", "value": jitconfig}]},
        "labels": {"lane": lane, "job-id": str(job_id)},
        # No serviceAccounts override: the template already carries the
        # gh-runner-fleet SA (zero project roles by design). Overriding
        # it here made GCE reject the insert (400) — template defaults win.
    }
    # sourceInstanceTemplate must ride as a QUERY PARAMETER with the
    # full compute.googleapis.com URL — in the body (even as a full
    # URL) the API silently ignores it and then rejects the insert
    # ("No disks are specified" / "machineType ''"), proven Dec 24
    # against gcloud's own --log-http request shape.
    template_url = (
        "https://compute.googleapis.com/compute/v1/projects/"
        f"{PROJECT}/global/instanceTemplates/{TEMPLATE}")
    ins = requests.post(
        f"{GCE}/projects/{PROJECT}/zones/{ZONE}/instances"
        f"?sourceInstanceTemplate={template_url}",
        headers=_gce_headers(), json=body, timeout=60)
    if ins.status_code == 409:
        return {"created": False, "reason": "already-exists", "vm": name}
    if ins.status_code >= 400:
        raise RuntimeError(f"GCE insert {ins.status_code}: {ins.text[:400]}")
    operation = ins.json().get("name")
    if operation:
        _await_insert_operation(operation, name)
    return {"created": True, "vm": name, "lane": lane,
            "operation": operation}


def _utc_timestamp(value):
    try:
        parsed = datetime.fromisoformat(value.replace("Z", "+00:00"))
        return parsed if parsed.tzinfo is not None else None
    except (AttributeError, TypeError, ValueError):
        return None


def _completion_bound(vm, job):
    # GitHub schedules on matching labels, not the job ID encoded in the
    # JIT runner's name. Fence the particular VM incarnation by the observed
    # completed job's actual runner name and its start/completion timestamps.
    born = _utc_timestamp(vm.get("creationTimestamp"))
    started = _utc_timestamp(job.get("started_at"))
    completed = _utc_timestamp(job.get("completed_at"))
    runner_id = job.get("runner_id")
    return (born is not None and started is not None and completed is not None
            and born <= started <= completed <= datetime.now(timezone.utc)
            and isinstance(runner_id, int) and not isinstance(runner_id, bool) and runner_id > 0)


def delete_runner_for_job(job_id, labels) -> dict:
    lane = _lane_of(labels)
    if not lane or "self-hosted" not in (labels or []) or not re.fullmatch(r"[1-9][0-9]*", str(job_id)):
        return {"deleted": False, "reason": "not-a-lane-job"}
    actions_token = _gh_token({"actions": "read", "metadata": "read"})
    job = _read_job(job_id, actions_token)
    name = job.get("runner_name") or ""
    match = re.fullmatch(r"jit-(critical|verify|ci|priority)-([1-9][0-9]*)", name)
    if (job.get("status") != "completed" or not match
            or "elevate-"+match[1] != lane or _lane_of(job.get("labels")) != lane
            or "self-hosted" not in job.get("labels", [])):
        return {"deleted": False, "reason": "completed-job-runner-not-bound"}
    launch_job_id = match[2]
    vm = _read_instance(name)
    if vm is None:
        return {"deleted": False, "reason": "already-gone", "vm": name}
    if not _owned_instance(vm, name, lane, launch_job_id):
        raise RuntimeError("RUNNER_VM_OWNERSHIP_UNVERIFIED")
    if not _completion_bound(vm, job):
        return {"deleted": False, "reason": "completed-job-vm-generation-unverified"}
    admin_token = _gh_token({"administration": "write", "metadata": "read"})
    registration = _find_runner_registration(name, admin_token)
    if not _runner_quiescent(registration) or (registration is not None and registration.get("id") != job["runner_id"]):
        return {"deleted": False, "reason": "completed-runner-not-quiescent"}
    # Re-read both identities immediately before the destructive action.
    observed = _read_instance(name)
    latest_job = _read_job(job_id, actions_token)
    latest_registration = _find_runner_registration(name, admin_token)
    exact = ("id", "status", "runner_name", "runner_id", "started_at", "completed_at", "labels")
    if (not _owned_instance(observed, name, lane, launch_job_id) or observed["id"] != vm["id"]
            or any(latest_job.get(key) != job.get(key) for key in exact)
            or not _completion_bound(observed, latest_job)
            or not _runner_quiescent(latest_registration)
            or (latest_registration is not None and latest_registration.get("id") != job["runner_id"])):
        return {"deleted": False, "reason": "completed-runner-changed"}
    request_id = str(uuid.uuid5(uuid.NAMESPACE_URL, f"{PROJECT}/{ZONE}/{name}/{vm['id']}"))
    resp = requests.delete(
        f"{GCE}/projects/{PROJECT}/zones/{ZONE}/instances/{name}",
        headers=_gce_headers(), timeout=60, params={"requestId":request_id})
    if resp.status_code == 404:
        return {"deleted": False, "reason": "already-gone", "vm": name}
    resp.raise_for_status()
    # The delete is an accepted operation, not evidence of completion or
    # spare capacity. The next verified inventory read decides capacity.
    return {"deleted": True, "vm": name, "operation": resp.json().get("name")}


def reclaim_zombie_vm(job_id, labels) -> bool:
    """Reclaim only an exact stale, quiescent disposable VM.

    Old /wake calls were limited to the currently requested job, leaving
    older leaked instances consuming the entire address pool. Check actual
    GitHub job state and exact runner registration; an online/busy runner,
    active job, changed VM identity, or incomplete inventory is never deleted.
    """
    lane = _lane_of(labels)
    if not lane or not re.fullmatch(r"[1-9][0-9]*", str(job_id)):
        return False
    name = _vm_name(lane, job_id)
    vm = _read_instance(name)
    if vm is None or not _owned_instance(vm, name, lane, job_id):
        return False
    try:
        born = datetime.fromisoformat(vm["creationTimestamp"].replace("Z", "+00:00"))
    except (KeyError, TypeError, ValueError):
        return False
    if born.tzinfo is None or datetime.now(timezone.utc) - born < timedelta(minutes=45):
        return False
    actions_token = _gh_token({"actions": "read", "metadata": "read"})
    token = _gh_token({"administration": "write", "metadata": "read"})
    job = _read_job(job_id, actions_token)
    if job.get("status") not in ("queued", "completed") or _lane_of(job.get("labels")) != lane:
        return False
    if not _runner_quiescent(_find_runner_registration(name, token)):
        return False
    # Require terminal one-shot service evidence for a queued job, not merely
    # elapsed time. Read serial text privately; never return or log it.
    if job["status"] == "queued":
        serial = requests.get(f"{_zone_url()}/instances/{name}/serialPort",headers=_gce_headers(),timeout=30,params={"port":1})
        serial.raise_for_status()
        if not re.search(r"Job monitor completed with result: (?:Failed|Succeeded|Canceled)", serial.json().get("contents", "")):
            return False
    # Re-read the exact instance generation and both GitHub authorities as
    # close to the delete as possible. The request ID is per VM incarnation.
    observed = _read_instance(name)
    if not _owned_instance(observed, name, lane, job_id) or observed["id"] != vm["id"]:
        return False
    if _read_job(job_id, actions_token).get("status") != job["status"] or not _runner_quiescent(_find_runner_registration(name, token)):
        return False
    request_id = str(uuid.uuid5(uuid.NAMESPACE_URL, f"{PROJECT}/{ZONE}/{name}/{vm['id']}"))
    gone = requests.delete(f"{_zone_url()}/instances/{name}",headers=_gce_headers(),timeout=60,params={"requestId":request_id})
    if gone.status_code != 404:
        gone.raise_for_status()
        operation = gone.json().get("name")
        if operation:
            _await_insert_operation(operation, name)
    # Never mint replacement credentials before deletion has been read back.
    if _read_instance(name) is not None:
        return False
    _delete_runner_registration(name, token)
    print(f"waker reclaimed exact quiescent vm={name} job={job_id}")
    return True


def reclaim_stale_pool() -> int:
    """Bound the existing authorized wake to two old owned VM reconciliations."""
    count = 0
    for _vm,lane,job_id in _read_owned_pool():
        if count >= 2:
            break
        if reclaim_zombie_vm(job_id, ["self-hosted",lane]):
            count += 1
    return count


@functions_framework.http
def entry(request):
    if request.path.rstrip("/").endswith("/wake"):
        if not hmac.compare_digest(request.headers.get("X-Wake-Secret", ""),
                                   _secret("runner-wake-secret")):
            return ("forbidden", 403)
        payload = request.get_json(silent=True) or {}
        try:
            labels = payload.get("labels")
            if not labels and payload.get("job_id"):
                # The drain watcher knows only the job id; the job itself
                # carries its routing labels — read them from GitHub.
                token = _gh_token({"actions": "read", "metadata": "read"})
                resp = requests.get(
                    f"{GH}/repos/{OWNER}/{REPO}/actions/jobs/{payload['job_id']}",
                    headers={"Authorization": f"Bearer {token}",
                             "Accept": "application/vnd.github+json"}, timeout=30)
                resp.raise_for_status()
                labels = resp.json().get("labels") or []
            try:
                reclaim_stale_pool()
            except Exception as reclaim_error:
                # Reclaim must never block the create attempt itself.
                print(f"waker reclaim skipped job={payload.get('job_id')}: "
                      f"{reclaim_error}")
            result = create_runner_for_job(payload.get("job_id"), labels)
        except Exception as e:  # surfaced to the watcher, which retries
            return (json.dumps({"ok": False, "error": str(e)[:200]}), 502)
        return (json.dumps({"ok": True, **result}), 200)

    event = request.headers.get("X-GitHub-Event", "")
    if event == "ping":
        return ("pong", 200)
    if event != "workflow_job":
        return ("ok", 200)
    raw = request.get_data()
    expected = "sha256=" + hmac.new(
        _secret("github-webhook-secret").encode(), raw,
        hashlib.sha256).hexdigest()
    if not hmac.compare_digest(request.headers.get("X-Hub-Signature-256", ""),
                               expected):
        return ("bad signature", 401)
    payload = json.loads(raw)
    job = payload.get("workflow_job") or {}
    labels = job.get("labels") or []
    action = payload.get("action")
    try:
        if action == "queued":
            result = create_runner_for_job(job.get("id"), labels)
        elif action == "completed":
            result = delete_runner_for_job(job.get("id"), labels)
        else:
            result = {"ignored": action}
    except Exception as e:
        # A failed create must not look like a lost webhook to GitHub only;
        # the drain watcher re-checks the queue every cycle and re-wakes.
        print(f"waker error action={action} job={job.get('id')}: {e}")
        return (json.dumps({"ok": False, "error": str(e)[:200]}), 502)
    return (json.dumps({"ok": True, **result}), 200)
