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
"""
import base64
import hashlib
import hmac
import json
import os
import time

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


def _delete_runner_registration(name: str, token: str) -> bool:
    """Remove a minted-but-never-used JIT runner registration by name.

    A registration whose VM never materialized (or whose agent died
    before connecting) keeps the runner name taken forever: every later
    generate-jitconfig for that job returns 409, which bricked the
    drain's /wake safety net during the Dec 25, 2026 lane freeze. The
    create path heals itself by deleting the orphan and minting fresh.
    """
    headers = {"Authorization": f"Bearer {token}",
               "Accept": "application/vnd.github+json"}
    for page in range(1, 11):
        resp = requests.get(
            f"{GH}/repos/{OWNER}/{REPO}/actions/runners"
            f"?per_page=100&page={page}",
            headers=headers, timeout=30)
        resp.raise_for_status()
        runners = resp.json().get("runners") or []
        for runner in runners:
            if runner.get("name") == name:
                gone = requests.delete(
                    f"{GH}/repos/{OWNER}/{REPO}/actions/runners/"
                    f"{runner['id']}", headers=headers, timeout=30)
                return gone.status_code in (204, 404)
        if len(runners) < 100:
            break
    return False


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
        # registration permanently block this job's runner.
        _delete_runner_registration(name, token)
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
    if not lane or "self-hosted" not in (labels or []):
        return {"created": False, "reason": "not-a-lane-job"}
    name = _vm_name(lane, job_id)
    token = _gh_token({"administration": "write", "metadata": "read"})
    jitconfig = _mint_jitconfig(name, labels, token)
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


def delete_runner_for_job(job_id, labels) -> dict:
    lane = _lane_of(labels)
    if not lane:
        return {"deleted": False, "reason": "not-a-lane-job"}
    name = _vm_name(lane, job_id)
    resp = requests.delete(
        f"{GCE}/projects/{PROJECT}/zones/{ZONE}/instances/{name}",
        headers=_gce_headers(), timeout=60)
    if resp.status_code == 404:
        return {"deleted": False, "reason": "already-gone", "vm": name}
    resp.raise_for_status()
    return {"deleted": True, "vm": name}


def reclaim_zombie_vm(job_id, labels) -> None:
    """Reclaim a leaked JIT VM on the /wake path.

    The waker deletes a VM only on its job's 'completed' webhook, so a
    VM whose agent never took the job leaks forever, holding one of the
    region's scarce external addresses (the pool whose exhaustion froze
    the lane on Dec 25, 2026). The drain watcher calls /wake only for a
    job that is still queued, so a same-named VM older than 15 minutes
    is by definition a zombie: delete the VM and its registration so
    the create that follows starts clean.
    """
    lane = _lane_of(labels)
    if not lane or not job_id:
        return
    name = _vm_name(lane, job_id)
    resp = requests.get(
        f"{GCE}/projects/{PROJECT}/zones/{ZONE}/instances/{name}",
        headers=_gce_headers(), timeout=30)
    if resp.status_code == 404:
        return
    resp.raise_for_status()
    created = resp.json().get("creationTimestamp") or ""
    # creationTimestamp is RFC3339; a lexicographic compare against a
    # cutoff computed the same way is exact enough for a 15-minute gate.
    from datetime import datetime, timedelta, timezone
    try:
        born = datetime.fromisoformat(created.replace("Z", "+00:00"))
    except ValueError:
        return
    if datetime.now(timezone.utc) - born < timedelta(minutes=15):
        return
    requests.delete(
        f"{GCE}/projects/{PROJECT}/zones/{ZONE}/instances/{name}",
        headers=_gce_headers(), timeout=60)
    token = _gh_token({"administration": "write", "metadata": "read"})
    _delete_runner_registration(name, token)
    print(f"waker reclaimed zombie vm={name} job={job_id}")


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
                reclaim_zombie_vm(payload.get("job_id"), labels)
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
