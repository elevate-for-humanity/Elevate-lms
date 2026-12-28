"""Bake the approved GPU-tier checkpoint and verify every weight shard.

The GPU tier serves Qwen3-Coder-30B-A3B-Instruct in its AWQ 4-bit form:
the official BF16 (~61GB) and FP8 (~32GB) checkpoints cannot fit an
L4's 24GB, and Qwen publishes no AWQ of its own, so the checkpoint is
the QuantTrio AWQ build, pinned by exact revision. The shard inventory
is derived from the checkpoint's own safetensors index (never a
hardcoded count) and every shard's sha256 is verified against the
Hugging Face metadata before the image is allowed to exist.
"""
import hashlib
import json
from pathlib import Path
from huggingface_hub import HfApi, snapshot_download

MODEL = 'QuantTrio/Qwen3-Coder-30B-A3B-Instruct-AWQ'
REVISION = 'c58857a7f41c0920f73d1b56678640f9c02017d7'
DESTINATION = Path('/models/elevate')
info = HfApi().model_info(MODEL, revision=REVISION, files_metadata=True)
if info.sha != REVISION:
    raise RuntimeError('Checkpoint revision mismatch')
snapshot_download(MODEL, revision=REVISION, local_dir=DESTINATION,
                  allow_patterns=['*.json', '*.safetensors', 'merges.txt', 'vocab.json', 'LICENSE'])
config = json.loads((DESTINATION / 'config.json').read_text())
quantization = config.get('quantization_config') or {}
if quantization.get('quant_method') != 'awq':
    raise RuntimeError('Approved checkpoint is not the AWQ build')
index = json.loads((DESTINATION / 'model.safetensors.index.json').read_text())
required = set(index['weight_map'].values())
if not required:
    raise RuntimeError('Approved checkpoint shard inventory is empty')
verified = []
for sibling in info.siblings:
    if sibling.rfilename not in required:
        continue
    if not sibling.lfs or not sibling.lfs.sha256:
        raise RuntimeError('Weight checksum unavailable')
    path = DESTINATION / sibling.rfilename
    digest = hashlib.sha256()
    with path.open('rb') as handle:
        for block in iter(lambda: handle.read(8 * 1024 * 1024), b''):
            digest.update(block)
    if path.stat().st_size != sibling.lfs.size or digest.hexdigest() != sibling.lfs.sha256:
        raise RuntimeError('Weight integrity mismatch')
    verified.append({'file': sibling.rfilename, 'sha256': digest.hexdigest(), 'bytes': path.stat().st_size})
if {item['file'] for item in verified} != required:
    raise RuntimeError('Incomplete verified checkpoint')
(DESTINATION / 'elevate-model-manifest.json').write_text(json.dumps({
    'model': MODEL, 'revision': REVISION, 'shards': verified}, sort_keys=True))
print(json.dumps({'model': MODEL, 'revision': REVISION, 'verifiedShards': len(verified)}))
