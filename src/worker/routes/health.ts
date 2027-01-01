import { Hono } from 'hono';

export const healthRoute = new Hono<{ Bindings: CloudflareEnv }>();

healthRoute.get('/', async (c) => {
  const ts = new Date().toISOString();
  try {
    const row = await c.env.DB.prepare('SELECT 1 AS ok').first<{ ok: number }>();
    if (row && row.ok === 1) {
      return c.json({ status: 'ok', db: 'connected', ts }, 200);
    }
    return c.json({ status: 'degraded', db: 'disconnected', ts }, 503);
  } catch (err) {
    console.error(
      JSON.stringify({
        event: 'health_check_error',
        path: c.req.path,
        method: c.req.method,
        message: err instanceof Error ? err.message : 'Database health check failed',
      }),
    );
    return c.json({ status: 'degraded', db: 'disconnected', ts }, 503);
  }
});
