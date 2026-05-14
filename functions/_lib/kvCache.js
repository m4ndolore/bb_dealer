// KV-backed TTL cache. Drop-in replacement for the old fs cache.
// Keys are namespaced as `cache:<source>`; values store {timestamp, deals}.

const DEFAULT_TTL_MS = 60 * 60 * 1000;

export async function readCache(kv, source) {
  if (!kv) return null;
  const raw = await kv.get(`cache:${source}`, 'json');
  if (!raw) return null;
  const age = Date.now() - raw.timestamp;
  return {
    deals: raw.deals,
    timestamp: raw.timestamp,
    age,
    expired: age > (raw.ttlMs || DEFAULT_TTL_MS),
  };
}

export async function writeCache(kv, source, deals, opts = {}) {
  if (!kv) return;
  const ttlMs = opts.ttlMs || DEFAULT_TTL_MS;
  await kv.put(
    `cache:${source}`,
    JSON.stringify({ timestamp: Date.now(), ttlMs, deals }),
    // KV expirationTtl is seconds; pad slightly so a "stale-while-revalidate" read is still possible.
    { expirationTtl: Math.max(60, Math.ceil((ttlMs * 2) / 1000)) },
  );
}
