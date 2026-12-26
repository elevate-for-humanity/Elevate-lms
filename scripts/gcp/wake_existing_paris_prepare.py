"""One authorized wake of an existing first-party queued PARIS prepare.

Sibling of wake_existing_paris_monitor.py, for the per-repair prepare job.
No deployment, new GitHub run, job state edit, credential logging, or
direct repair dispatch. Re-check authoritative job state before waking.
"""
import json
import os
import re
import subprocess
import urllib.error
import urllib.request

REPO="elevate-for-humanity/Elevate-lms"
API=f"https://api.github.com/repos/{REPO}/actions"
WAKER="https://runner-waker-484736877039.us-central1.run.app/wake"

class NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self,*args,**kwargs):
        raise RuntimeError("UNEXPECTED_REDIRECT")

def request_json(url,headers,body=None,timeout=30):
    req=urllib.request.Request(url,headers=headers,data=None if body is None else json.dumps(body).encode(),method="GET" if body is None else "POST")
    with urllib.request.build_opener(NoRedirect).open(req,timeout=timeout) as response:
        return json.load(response)

def wake(job_id, token, call=request_json, load_secret=None):
    if not re.fullmatch(r"[1-9][0-9]*",str(job_id)) or not token:
        raise RuntimeError("INVALID_JOB_OR_AUTH")
    auth={"Authorization":"Bearer "+token,"Accept":"application/vnd.github+json"}
    job=call(f"{API}/jobs/{job_id}",auth)
    if str(job.get("id"))!=str(job_id) or job.get("name")!="prepare":
        raise RuntimeError("NOT_EXACT_PREPARE_JOB")
    if job.get("status")!="queued":
        return {"result":"NOT_QUEUED"}
    labels=job.get("labels",[])
    if "self-hosted" not in labels or not {"elevate-priority","elevate-critical"}.intersection(labels):
        raise RuntimeError("NOT_AUTHORIZED_RUNNER_LANE")
    run_id=str(job.get("run_id"))
    if not re.fullmatch(r"[1-9][0-9]*",run_id):
        raise RuntimeError("RUN_ID_UNVERIFIED")
    run=call(f"{API}/runs/{run_id}",auth)
    if (str(run.get("id"))!=run_id or run.get("head_branch")!="main"
        or run.get("repository",{}).get("full_name")!=REPO
        or run.get("path","").split("@")[0]!=".github/workflows/paris-code-repair.yml"):
        raise RuntimeError("NOT_FIRST_PARTY_MAIN_PARIS_RUN")
    second=call(f"{API}/jobs/{job_id}",auth)
    if (second.get("status")!="queued" or second.get("id")!=job["id"]
        or second.get("run_id")!=job["run_id"] or second.get("name")!=job["name"]
        or second.get("labels")!=job.get("labels")):
        return {"result":"JOB_CHANGED_BEFORE_WAKE"}
    if load_secret is None:
        load_secret=lambda: subprocess.check_output(
            ["gcloud","secrets","versions","access","latest","--secret=runner-wake-secret","--project=elegant-racer-299721"],
            text=True,stderr=subprocess.DEVNULL,timeout=30).strip()
    secret=load_secret()
    if not isinstance(secret,str) or len(secret)<16 or "\n" in secret or "\r" in secret:
        raise RuntimeError("WAKE_SECRET_UNAVAILABLE")
    result=call(WAKER,{"X-Wake-Secret":secret,"Content-Type":"application/json"},{"job_id":int(job_id)},timeout=150)
    reason=result.get("reason")
    safe_reasons={"already-exists","runner-address-capacity","job-not-authoritatively-queued","not-a-lane-job"}
    return {"result":"WAKE_REQUEST_RETURNED","runId":int(run_id),"jobId":int(job_id),
            "accepted":result.get("ok") is True,"created":result.get("created") is True,
            "reason":reason if isinstance(reason,str) and reason in safe_reasons else "none_or_unverified"}

if __name__=="__main__":
    try:
        print(json.dumps(wake(os.environ.get("EXISTING_PREPARE_JOB_ID",""),os.environ.get("GH_TOKEN",""))))
    except urllib.error.HTTPError as error:
        print(json.dumps({"result":"WAKE_HTTP_ERROR","status":error.code}))
        raise SystemExit(1)
    except Exception:
        # Never print provider exception messages, request headers or secret.
        print(json.dumps({"result":"WAKE_UNVERIFIED"}))
        raise SystemExit(1)
