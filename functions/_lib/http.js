// JSON helpers for Pages Functions

export function json(data, init = {}) {
  return new Response(JSON.stringify(data), {
    status: init.status || 200,
    headers: {
      'content-type': 'application/json; charset=utf-8',
      'cache-control': init.cacheControl || 'no-store',
      ...(init.headers || {}),
    },
  });
}

export function jsonError(message, status = 500, extra = {}) {
  return json({ error: String(message || 'Unknown error'), ...extra }, { status });
}

export const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
