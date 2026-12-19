#!/usr/bin/env bash
set -euo pipefail
umask 077
mkdir -p /profile
pids=()
cleanup() {
  trap - EXIT TERM INT
  kill "${pids[@]}" 2>/dev/null || true
  wait || true
}
trap cleanup EXIT TERM INT
Xvfb :99 -screen 0 1440x900x24 -nolisten tcp &
pids+=("$!")
for attempt in {1..50}; do
  if xdpyinfo >/dev/null 2>&1; then break; fi
  sleep 0.1
done
xdpyinfo >/dev/null
openbox >/tmp/openbox.log 2>&1 &
pids+=("$!")
# VNC and CDP are container-local. Publish only websockify to host loopback.
x11vnc -display :99 -localhost -rfbport 5900 -nopw -forever -shared >/tmp/vnc.log 2>&1 &
pids+=("$!")
websockify --web=/usr/share/novnc 6080 127.0.0.1:5900 >/tmp/websockify.log 2>&1 &
pids+=("$!")
chromium=(/ms-playwright/chromium-*/chrome-linux*/chrome)
"${chromium[0]}" --no-sandbox --disable-dev-shm-usage --no-first-run \
  --user-data-dir=/profile --remote-debugging-address=127.0.0.1 \
  --remote-debugging-port=9222 --window-size=1440,900 \
  'https://www.bestbuy.com/' >/tmp/chromium.log 2>&1 &
pids+=("$!")
echo 'Manual browser ready; profile persists in the bestbuy-manual-profile volume.'
wait -n "${pids[@]}"
