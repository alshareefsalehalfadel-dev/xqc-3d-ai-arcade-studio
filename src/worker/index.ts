import { Hono } from 'hono';
import { originGuard } from './middleware/originGuard.ts';
import { applySecurityHeaders, securityHeaders } from './middleware/securityHeaders.ts';
import { ghostsRoute } from './routes/ghosts.ts';
import { healthRoute } from './routes/health.ts';
import { leaderboardRoute } from './routes/leaderboard.ts';
import { swarmsRoute } from './routes/swarms.ts';
import { translationsRoute } from './routes/translations.ts';

const BLOCKED_PREFIXES = [
  '/.env',
  '/.git',
  '/migrations',
  '/src',
  '/tests',
  '/docs',
  '/node_modules',
] as const;

const BLOCKED_EXTENSIONS = [
  '.map',
  '.sql',
  '.db',
  '.sqlite',
  '.sqlite3',
  '.toml',
  '.jsonc',
  '.ts',
  '.tsx',
  '.bak',
] as const;

function extractRawPath(rawUrl: string): string {
  const afterScheme = rawUrl.indexOf('://');
  const start = afterScheme >= 0 ? rawUrl.indexOf('/', afterScheme + 3) : rawUrl.indexOf('/');
  if (start < 0) {
    return '/';
  }
  const endQuery = rawUrl.indexOf('?', start);
  const endHash = rawUrl.indexOf('#', start);
  let end = rawUrl.length;
  if (endQuery >= 0 && endQuery < end) {
    end = endQuery;
  }
  if (endHash >= 0 && endHash < end) {
    end = endHash;
  }
  return rawUrl.slice(start, end);
}

export function isBlockedPath(rawUrl: string): boolean {
  const rawPath = extractRawPath(rawUrl);
  const rawLower = rawPath.toLowerCase();

  if (
    rawLower.includes('..') ||
    rawLower.includes('%2e%2e') ||
    rawLower.includes('%252e') ||
    rawLower.includes('\\') ||
    rawLower.includes('%5c')
  ) {
    return true;
  }

  let decoded: string;
  try {
    decoded = decodeURIComponent(rawPath);
  } catch {
    return true;
  }

  const normalized = decoded.toLowerCase().replace(/\/+/g, '/');
  if (normalized.includes('..') || normalized.includes('\\') || normalized.includes('\0')) {
    return true;
  }

  for (const prefix of BLOCKED_PREFIXES) {
    if (
      normalized === prefix ||
      normalized.startsWith(`${prefix}/`) ||
      (prefix === '/.env' && normalized.startsWith('/.env.'))
    ) {
      return true;
    }
  }

  for (const ext of BLOCKED_EXTENSIONS) {
    if (normalized.endsWith(ext)) {
      return true;
    }
  }

  return false;
}

const app = new Hono<{ Bindings: CloudflareEnv }>();

app.use('*', securityHeaders());

app.use('*', async (c, next) => {
  if (isBlockedPath(c.req.raw.url)) {
    return c.json({ error: 'Not found' }, 404);
  }
  await next();
});

app.route('/health', healthRoute);

app.use('/api/*', originGuard());
app.route('/api/leaderboard', leaderboardRoute);
app.route('/api/ghosts', ghostsRoute);
app.route('/api/swarms', swarmsRoute);
app.route('/api/translations', translationsRoute);

app.all('/api/*', (c) => c.json({ error: 'Not found' }, 404));

app.all('*', async (c) => {
  const method = c.req.method.toUpperCase();
  if ((method === 'GET' || method === 'HEAD') && c.env.ASSETS) {
    const assetResponse = await c.env.ASSETS.fetch(c.req.raw);
    return applySecurityHeaders(assetResponse);
  }
  return c.json({ error: 'Not found' }, 404);
});

app.notFound((c) => applySecurityHeaders(c.json({ error: 'Not found' }, 404)));

app.onError((err, c) => {
  console.error(
    JSON.stringify({
      event: 'worker_error',
      path: c.req.path,
      method: c.req.method,
      message: err instanceof Error ? err.message : 'Unknown error',
    }),
  );
  return applySecurityHeaders(c.json({ error: 'Internal server error' }, 500));
});

export default app;
