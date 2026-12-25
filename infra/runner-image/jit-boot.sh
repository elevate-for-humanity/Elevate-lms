#!/bin/bash
# JIT runner boot — baked into the runner image at /usr/local/bin/jit-boot.sh.
#
# JIT runners are configured by RUN.SH, not config.sh: in runner
# v2.339.1 `config.sh --jitconfig` is an unrecognized argument (it
# drops into the interactive configure prompt — proven Dec 24, 2026
# from the binary's own --help and a live boot, and it is the defect
# that killed image elevate-runner-jit-v3: the service started, hit
# the prompt on a closed stdin, and exited cleanly in ~106s without
# ever registering). The listener (run.sh) takes the encoded config
# directly, self-configures in memory, runs exactly one job, and
# exits. Owner directive Dec 25, 2026: "Fix the command."
set -u
JITCONFIG=""
for i in $(seq 1 30); do
  JITCONFIG=$(curl -s -H "Metadata-Flavor: Google" "http://metadata.google.internal/computeMetadata/v1/instance/attributes/jitconfig" || true)
  [ ${#JITCONFIG} -gt 100 ] && break
  sleep 2
done
[ ${#JITCONFIG} -gt 100 ] || { echo "JITCONFIG MISSING" > /dev/ttyS0; exit 1; }
echo "JIT BOOT: run.sh --jitconfig (config len ${#JITCONFIG})" > /dev/ttyS0
rm -rf /home/runner/runner-work
mkdir -p /home/runner/runner-work
cp -a /opt/actions-runner/. /home/runner/runner-work/
chown -R runner:runner /home/runner/runner-work
exec runuser -u runner -- /home/runner/runner-work/run.sh --jitconfig "$JITCONFIG" < /dev/null
