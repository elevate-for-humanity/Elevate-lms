# Runner Waker — JIT self-hosted runner service

Owner regime (Dec 24, 2026): no standing runner fleet. Every lane
CREATES ITSELF per job and dies with the job.

- **Trigger:** repo webhook `workflow_job` (id 729243231) → this
  Cloud Run function (`runner-waker`, us-central1, project
  elegant-racer-299721, SA `runner-waker@`). HMAC-verified against
  GCP Secret Manager `github-webhook-secret`.
- **Create:** on `queued` for labels `elevate-critical` /
  `elevate-verify` / `elevate-ci`, the function mints a JIT runner
  config with the PARIS GitHub App (administration:write; key read
  from Secret Manager `paris-github-app-private-key`, itself a copy
  of the platform_secrets key) and inserts one Compute Engine VM
  from template `elevate-runner-jit` named `jit-<lane>-<job_id>`,
  jitconfig in instance metadata.
- **Run + die:** the VM's `jit-runner.service` configures the runner
  from the metadata jitconfig, takes exactly that job, deregisters.
  On the `completed` event the function deletes the VM (404 = done).
- **Fallback:** `POST /wake` with header `X-Wake-Secret` (Secret
  Manager `runner-wake-secret`; the platform copy lives in
  platform_secrets `RUNNER_WAKE_SECRET`) — used by the drain's
  anti-queue watcher (`lib/ai/paris/queue-watch.ts`) when a webhook
  was missed. `GET /` → `pong` health.
- **Safety:** JIT VMs run under SA `gh-runner-fleet@` with NO project
  roles; repo is public but no pull_request workflow routes to these
  labels (routing only — tick/deploys/verify are push/schedule/
  dispatch/workflow_run/workflow_call).

Deploy (infrastructure, not an app deploy):

```
gcloud functions deploy runner-waker --gen2 --runtime=python312 \
  --region=us-central1 --project=elegant-racer-299721 --source=. \
  --entry-point=runner_waker --trigger-http --allow-unauthenticated \
  --service-account=runner-waker@elegant-racer-299721.iam.gserviceaccount.com
```
