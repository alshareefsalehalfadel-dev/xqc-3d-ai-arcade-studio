import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { CSP_HEADER_VALUE } from '../src/worker/middleware/securityHeaders.ts';
import app, { isBlockedPath } from '../src/worker/index.ts';

interface LeaderboardRow {
  id: number;
  game_slug: string;
  player_handle: string;
  score: number;
  metadata_json: string;
  created_at: string;
}

interface GhostRow {
  id: number;
  track_id: string;
  player_handle: string;
  lap_ms: number;
  path_json: string;
  created_at: string;
}

interface SwarmRow {
  id: string;
  title: string;
  preset: string;
  lanes_json: string;
  status: string;
  created_at: string;
}

interface TranslationRow {
  id: string;
  raw_input: string;
  translated_spec: string;
  tags_json: string;
  created_at: string;
}

interface RateLimitRow {
  bucket_key: string;
  window_start: number;
  request_count: number;
}

class MockD1Database {
  leaderboard: LeaderboardRow[] = [];
  ghosts: GhostRow[] = [];
  swarms: SwarmRow[] = [];
  translations: TranslationRow[] = [];
  rateLimits = new Map<string, RateLimitRow>();
  nextLeaderboardId = 1;
  nextGhostId = 1;
  shouldFail = false;
  failMessage = 'SECRET_DB_CONNECTION_STRING_LEAK';
  recordedSql: string[] = [];

  private execQuery(sql: string, params: unknown[]): unknown[] {
    this.recordedSql.push(sql);
    if (this.shouldFail) {
      throw new Error(this.failMessage);
    }

    const norm = sql.replace(/\s+/g, ' ').trim();

    if (norm === 'SELECT 1 AS ok') {
      return [{ ok: 1 }];
    }

    // Rate limits atomic upsert
    if (norm.startsWith('INSERT INTO rate_limits')) {
      const bucketKey = String(params[0]);
      const nowSec = Number(params[1]);
      const windowCutoff = Number(params[2]);
      const existing = this.rateLimits.get(bucketKey);

      if (!existing) {
        const created: RateLimitRow = {
          bucket_key: bucketKey,
          window_start: nowSec,
          request_count: 1,
        };
        this.rateLimits.set(bucketKey, created);
        return [{ window_start: created.window_start, request_count: created.request_count }];
      }

      if (existing.window_start <= windowCutoff) {
        existing.window_start = nowSec;
        existing.request_count = 1;
      } else {
        existing.request_count += 1;
      }
      return [{ window_start: existing.window_start, request_count: existing.request_count }];
    }

    // Leaderboard
    if (norm.includes('FROM leaderboard_scores WHERE game_slug = ?1')) {
      const slug = String(params[0]);
      const limitMatch = /LIMIT\s+(\d+)/i.exec(norm);
      const limit = limitMatch ? Number(limitMatch[1]) : 25;
      return this.leaderboard
        .filter((r) => r.game_slug === slug)
        .sort((a, b) => b.score - a.score || a.created_at.localeCompare(b.created_at))
        .slice(0, limit);
    }

    if (norm.startsWith('INSERT INTO leaderboard_scores')) {
      const row: LeaderboardRow = {
        id: this.nextLeaderboardId++,
        game_slug: String(params[0]),
        player_handle: String(params[1]),
        score: Number(params[2]),
        metadata_json: String(params[3]),
        created_at: new Date().toISOString(),
      };
      this.leaderboard.push(row);
      return [row];
    }

    // Ghosts
    if (norm.includes('FROM ghost_runs WHERE track_id = ?1')) {
      const trackId = String(params[0]);
      return this.ghosts
        .filter((r) => r.track_id === trackId)
        .sort((a, b) => a.lap_ms - b.lap_ms || a.created_at.localeCompare(b.created_at))
        .slice(0, 5);
    }

    if (norm.startsWith('INSERT INTO ghost_runs')) {
      const row: GhostRow = {
        id: this.nextGhostId++,
        track_id: String(params[0]),
        player_handle: String(params[1]),
        lap_ms: Number(params[2]),
        path_json: String(params[3]),
        created_at: new Date().toISOString(),
      };
      this.ghosts.push(row);
      return [row];
    }

    // Swarms
    if (norm.includes('FROM swarm_sessions')) {
      return [...this.swarms]
        .sort((a, b) => b.created_at.localeCompare(a.created_at))
        .slice(0, 20);
    }

    if (norm.startsWith('INSERT INTO swarm_sessions')) {
      const row: SwarmRow = {
        id: String(params[0]),
        title: String(params[1]),
        preset: String(params[2]),
        lanes_json: String(params[3]),
        status: String(params[4]),
        created_at: String(params[5]),
      };
      this.swarms.push(row);
      return [row];
    }

    if (norm.startsWith('UPDATE swarm_sessions SET status = ?1, lanes_json = ?2 WHERE id = ?3')) {
      const target = this.swarms.find((r) => r.id === String(params[2]));
      if (!target) return [];
      target.status = String(params[0]);
      target.lanes_json = String(params[1]);
      return [{ ...target }];
    }

    if (norm.startsWith('UPDATE swarm_sessions SET status = ?1 WHERE id = ?2')) {
      const target = this.swarms.find((r) => r.id === String(params[1]));
      if (!target) return [];
      target.status = String(params[0]);
      return [{ ...target }];
    }

    if (norm.startsWith('UPDATE swarm_sessions SET lanes_json = ?1 WHERE id = ?2')) {
      const target = this.swarms.find((r) => r.id === String(params[1]));
      if (!target) return [];
      target.lanes_json = String(params[0]);
      return [{ ...target }];
    }

    // Translations
    if (norm.includes('FROM prompt_translations')) {
      return [...this.translations]
        .sort((a, b) => b.created_at.localeCompare(a.created_at))
        .slice(0, 25);
    }

    if (norm.startsWith('INSERT INTO prompt_translations')) {
      const row: TranslationRow = {
        id: String(params[0]),
        raw_input: String(params[1]),
        translated_spec: String(params[2]),
        tags_json: String(params[3]),
        created_at: new Date().toISOString(),
      };
      this.translations.push(row);
      return [row];
    }

    throw new Error(`Unhandled mock SQL: ${norm}`);
  }

  prepare(sql: string) {
    const db = this;
    const makeBound = (params: unknown[]) => ({
      first: async <T = unknown>(): Promise<T | null> => {
        const rows = db.execQuery(sql, params);
        return (rows[0] as T | undefined) ?? null;
      },
      all: async <T = unknown>(): Promise<{ results: T[] }> => {
        const rows = db.execQuery(sql, params);
        return { results: rows as T[] };
      },
      run: async () => {
        db.execQuery(sql, params);
        return { success: true };
      },
    });

    return {
      ...makeBound([]),
      bind: (...params: unknown[]) => makeBound(params),
    };
  }
}

function createEnv(db: MockD1Database, assetsFetch?: ReturnType<typeof vi.fn>): CloudflareEnv {
  return {
    DB: db as unknown as D1Database,
    ASSETS: {
      fetch:
        assetsFetch ??
        vi.fn(async () => new Response('<html><body>ok</body></html>', { status: 200, headers: { 'Content-Type': 'text/html' } })),
    } as unknown as Fetcher,
  };
}

function expectSecurityHeaders(res: Response) {
  expect(res.headers.get('Content-Security-Policy')).toBe(CSP_HEADER_VALUE);
  expect(res.headers.get('Content-Security-Policy')).toContain("worker-src 'self' blob:");
  expect(res.headers.get('Strict-Transport-Security')).toBe(
    'max-age=31536000; includeSubDomains; preload',
  );
  expect(res.headers.get('X-Content-Type-Options')).toBe('nosniff');
  expect(res.headers.get('Referrer-Policy')).toBe('strict-origin-when-cross-origin');
  expect(res.headers.get('Permissions-Policy')).toBe(
    'camera=(self), microphone=(), geolocation=(), payment=(), usb=()',
  );
}

function jsonRequest(
  url: string,
  method: string,
  body: unknown,
  headers?: Record<string, string>,
): Request {
  return new Request(url, {
    method,
    headers: {
      'Content-Type': 'application/json',
      ...headers,
    },
    body: JSON.stringify(body),
  });
}

function validGhostPath(count = 12): Array<[number, number, number, number]> {
  return Array.from({ length: count }, (_, i) => [i * 1000, i * 2.5, i * 1.2, 0.25]);
}

describe('XQC 3D AI Arcade Worker & D1 API', () => {
  let db: MockD1Database;
  let assetsFetch: ReturnType<typeof vi.fn>;
  let env: CloudflareEnv;

  beforeEach(() => {
    db = new MockD1Database();
    assetsFetch = vi.fn(
      async () =>
        new Response('<!doctype html><html></html>', {
          status: 200,
          headers: { 'Content-Type': 'text/html; charset=utf-8' },
        }),
    );
    env = createEnv(db, assetsFetch);
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it('returns 200 on /health with all 5 security headers', async () => {
    const res = await app.request('http://127.0.0.1:8787/health', {}, env);
    expect(res.status).toBe(200);
    expectSecurityHeaders(res);
    const data = (await res.json()) as { status: string; db: string; ts: string };
    expect(data.status).toBe('ok');
    expect(data.db).toBe('connected');
    expect(typeof data.ts).toBe('string');
  });

  it('returns 503 on /health when D1 fails without leaking error details', async () => {
    const errSpy = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    db.shouldFail = true;
    const res = await app.request('http://127.0.0.1:8787/health', {}, env);
    expect(res.status).toBe(503);
    expectSecurityHeaders(res);
    const text = await res.text();
    expect(text).not.toContain('SECRET_DB_CONNECTION_STRING_LEAK');
    expect(JSON.parse(text)).toMatchObject({ status: 'degraded', db: 'disconnected' });
    expect(errSpy).toHaveBeenCalledTimes(1);
  });

  it('blocks exposed files and traversal paths with 404 before ASSETS.fetch', async () => {
    // Raw unnormalized URLs (WHATWG Request constructor collapses .., %2e%2e, and \\)
    const rawOnlyBlocked = [
      'http://127.0.0.1:8787/../package.json',
      'http://127.0.0.1:8787/foo\\bar',
      'http://127.0.0.1:8787/assets/%2e%2e/secret',
      'http://127.0.0.1:8787/%2e%2E/foo',
    ];
    for (const rawUrl of rawOnlyBlocked) {
      expect(isBlockedPath(rawUrl), `isBlockedPath should block ${rawUrl}`).toBe(true);
      const req = new Request('http://127.0.0.1:8787/placeholder');
      Object.defineProperty(req, 'url', { value: rawUrl });
      const res = await app.fetch(req, env);
      expect(res.status, `Expected 404 for raw ${rawUrl}`).toBe(404);
      expectSecurityHeaders(res);
      expect(await res.json()).toEqual({ error: 'Not found' });
    }

    const blockedUrls = [
      'http://127.0.0.1:8787/%2e%2e/wrangler.jsonc',
      'http://127.0.0.1:8787/%252e%252e/secret',
      'http://127.0.0.1:8787/foo%5cbar',
      'http://127.0.0.1:8787/.env',
      'http://127.0.0.1:8787/.env.local',
      'http://127.0.0.1:8787/.git/config',
      'http://127.0.0.1:8787/migrations/0001_init.sql',
      'http://127.0.0.1:8787/src/worker/index.ts',
      'http://127.0.0.1:8787/tests/worker.test.ts',
      'http://127.0.0.1:8787/docs/spec.md',
      'http://127.0.0.1:8787/node_modules/hono/package.json',
      'http://127.0.0.1:8787/assets/main.js.map',
      'http://127.0.0.1:8787/dump.sql',
      'http://127.0.0.1:8787/local.db',
      'http://127.0.0.1:8787/local.sqlite',
      'http://127.0.0.1:8787/local.sqlite3',
      'http://127.0.0.1:8787/wrangler.toml',
      'http://127.0.0.1:8787/wrangler.jsonc',
      'http://127.0.0.1:8787/file.ts',
      'http://127.0.0.1:8787/App.tsx',
      'http://127.0.0.1:8787/config.bak',
    ];

    for (const url of blockedUrls) {
      const res = await app.request(url, {}, env);
      expect(res.status, `Expected 404 for ${url}`).toBe(404);
      expectSecurityHeaders(res);
      expect(await res.json()).toEqual({ error: 'Not found' });
    }

    expect(assetsFetch).not.toHaveBeenCalled();
  });

  it('forwards normal asset requests to ASSETS.fetch and applies all 5 security headers', async () => {
    const res = await app.request('http://127.0.0.1:8787/index.html', {}, env);
    expect(res.status).toBe(200);
    expect(assetsFetch).toHaveBeenCalledTimes(1);
    expectSecurityHeaders(res);
  });

  it('returns 404 JSON for unknown /api/* routes instead of SPA fallback', async () => {
    const res = await app.request('http://127.0.0.1:8787/api/does-not-exist', {}, env);
    expect(res.status).toBe(404);
    expectSecurityHeaders(res);
    expect(await res.json()).toEqual({ error: 'Not found' });
    expect(assetsFetch).not.toHaveBeenCalled();
  });

  it('completes leaderboard POST & GET round-trips including ?game=all and default slug', async () => {
    const postRes = await app.request(
      jsonRequest('http://127.0.0.1:8787/api/leaderboard', 'POST', {
        game_slug: 'western-rob-run',
        player_handle: 'xQc_Cowboy',
        score: 4200,
        metadata: {
          loadout: 'revolver',
          bagsExtracted: 3,
          deputiesNeutralized: 5,
          timeLeftSec: 45,
        },
      }),
      {},
      env,
    );
    expect(postRes.status).toBe(201);
    expectSecurityHeaders(postRes);
    const created = (await postRes.json()) as { entry: { id: number; score: number; game_slug: string } };
    expect(created.entry.score).toBe(4200);
    expect(created.entry.game_slug).toBe('western-rob-run');

    const getDefault = await app.request('http://127.0.0.1:8787/api/leaderboard', {}, env);
    expect(getDefault.status).toBe(200);
    const defaultData = (await getDefault.json()) as { entries: Array<{ player_handle: string }> };
    expect(defaultData.entries).toHaveLength(1);
    expect(defaultData.entries[0]?.player_handle).toBe('xQc_Cowboy');

    await app.request(
      jsonRequest('http://127.0.0.1:8787/api/leaderboard', 'POST', {
        game_slug: 'pong-master',
        player_handle: 'PaddleKing',
        score: 1200,
        metadata: {
          controlMode: 'keyboard',
          maxRally: 14,
          playerPoints: 11,
          aiPoints: 6,
        },
      }),
      {},
      env,
    );

    const getAll = await app.request('http://127.0.0.1:8787/api/leaderboard?game=all', {}, env);
    expect(getAll.status).toBe(200);
    const allData = (await getAll.json()) as {
      topByGame: Record<string, { score: number; player_handle: string } | null>;
    };
    expect(allData.topByGame['western-rob-run']?.score).toBe(4200);
    expect(allData.topByGame['pong-master']?.player_handle).toBe('PaddleKing');
    expect(allData.topByGame['ridge-rush']).toBeNull();
  });

  it('completes ghosts POST & GET round-trips sorted fastest-first (top 5)', async () => {
    const laps = [32000, 28000, 35000, 24000, 30000, 26000];
    for (let i = 0; i < laps.length; i++) {
      const res = await app.request(
        jsonRequest('http://127.0.0.1:8787/api/ghosts', 'POST', {
          track_id: 'ridge-hairpin',
          player_handle: `Driver_${i}`,
          lap_ms: laps[i],
          path: validGhostPath(12),
        }),
        {},
        env,
      );
      expect(res.status).toBe(201);
    }

    const getRes = await app.request(
      'http://127.0.0.1:8787/api/ghosts?track_id=ridge-hairpin',
      {},
      env,
    );
    expect(getRes.status).toBe(200);
    expectSecurityHeaders(getRes);
    const data = (await getRes.json()) as { ghosts: Array<{ lap_ms: number; path: unknown[] }> };
    expect(data.ghosts).toHaveLength(5);
    expect(data.ghosts.map((g) => g.lap_ms)).toEqual([24000, 26000, 28000, 30000, 32000]);
    expect(data.ghosts[0]?.path).toHaveLength(12);

    const badTrack = await app.request('http://127.0.0.1:8787/api/ghosts?track_id=invalid', {}, env);
    expect(badTrack.status).toBe(400);
  });

  it('completes swarms POST, GET, and PATCH round-trips and returns 404 on unknown id', async () => {
    const createRes = await app.request(
      jsonRequest('http://127.0.0.1:8787/api/swarms', 'POST', {
        title: 'Western Dust Canyon',
        preset: 'megacook',
        idea: 'Build a 3D heist map with instanced cacti and soft shadows',
      }),
      {},
      env,
    );
    expect(createRes.status).toBe(201);
    expectSecurityHeaders(createRes);
    const created = (await createRes.json()) as {
      session: { id: string; status: string; lanes: Array<{ key: string }> };
    };
    expect(created.session.status).toBe('running');
    expect(created.session.lanes).toHaveLength(4);

    const listRes = await app.request('http://127.0.0.1:8787/api/swarms', {}, env);
    expect(listRes.status).toBe(200);
    const listData = (await listRes.json()) as { sessions: Array<{ id: string }> };
    expect(listData.sessions).toHaveLength(1);
    expect(listData.sessions[0]?.id).toBe(created.session.id);

    const patchRes = await app.request(
      jsonRequest(`http://127.0.0.1:8787/api/swarms/${created.session.id}`, 'PATCH', {
        status: 'completed',
      }),
      {},
      env,
    );
    expect(patchRes.status).toBe(200);
    const patched = (await patchRes.json()) as { session: { status: string } };
    expect(patched.session.status).toBe('completed');

    const missingRes = await app.request(
      jsonRequest('http://127.0.0.1:8787/api/swarms/missing-session-id', 'PATCH', {
        status: 'archived',
      }),
      {},
      env,
    );
    expect(missingRes.status).toBe(404);

    const badIdRes = await app.request(
      jsonRequest('http://127.0.0.1:8787/api/swarms/bad', 'PATCH', {
        status: 'archived',
      }),
      {},
      env,
    );
    expect(badIdRes.status).toBe(400);
  });

  it('completes translations POST & GET round-trips using local lexicon', async () => {
    const postRes = await app.request(
      jsonRequest('http://127.0.0.1:8787/api/translations', 'POST', {
        raw_input: 'Make lighting look real with tons of objects and security cam CRT look',
      }),
      {},
      env,
    );
    expect(postRes.status).toBe(201);
    expectSecurityHeaders(postRes);
    const data = (await postRes.json()) as {
      translation: { id: string; tags: string[]; translated_spec: string };
      matchedTerms: Array<{ tag: string }>;
      engine: string;
    };
    expect(data.engine).toBe('local-lexicon');
    expect(data.matchedTerms.length).toBeGreaterThanOrEqual(2);
    expect(data.translation.id).toMatch(
      /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i,
    );

    const getRes = await app.request('http://127.0.0.1:8787/api/translations', {}, env);
    expect(getRes.status).toBe(200);
    const listData = (await getRes.json()) as { translations: Array<{ id: string }> };
    expect(listData.translations).toHaveLength(1);
    expect(listData.translations[0]?.id).toBe(data.translation.id);
  });

  it('rejects spoofed scores, XSS, SQLi, unknown fields, and malformed JSON with 400', async () => {
    // Spoofed score above game max
    const spoofed = await app.request(
      jsonRequest('http://127.0.0.1:8787/api/leaderboard', 'POST', {
        game_slug: 'western-rob-run',
        player_handle: 'Cheater',
        score: 999999,
        metadata: { loadout: 'revolver', bagsExtracted: 1, deputiesNeutralized: 1, timeLeftSec: 10 },
      }),
      {},
      env,
    );
    expect(spoofed.status).toBe(400);
    expectSecurityHeaders(spoofed);

    // XSS handle
    const xss = await app.request(
      jsonRequest('http://127.0.0.1:8787/api/leaderboard', 'POST', {
        game_slug: 'western-rob-run',
        player_handle: '<script>alert(1)</script>',
        score: 100,
        metadata: { loadout: 'revolver', bagsExtracted: 1, deputiesNeutralized: 1, timeLeftSec: 10 },
      }),
      {},
      env,
    );
    expect(xss.status).toBe(400);

    // SQLi handle & query
    const sqliBody = await app.request(
      jsonRequest('http://127.0.0.1:8787/api/ghosts', 'POST', {
        track_id: 'ridge-hairpin',
        player_handle: "' OR 1=1 --",
        lap_ms: 25000,
        path: validGhostPath(12),
      }),
      {},
      env,
    );
    expect(sqliBody.status).toBe(400);

    const sqliQuery = await app.request(
      "http://127.0.0.1:8787/api/leaderboard?game=' OR 1=1 --",
      {},
      env,
    );
    expect(sqliQuery.status).toBe(400);

    // Unknown field rejected by .strict()
    const unknownField = await app.request(
      jsonRequest('http://127.0.0.1:8787/api/translations', 'POST', {
        raw_input: 'Good lighting please',
        admin: true,
      }),
      {},
      env,
    );
    expect(unknownField.status).toBe(400);

    // Malformed JSON
    const badJson = await app.request(
      new Request('http://127.0.0.1:8787/api/translations', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: '{not valid json',
      }),
      {},
      env,
    );
    expect(badJson.status).toBe(400);
    expectSecurityHeaders(badJson);
  });

  it('enforces streaming 8KB and 32KB body limits with 413 even without Content-Length', async () => {
    const oversizedLeaderboard = new ReadableStream<Uint8Array>({
      start(controller) {
        const payload = JSON.stringify({
          game_slug: 'western-rob-run',
          player_handle: 'Tester',
          score: 100,
          pad: 'a'.repeat(9000),
        });
        controller.enqueue(new TextEncoder().encode(payload));
        controller.close();
      },
    });
    const res8k = await app.request(
      new Request('http://127.0.0.1:8787/api/leaderboard', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: oversizedLeaderboard,
        duplex: 'half',
      } as RequestInit),
      {},
      env,
    );
    expect(res8k.status).toBe(413);
    expectSecurityHeaders(res8k);

    const oversizedGhost = new ReadableStream<Uint8Array>({
      start(controller) {
        const payload = JSON.stringify({
          track_id: 'ridge-hairpin',
          player_handle: 'Driver',
          lap_ms: 25000,
          pad: 'b'.repeat(34000),
        });
        controller.enqueue(new TextEncoder().encode(payload));
        controller.close();
      },
    });
    const res32k = await app.request(
      new Request('http://127.0.0.1:8787/api/ghosts', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: oversizedGhost,
        duplex: 'half',
      } as RequestInit),
      {},
      env,
    );
    expect(res32k.status).toBe(413);
    expectSecurityHeaders(res32k);
  });

  it('enforces Origin allowlist (403/204, no wildcard, Vary: Origin) and Content-Type 415', async () => {
    const badOrigin = await app.request(
      'http://127.0.0.1:8787/api/swarms',
      { headers: { Origin: 'https://evil.example.com' } },
      env,
    );
    expect(badOrigin.status).toBe(403);
    expect(badOrigin.headers.get('Vary')).toBe('Origin');
    expect(badOrigin.headers.get('Access-Control-Allow-Origin')).toBeNull();
    expectSecurityHeaders(badOrigin);

    const badPreflight = await app.request(
      'http://127.0.0.1:8787/api/swarms',
      { method: 'OPTIONS', headers: { Origin: 'https://evil.example.com' } },
      env,
    );
    expect(badPreflight.status).toBe(403);
    expectSecurityHeaders(badPreflight);

    const goodOrigin = 'https://xqc-3d-ai-arcade-studio.alshareefsalehalfadel.workers.dev';
    const goodPreflight = await app.request(
      'http://127.0.0.1:8787/api/swarms',
      { method: 'OPTIONS', headers: { Origin: goodOrigin } },
      env,
    );
    expect(goodPreflight.status).toBe(204);
    expect(goodPreflight.headers.get('Access-Control-Allow-Origin')).toBe(goodOrigin);
    expect(goodPreflight.headers.get('Access-Control-Allow-Origin')).not.toBe('*');
    expect(goodPreflight.headers.get('Vary')).toBe('Origin');
    expectSecurityHeaders(goodPreflight);

    const sameOrigin = await app.request(
      'https://custom-preview.example.dev/api/swarms',
      { method: 'OPTIONS', headers: { Origin: 'https://custom-preview.example.dev' } },
      env,
    );
    expect(sameOrigin.status).toBe(204);
    expect(sameOrigin.headers.get('Access-Control-Allow-Origin')).toBe(
      'https://custom-preview.example.dev',
    );

    const badContentType = await app.request(
      new Request('http://127.0.0.1:8787/api/translations', {
        method: 'POST',
        headers: { 'Content-Type': 'text/plain' },
        body: 'hello world',
      }),
      {},
      env,
    );
    expect(badContentType.status).toBe(415);
    expectSecurityHeaders(badContentType);
  });

  it('rate limits at 20 req/min with 429 + Retry-After and ignores spoofed XFF / X-Real-IP', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2027-01-01T12:00:00.000Z'));

    for (let i = 0; i < 20; i++) {
      const res = await app.request(
        jsonRequest(
          'http://127.0.0.1:8787/api/translations',
          'POST',
          { raw_input: 'Good lighting and instanced props' },
          {
            'CF-Connecting-IP': '203.0.113.10',
            'X-Forwarded-For': `198.51.100.${i}`,
            'X-Real-IP': `192.0.2.${i}`,
          },
        ),
        {},
        env,
      );
      expect(res.status, `Request ${i + 1} should succeed`).toBe(201);
    }

    const blocked = await app.request(
      jsonRequest(
        'http://127.0.0.1:8787/api/translations',
        'POST',
        { raw_input: 'Good lighting and instanced props' },
        {
          'CF-Connecting-IP': '203.0.113.10',
          'X-Forwarded-For': '198.51.100.250',
          'X-Real-IP': '192.0.2.250',
        },
      ),
      {},
      env,
    );
    expect(blocked.status).toBe(429);
    const retryAfter = Number(blocked.headers.get('Retry-After'));
    expect(Number.isInteger(retryAfter)).toBe(true);
    expect(retryAfter).toBeGreaterThanOrEqual(1);
    expect(retryAfter).toBeLessThanOrEqual(60);
    expectSecurityHeaders(blocked);

    // Different CF-Connecting-IP is not blocked
    const otherIp = await app.request(
      jsonRequest(
        'http://127.0.0.1:8787/api/translations',
        'POST',
        { raw_input: 'Good lighting and instanced props' },
        { 'CF-Connecting-IP': '203.0.113.99' },
      ),
      {},
      env,
    );
    expect(otherIp.status).toBe(201);

    // Verify stored bucket keys are 40-char SHA-256 hex prefixes, never raw IPs
    for (const key of db.rateLimits.keys()) {
      expect(key).toMatch(/^[0-9a-f]{40}$/);
      expect(key).not.toContain('203.0.113');
    }

    // Advance clock by 60 seconds -> window resets
    vi.setSystemTime(new Date('2027-01-01T12:01:00.000Z'));
    const afterReset = await app.request(
      jsonRequest(
        'http://127.0.0.1:8787/api/translations',
        'POST',
        { raw_input: 'Good lighting and instanced props' },
        { 'CF-Connecting-IP': '203.0.113.10' },
      ),
      {},
      env,
    );
    expect(afterReset.status).toBe(201);
  });

  it('logs structured JSON and returns generic 500 on unhandled errors', async () => {
    const errSpy = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    db.shouldFail = true;

    const res = await app.request('http://127.0.0.1:8787/api/leaderboard', {}, env);
    expect(res.status).toBe(500);
    expectSecurityHeaders(res);
    const bodyText = await res.text();
    expect(bodyText).not.toContain('SECRET_DB_CONNECTION_STRING_LEAK');
    expect(JSON.parse(bodyText)).toEqual({ error: 'Internal server error' });

    expect(errSpy).toHaveBeenCalledTimes(1);
    const logArg = String(errSpy.mock.calls[0]?.[0] ?? '');
    const parsedLog = JSON.parse(logArg) as {
      event: string;
      path: string;
      method: string;
      message: string;
    };
    expect(parsedLog.event).toBe('worker_error');
    expect(parsedLog.path).toBe('/api/leaderboard');
    expect(parsedLog.method).toBe('GET');
    expect(parsedLog.message).toBe('SECRET_DB_CONNECTION_STRING_LEAK');
  });
});
