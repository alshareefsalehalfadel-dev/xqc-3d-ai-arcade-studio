import type { MiddlewareHandler } from 'hono';

const DEFAULT_WINDOW_SECONDS = 60;
const DEFAULT_MAX_REQUESTS = 20;

interface RateLimitRow {
  window_start: number;
  request_count: number;
}

export function getClientIp(req: Request): string {
  const cfIp = req.headers.get('CF-Connecting-IP')?.trim();
  if (cfIp && cfIp.length > 0 && cfIp.length <= 64) {
    return cfIp;
  }
  return '127.0.0.1';
}

export async function sha256HexPrefix40(value: string): Promise<string> {
  const encoded = new TextEncoder().encode(value);
  const digest = await crypto.subtle.digest('SHA-256', encoded);
  const bytes = new Uint8Array(digest);
  let hex = '';
  for (let i = 0; i < 20; i++) {
    hex += (bytes[i] ?? 0).toString(16).padStart(2, '0');
  }
  return hex;
}

export function rateLimit(
  routeScope: string,
  options?: { maxRequests?: number; windowSeconds?: number },
): MiddlewareHandler<{ Bindings: CloudflareEnv }> {
  const maxRequests = options?.maxRequests ?? DEFAULT_MAX_REQUESTS;
  const windowSeconds = options?.windowSeconds ?? DEFAULT_WINDOW_SECONDS;

  return async (c, next) => {
    const ip = getClientIp(c.req.raw);
    const bucketKey = await sha256HexPrefix40(`${routeScope}:${ip}`);
    const nowSec = Math.floor(Date.now() / 1000);
    const windowCutoff = nowSec - windowSeconds;

    const row = await c.env.DB.prepare(
      `INSERT INTO rate_limits (bucket_key, window_start, request_count)
       VALUES (?1, ?2, 1)
       ON CONFLICT(bucket_key) DO UPDATE SET
         request_count = CASE
           WHEN rate_limits.window_start <= ?3 THEN 1
           ELSE rate_limits.request_count + 1
         END,
         window_start = CASE
           WHEN rate_limits.window_start <= ?3 THEN ?2
           ELSE rate_limits.window_start
         END
       RETURNING window_start, request_count`,
    )
      .bind(bucketKey, nowSec, windowCutoff)
      .first<RateLimitRow>();

    if (!row) {
      throw new Error('Rate limit query returned no row');
    }

    const resetAt = row.window_start + windowSeconds;
    const remaining = Math.max(0, maxRequests - row.request_count);

    c.header('X-RateLimit-Limit', String(maxRequests));
    c.header('X-RateLimit-Remaining', String(remaining));
    c.header('X-RateLimit-Reset', String(resetAt));

    if (row.request_count > maxRequests) {
      const retryAfter = Math.max(1, resetAt - nowSec);
      c.header('Retry-After', String(retryAfter));
      return c.json({ error: 'Rate limit exceeded' }, 429);
    }

    await next();
  };
}
