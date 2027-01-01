import type { MiddlewareHandler } from 'hono';

const ALLOWED_ORIGINS = new Set<string>([
  'https://xqc-3d-ai-arcade-studio.alshareefsalehalfadel.workers.dev',
  'http://127.0.0.1:8787',
  'http://127.0.0.1:8788',
  'http://127.0.0.1:8789',
  'http://localhost:8787',
  'http://localhost:5173',
]);

const MUTATING_METHODS = new Set<string>(['POST', 'PUT', 'PATCH', 'DELETE']);

export function isAllowedOrigin(origin: string, requestUrl: string): boolean {
  if (!origin || origin === 'null') {
    return false;
  }
  if (ALLOWED_ORIGINS.has(origin)) {
    return true;
  }
  try {
    return origin === new URL(requestUrl).origin;
  } catch {
    return false;
  }
}

export function originGuard(): MiddlewareHandler<{ Bindings: CloudflareEnv }> {
  return async (c, next) => {
    const origin = c.req.header('origin');
    const method = c.req.method.toUpperCase();

    c.header('Vary', 'Origin');

    if (method === 'OPTIONS') {
      if (origin && isAllowedOrigin(origin, c.req.url)) {
        c.header('Access-Control-Allow-Origin', origin);
        c.header('Access-Control-Allow-Methods', 'GET, POST, PATCH, OPTIONS');
        c.header('Access-Control-Allow-Headers', 'Content-Type');
        c.header('Access-Control-Max-Age', '86400');
        return c.body(null, 204);
      }
      return c.json({ error: 'Origin not allowed' }, 403);
    }

    if (origin !== undefined) {
      if (!isAllowedOrigin(origin, c.req.url)) {
        return c.json({ error: 'Origin not allowed' }, 403);
      }
      c.header('Access-Control-Allow-Origin', origin);
      c.header('Access-Control-Allow-Methods', 'GET, POST, PATCH, OPTIONS');
      c.header('Access-Control-Allow-Headers', 'Content-Type');
    }

    if (MUTATING_METHODS.has(method)) {
      const contentType = (c.req.header('content-type') ?? '').trim().toLowerCase();
      if (!contentType.startsWith('application/json')) {
        return c.json({ error: 'Content-Type must be application/json' }, 415);
      }
    }

    await next();
  };
}

export type SafeJsonResult =
  | { ok: true; data: unknown }
  | { ok: false; status: 400 | 413; error: string };

export async function readSafeJsonBody(req: Request, maxBytes: number): Promise<SafeJsonResult> {
  const contentLengthHeader = req.headers.get('content-length');
  if (contentLengthHeader !== null) {
    const declared = Number(contentLengthHeader.trim());
    if (Number.isFinite(declared) && declared > maxBytes) {
      return { ok: false, status: 413, error: 'Payload too large' };
    }
  }

  if (!req.body) {
    return { ok: false, status: 400, error: 'Invalid JSON body' };
  }

  const reader = req.body.getReader();
  const chunks: Uint8Array[] = [];
  let totalBytes = 0;

  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) {
        break;
      }
      if (!value) {
        continue;
      }
      totalBytes += value.byteLength;
      if (totalBytes > maxBytes) {
        await reader.cancel().catch(() => undefined);
        return { ok: false, status: 413, error: 'Payload too large' };
      }
      chunks.push(value);
    }
  } catch {
    return { ok: false, status: 400, error: 'Invalid JSON body' };
  }

  if (totalBytes === 0) {
    return { ok: false, status: 400, error: 'Invalid JSON body' };
  }

  const merged = new Uint8Array(totalBytes);
  let offset = 0;
  for (const chunk of chunks) {
    merged.set(chunk, offset);
    offset += chunk.byteLength;
  }

  let text: string;
  try {
    text = new TextDecoder('utf-8', { fatal: true }).decode(merged);
  } catch {
    return { ok: false, status: 400, error: 'Invalid JSON body' };
  }

  try {
    const parsed: unknown = JSON.parse(text);
    return { ok: true, data: parsed };
  } catch {
    return { ok: false, status: 400, error: 'Invalid JSON body' };
  }
}
