# Homelab investigation — September 16, 2026

Gauntlet is Linux x86_64 with Node 24.20.0, rootless Podman, and about
26 GiB available RAM at inspection. `hermes-agent.service` is active as a system
service. Its configuration, credentials and container were not changed.

mac-mini-3 is reachable by SSH, runs Darwin 24.6.0 arm64 and has Safari and Node.
No Docker executable was found on the SSH PATH. Configured service names include
Tailscale, `dev.claude-remote`, Nix, home-manager updates, prevent-sleep and a
runaway-file guard. Service names alone do not establish what applications are
actively running.

## Actual Gauntlet test

Used `mcr.microsoft.com/playwright:v1.57.0-noble` in a disposable rootless
container, installed Playwright 1.57.0 inside that container, and ran
`scripts/probe-homelab.cjs` with headed Chromium under Xvfb. Only the public
request and parser were copied to `/tmp/bestbuy-browser-probe`; no HAR, cookies,
Best Buy API key or personal browser profile was copied.

Default Chromium: product navigation failed; availability returned HTTP 200,
but the parser rejected the unidentified condition. Repeated once with
`BESTBUY_DISABLE_HTTP2=1`:

```text
Fresh headed Chromium running in temporary homelab container.
Product navigation: page.goto: Timeout 30000ms exceeded.
Availability HTTP 200
Temporary Chromium closed.
Best Buy did not identify the open-box condition; availability is unverified
```

Both browsers closed and their containers were removed with `--rm`. The downloaded
image and two public diagnostic files remain for reuse. Hermes remained active.
No persistent browser, tunnel, scheduled job or production deployment was created.

Gauntlet has capacity to host a browser, but moving to it has not fixed stock
retrieval. Next useful experiment: an interactively initialized persistent browser
profile on Gauntlet, accessible privately, then read-only availability checks using
that same session. A successful manual session would still require repeat checks
over time to establish unattended reliability. Do not publish a stock relay until
that experiment works. The existing Safari capture remains the only confirmed
source of a session that returned verified pickup inventory.
