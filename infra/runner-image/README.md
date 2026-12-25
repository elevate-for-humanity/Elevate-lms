# JIT runner image — repo-resident build

The self-hosted GitHub Actions lanes (`elevate-critical`, `elevate-verify`,
`elevate-ci`) run on one-job Compute Engine VMs that the runner-waker
creates from instance template **`elevate-runner-jit`** (zone
`us-central1-a`). The template's boot disk comes from a custom image in
project `elegant-racer-299721`. Until Dec 25, 2026 that image's build
lived nowhere in this repo — when it broke, it was undebuggable. It
lives here now.

## The defect that froze the lane (Dec 25, 2026)

Image `elevate-runner-jit-v3` baked a boot script that invoked

```
config.sh --jitconfig "$JIT"
```

In runner **2.339.1**, `config.sh` does not accept `--jitconfig` — it
drops into the interactive configure prompt. On a VM the prompt reads a
closed stdin, so `jit-runner.service` started, sat ~106 s, and exited
cleanly **without the agent ever registering**. Hundreds of runner
registrations were minted by the waker; zero came online; every
self-hosted job (including the PARIS monitor ticks) queued forever.

**The fix (owner directive, Dec 25 2026: "Fix the command"):** the JIT
entry point is the listener itself —

```
run.sh --jitconfig "$JITCONFIG"
```

## Files

| File | Role |
|---|---|
| `jit-boot.sh` | The corrected boot script baked at `/usr/local/bin/jit-boot.sh`: fetch `jitconfig` from instance metadata (30 × 2 s retries), copy the pristine payload from `/opt/actions-runner` to a per-boot work dir, `exec runuser -u runner -- run.sh --jitconfig …`. |
| `jit-runner.service` | The systemd unit (`Type=simple`, runs `jit-boot.sh` as root). |
| `build-image.sh` | Canonical from-scratch build (Ubuntu 24.04 + toolchain + runner 2.339.1 + the two files above). Run as a throwaway VM's startup script; image the disk when the serial console shows `IMAGE_BUILD_DONE_V2`. |
| `derive-v4.sh` | How `elevate-runner-jit-v4` was actually produced: boot a builder from v3, replace only the boot script + unit (embedded verbatim in the script), image the disk. No network needed. |
| `.github/workflows/build-runner-image.yml` | Automates the v4 derivation + template repoint + a live proof (dispatches `jit-probe.yml` and watches the waker-created VM take the job). |

## Image lineage

- `elevate-runner-jit-v3` — broken (`config.sh --jitconfig`). Kept for
  rollback/forensics; the template no longer points at it.
- `elevate-runner-jit-v4` — v3 + corrected `jit-boot.sh` + unit, built
  2026-12-25. Template `elevate-runner-jit` points here.

## Invariants for the next editor

- The waker passes the JIT config as instance metadata key `jitconfig`
  and overrides only name/machineType/metadata/labels on insert — the
  template carries the disk, the `gh-runner-fleet` service account, and
  everything else. Do not move the boot contract into template metadata;
  it is baked in the image on purpose.
- Never reintroduce `config.sh` into the JIT path. Persistent
  (non-JIT) runners use `config.sh`; JIT runners use `run.sh`.
- If the service ever exits cleanly again without registering, boot the
  image with `.github/workflows/inspect-runner-image.yml` — it dumps
  the baked boot script, the unit, the journal, and
  `/var/log/jit-runner.log` to the serial console with no service
  account and no external address.
