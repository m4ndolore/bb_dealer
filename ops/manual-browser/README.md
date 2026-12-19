# Private manual browser on Gauntlet

Status September 16: the experiment is complete and the container is stopped.
The profile is retained. Drawer inspection revealed a cookie-free fulfillment
request, so ongoing stock checks no longer require this desktop. See
`../../docs/DRAWER_FINDINGS.md`. The instructions below are retained for debugging.

Headed Chromium runs in a virtual display. noVNC presents that display in Safari.
The container is independent of Hermes. The browser is launched normally, not
through Playwright; its container-local debugging port allows subsequent read-only
tests of the same session. The profile stays in a named Podman volume.

Build from this directory on Gauntlet:

```sh
podman build -t localhost/bestbuy-manual-browser:1 .
podman run -d --name bestbuy-manual-browser --shm-size=1g \
  -p 127.0.0.1:6080:6080 \
  -v bestbuy-manual-profile:/profile \
  localhost/bestbuy-manual-browser:1
```

On the laptop, keep this SSH connection open:

```sh
ssh -N -o ExitOnForwardFailure=yes -o ServerAliveInterval=30 \
  -L 127.0.0.1:16080:127.0.0.1:6080 gauntlet
```

Open http://127.0.0.1:16080/vnc.html?autoconnect=true&resize=scale in Safari.
Use Best Buy normally, set ZIP 96801, and find an open-box MacBook with pickup.
Select the condition and nearby store. No purchase or add-to-cart is required.
Leave that product page open for the availability test.

Only the loopback port is published. The desktop has no separate VNC password:
SSH provides access control. Do not change the binding to a public/LAN address.
The profile contains session credentials; do not copy or commit it.

To close Chromium and the desktop while retaining the profile:

```sh
ssh gauntlet 'podman stop --time 20 bestbuy-manual-browser'
```

Resume with `podman start bestbuy-manual-browser` on Gauntlet. No automatic
restart or production availability service is configured by this experiment.

Reference: https://novnc.com/noVNC/
