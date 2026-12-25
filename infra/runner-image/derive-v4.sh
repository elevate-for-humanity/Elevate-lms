#!/bin/bash
# derive-v4.sh — surgical derivation of image elevate-runner-jit-v4 from
# elevate-runner-jit-v3. Runs as the builder VM's startup script (root).
# v3's toolchain and runner payload are sound; its ONLY defect is the
# baked JIT invocation. This script replaces /usr/local/bin/jit-boot.sh
# and the jit-runner.service unit with the corrected copies embedded
# below (verbatim copies of jit-boot.sh / jit-runner.service in this
# directory), reloads systemd, and marks DERIVE_V4_DONE on the serial
# console. No network access is required.
mark() { echo "$1" > /dev/ttyS0 2>/dev/null || true; }
mark "DERIVE_V4_BEGIN"
systemctl stop jit-runner.service 2>/dev/null || true

cat > /usr/local/bin/jit-boot.sh.new <<'BOOT_EOF'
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
BOOT_EOF
chmod +x /usr/local/bin/jit-boot.sh.new
mv /usr/local/bin/jit-boot.sh.new /usr/local/bin/jit-boot.sh

cat > /etc/systemd/system/jit-runner.service <<'UNIT_EOF'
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
UNIT_EOF

# Clean any state a v3 boot of this builder may have produced.
rm -rf /home/runner/run /home/runner/runner-work
rm -f /var/log/jit-runner.log

systemctl daemon-reload
systemctl enable jit-runner.service 2>/dev/null || true

# Self-check: the corrected command must be what is baked now.
if grep -q 'run\.sh --jitconfig' /usr/local/bin/jit-boot.sh; then
  mark "DERIVE_V4_COMMAND_OK"
else
  mark "DERIVE_V4_COMMAND_MISSING"
  exit 1
fi
sync
mark "DERIVE_V4_DONE"
