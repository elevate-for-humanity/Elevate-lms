#!/bin/bash
set -euo pipefail
LLM_WORKER_SECRET="${LLM_WORKER_SECRET:-}"
if [[ ${#LLM_WORKER_SECRET} -lt 24 || ${#LLM_WORKER_SECRET} -gt 256 || "$LLM_WORKER_SECRET" =~ [[:space:]] ]]; then
  echo 'MODEL_AUTHENTICATION_CONFIGURATION_REQUIRED' >&2; exit 1
fi
memory_limit=''
if [[ -r /sys/fs/cgroup/memory.max ]]; then memory_limit="$(cat /sys/fs/cgroup/memory.max)";
elif [[ -r /sys/fs/cgroup/memory/memory.limit_in_bytes ]]; then memory_limit="$(cat /sys/fs/cgroup/memory/memory.limit_in_bytes)"; fi
if [[ ! "$memory_limit" =~ ^[0-9]+$ ]] || (( memory_limit != 17179869184 )); then
  echo 'MODEL_BOUNDED_SIXTEEN_GIB_MEMORY_REQUIRED' >&2; exit 1
fi
cd /models/elevate
sha256sum --check --status model.sha256 || { echo 'MODEL_CHECKSUM_FAILED' >&2; exit 1; }
umask 077
printf '%s\n' "$LLM_WORKER_SECRET" > /tmp/model-api-key
unset LLM_WORKER_SECRET
# The slots endpoint stays enabled: watchdog.py supervises per-task progress
# through it. llama-server does not cancel a generation when its HTTP client
# disconnects, so without supervision an orphaned task can hold a slot long
# past the 300s Cloud Run request timeout and wedge the instance while it
# still answers as healthy.
# Seats (owner ruling 2026-12-27 21:06 ET): the crew is concurrent by
# design — every lane working at once gets a seat instead of queueing
# behind two slots and fighting over them. Four parallel slots share the
# 32768-token window, so the per-slot context contract stays 8192 tokens;
# the eight threads serve all four slots.
# Prompt processing runs in ubatches: the old 256/128 batch geometry capped
# prefill at the calibrated ~27.5 tokens/s (production profile 2026-12-23:
# ai.chat p50 51.1s is prefill + decode at that rate). 2048/512 is the
# standard llama.cpp prompt-processing geometry for this context size and
# stays inside the 16384-token window; decode geometry is unchanged.
/opt/llama/llama-server --model /models/elevate/model-q4_k_m.gguf \
  --alias elevate-admin-runtime --host 0.0.0.0 --port "${PORT:-8080}" \
  --api-key-file /tmp/model-api-key --ctx-size 32768 --parallel 4 \
  --threads 8 --threads-batch 8 --batch-size 2048 --ubatch-size 512 \
  --n-gpu-layers 0 --jinja --no-webui &
server_pid=$!
python3 /opt/llama/watchdog.py "$server_pid" &
watchdog_pid=$!
# Whichever process ends first decides the container's fate. A server exit is
# propagated with its own status. A watchdog exit means it fired (or died),
# so the server is stopped and the container fails, and Cloud Run replaces
# the instance instead of leaving a wedged one serving.
status=0
wait -n "$server_pid" "$watchdog_pid" || status=$?
if kill -0 "$server_pid" 2>/dev/null; then
  echo 'MODEL_WATCHDOG_EXITED' >&2
  kill "$server_pid" 2>/dev/null || true
  exit 1
fi
kill "$watchdog_pid" 2>/dev/null || true
exit "$status"
