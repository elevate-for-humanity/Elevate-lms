#!/bin/bash
# Elevate LLM GPU worker entrypoint.
#
# Starts the vLLM OpenAI-compatible server for the GPU tier. The model is
# the baked Qwen3-Coder-30B-A3B-Instruct AWQ checkpoint at /models/elevate
# (see bake_model.py); LLM_MODEL may point elsewhere for diagnostics.
# Bearer auth is enforced by vLLM via --api-key.
set -euo pipefail

LLM_MODEL="${LLM_MODEL:-/models/elevate}"
PORT="${PORT:-8080}"

if [[ -z "${LLM_WORKER_SECRET:-}" ]]; then
  echo "[llm-worker] FATAL: LLM_WORKER_SECRET is required" >&2
  exit 1
fi

exec python3 -m vllm.entrypoints.openai.api_server \
  --model "${LLM_MODEL}" \
  --served-model-name elevate-admin-runtime \
  --api-key "${LLM_WORKER_SECRET}" \
  --host 0.0.0.0 \
  --port "${PORT}" \
  --gpu-memory-utilization "${GPU_MEMORY_UTILIZATION:-0.90}" \
  --max-model-len "${MAX_MODEL_LEN:-8192}" \
  --download-dir "${HF_HOME:-/models/huggingface}" \
  --enable-auto-tool-choice \
  --tool-call-parser qwen3_coder
