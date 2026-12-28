#!/bin/bash
# build-image.sh — canonical FROM-SCRATCH build of the JIT runner image.
# Run as the startup script of a throwaway Ubuntu 24.04 VM; when the
# serial console shows IMAGE_BUILD_DONE_V2, stop the VM and create the
# image from its disk. This reproduces the same payload that
# elevate-runner-jit-v4 carries (v4 itself was derived surgically from
# v3 by derive-v4.sh — see README.md). The load-bearing line is the
# JIT invocation in jit-boot.sh: run.sh --jitconfig, NEVER
# config.sh --jitconfig (see jit-boot.sh header for why).
#
# ---- original v2 build script follows, verbatim ----
# JIT runner image builder v2 (lean): toolchain + pristine runner + jit
# boot service. Progress markers go to the serial console (ttyS0) so the
# build is observable. NO gcloud SDK (jobs install their own tooling).
# Marker: IMAGE_BUILD_DONE_V2 on the serial console.
mark() { echo "IMGSTEP: $1" > /dev/ttyS0 2>/dev/null || true; }
[ -f /opt/.image-build-done ] && { mark ALREADY_DONE; exit 0; }
export DEBIAN_FRONTEND=noninteractive
mark APT_UPDATE
apt-get update -qq
mark APT_INSTALL
apt-get install -y -qq curl git gh jq libicu74 libssl3 sudo ca-certificates build-essential docker.io > /dev/null
gh --version > /dev/null || exit 1
systemctl enable docker > /dev/null 2>&1 || true
mark NODE
curl -fsSL https://deb.nodesource.com/setup_20.x | bash - > /dev/null 2>&1
apt-get install -y -qq nodejs > /dev/null
mark PNPM
npm install -g pnpm@9 > /dev/null 2>&1 || true
mark RUNNER_USER
id runner > /dev/null 2>&1 || useradd -m -s /bin/bash runner
echo 'runner ALL=(ALL) NOPASSWD:ALL' > /etc/sudoers.d/runner
mark RUNNER_TARBALL
mkdir -p /opt/actions-runner
curl -fsSL -o /tmp/runner.tar.gz https://github.com/actions/runner/releases/download/v2.339.1/actions-runner-linux-x64-2.339.1.tar.gz
tar -xzf /tmp/runner.tar.gz -C /opt/actions-runner
rm -f /tmp/runner.tar.gz
chown -R runner:runner /opt/actions-runner
mark JIT_BOOT
cat > /usr/local/bin/jit-boot.sh <<'EOS'
#!/bin/bash
# JIT runners are configured by RUN.SH, not config.sh: in runner
# v2.339.1 `config.sh --jitconfig` is an unrecognized argument (it
# drops into the interactive configure prompt — proven Dec 24, 2026
# from the binary's own --help and a live boot). The listener takes
# the encoded config directly, self-configures in memory, runs
# exactly one job, and exits.
set -u
JITCONFIG=""
for i in $(seq 1 30); do
  JITCONFIG=$(curl -s -H "Metadata-Flavor: Google" "http://metadata.google.internal/computeMetadata/v1/instance/attributes/jitconfig" || true)
  [ ${#JITCONFIG} -gt 100 ] && break
  sleep 2
done
[ ${#JITCONFIG} -gt 100 ] || { echo "JITCONFIG MISSING" > /dev/ttyS0; exit 1; }
rm -rf /home/runner/runner-work
mkdir -p /home/runner/runner-work
cp -a /opt/actions-runner/. /home/runner/runner-work/
chown -R runner:runner /home/runner/runner-work
exec runuser -u runner -- /home/runner/runner-work/run.sh --jitconfig "$JITCONFIG" < /dev/null
EOS
chmod +x /usr/local/bin/jit-boot.sh
cat > /etc/systemd/system/jit-runner.service <<'EOS'
[Unit]
Description=One-shot JIT GitHub Actions runner
After=network-online.target docker.service
Wants=network-online.target

[Service]
Type=simple
ExecStart=/usr/local/bin/jit-boot.sh
User=root

[Install]
WantedBy=multi-user.target
EOS
systemctl daemon-reload
systemctl enable jit-runner.service > /dev/null 2>&1
touch /opt/.image-build-done
sync
mark DONE
echo "IMAGE_BUILD_DONE_V2" > /dev/ttyS0
