# Open-Box Relay (homelab)

Best Buy's consumer site (`www.bestbuy.com`) — including the open-box
`storeAvailability` API — **blocks Cloudflare IPs at the network layer**.
Verified while debugging the deployed Worker:

| From the CF Worker | Result |
| --- | --- |
| Raw `fetch` to `storeAvailability` | HTTP **520** (Akamai block) |
| CF Browser Rendering loading `www.bestbuy.com` | connection dropped, never returns a byte |
| Official `api.bestbuy.com` (key-based) | ✅ works |

So the open-box lookup must run from an IP Best Buy does **not** block. This relay
runs on the homelab (residential IP) and the Worker reaches it over a Cloudflare
Tunnel. It's a thin HTTP wrapper around the same Playwright logic as
`../fetch-stores.js`.

```
Browser → CF Pages → CF Worker → [CF Tunnel] → relay (homelab, residential IP) → www.bestbuy.com ✅
```

## 1. Run the relay on the homelab

```bash
cd relay
npm install              # installs Playwright + Firefox & Chromium (engine fallback)
RELAY_SECRET=$(openssl rand -hex 24)   # save this; the Worker needs it too
echo "RELAY_SECRET=$RELAY_SECRET"
RELAY_SECRET=$RELAY_SECRET PORT=8787 npm start
```

Sanity check locally on the homelab:

```bash
curl localhost:8787/health
# → {"ok":true}

curl -X POST localhost:8787/openbox-stores \
  -H "x-relay-secret: $RELAY_SECRET" -H "Content-Type: application/json" \
  -d '{"sku":"6609085","zipCode":"96817","condition":"0"}'
# → {... "stores":[...] }   (real data, because the homelab IP isn't blocked)
```

Run it as a service (systemd unit, pm2, or a container) so it stays up. Env vars:

| Var | Default | Notes |
| --- | --- | --- |
| `RELAY_SECRET` | — (required) | shared secret; must match the Worker's `RELAY_SECRET` |
| `PORT` | `8787` | listen port |
| `HEADLESS` | headless | set `false` to watch the browser while debugging |

## 2. Expose it via Cloudflare Tunnel

You already run `cloudflared`. Add a public hostname that points at the relay:

```bash
# one-time, if you don't already have a named tunnel
cloudflared tunnel create bb-relay
cloudflared tunnel route dns bb-relay bb-relay.example.com   # your domain
```

In the tunnel config (`~/.cloudflared/config.yml` or the Zero Trust dashboard):

```yaml
ingress:
  - hostname: bb-relay.example.com
    service: http://localhost:8787
  - service: http_status:404
```

Then `cloudflared tunnel run bb-relay`.

## 3. Lock it down with Cloudflare Access (recommended)

The relay is reachable from the public internet via the tunnel hostname. Two
layers protect it:

1. **`x-relay-secret` header** — enforced by the relay itself (already in code).
2. **Cloudflare Access service token** — enforced at Cloudflare's edge, so
   unauthenticated traffic never reaches the homelab at all.

In **Zero Trust → Access → Applications**, add a self-hosted app for
`bb-relay.example.com` with a policy that allows a **Service Token**. Create the
service token and note its Client ID / Client Secret.

## 4. Configure the Worker

From `worker/`:

```bash
npx wrangler secret put RELAY_URL        # e.g. https://bb-relay.example.com
npx wrangler secret put RELAY_SECRET     # same value as the relay's RELAY_SECRET

# only if you enabled Cloudflare Access in step 3:
npx wrangler secret put CF_ACCESS_CLIENT_ID
npx wrangler secret put CF_ACCESS_CLIENT_SECRET
```

## 5. Verify end-to-end

```bash
curl "https://bestbuy-store-availability.defensebuilders.workers.dev/api/openbox-stores/6609085?zipCode=96817&condition=0"
# → real stores, sourced via the homelab relay
```

If the relay is down or misconfigured, the Worker returns a clear `error`
(`Relay unreachable…` / `RELAY_URL not configured`) instead of silently empty
results.
