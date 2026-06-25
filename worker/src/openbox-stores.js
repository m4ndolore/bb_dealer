/**
 * Open-box store availability — proxied to the homelab relay.
 *
 * Best Buy's consumer site (www.bestbuy.com), including the open-box
 * storeAvailability API, blocks Cloudflare IPs at the network layer (verified:
 * raw fetch → HTTP 520; Browser Rendering → connection dropped). So the Worker
 * cannot reach it directly. Instead it forwards the lookup to a relay running on
 * a residential IP (the homelab), reached over a Cloudflare Tunnel.
 *
 * Required Worker secrets/vars:
 *   RELAY_URL      e.g. https://bb-relay.example.com  (the tunnel hostname)
 *   RELAY_SECRET   shared secret, sent as x-relay-secret
 *
 * Optional, if the tunnel is protected by Cloudflare Access (recommended):
 *   CF_ACCESS_CLIENT_ID
 *   CF_ACCESS_CLIENT_SECRET
 */

const CONDITION_MAP = {
  '0': 'fair',
  '1': 'satisfactory',
  '2': 'good',
  '3': 'excellent',
};

export async function handleOpenBoxStores(url, env) {
  let sku;
  if (url.pathname.startsWith('/api/openbox-stores/')) {
    sku = url.pathname.split('/api/openbox-stores/')[1];
  } else {
    sku = url.searchParams.get('sku');
  }
  const zipCode = url.searchParams.get('zipCode');
  const condition = url.searchParams.get('condition') || '0';
  const conditionName = CONDITION_MAP[condition] || 'fair';

  if (!sku || !zipCode) {
    return Response.json({ error: 'sku and zipCode required' }, { status: 400 });
  }

  if (!env.RELAY_URL || !env.RELAY_SECRET) {
    return Response.json(
      {
        sku,
        zipCode,
        condition,
        conditionName,
        stores: [],
        error:
          'Open-box store lookup is unavailable: RELAY_URL/RELAY_SECRET not configured. ' +
          'Best Buy blocks Cloudflare IPs, so this lookup runs via the homelab relay.',
      },
      { status: 503 }
    );
  }

  const headers = {
    'Content-Type': 'application/json',
    'x-relay-secret': env.RELAY_SECRET,
  };
  // Cloudflare Access service-token auth, if the tunnel is protected by it.
  if (env.CF_ACCESS_CLIENT_ID && env.CF_ACCESS_CLIENT_SECRET) {
    headers['CF-Access-Client-Id'] = env.CF_ACCESS_CLIENT_ID;
    headers['CF-Access-Client-Secret'] = env.CF_ACCESS_CLIENT_SECRET;
  }

  try {
    const relayResponse = await fetch(`${env.RELAY_URL}/openbox-stores`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ sku, zipCode, condition }),
      // The relay does a multi-zip nationwide sweep; give it room.
      signal: AbortSignal.timeout(120000),
    });

    const data = await relayResponse.json().catch(() => null);

    if (!relayResponse.ok || !data) {
      return Response.json(
        {
          sku,
          zipCode,
          condition,
          conditionName,
          stores: [],
          error: data?.error || `Relay returned ${relayResponse.status}`,
        },
        { status: 502 }
      );
    }

    return Response.json(data);
  } catch (e) {
    const reason = e.name === 'TimeoutError' ? 'relay timed out' : e.message;
    return Response.json(
      { sku, zipCode, condition, conditionName, stores: [], error: `Relay unreachable: ${reason}` },
      { status: 502 }
    );
  }
}
