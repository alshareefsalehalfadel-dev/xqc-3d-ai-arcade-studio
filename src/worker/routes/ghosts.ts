import { Hono } from 'hono';
import type { GhostPoint, GhostRun, TrackId } from '../../shared/types.ts';
import { ghostSubmitSchema, trackIdSchema } from '../../shared/validation.ts';
import { readSafeJsonBody } from '../middleware/originGuard.ts';
import { rateLimit } from '../middleware/rateLimit.ts';

interface GhostRow {
  id: number;
  track_id: TrackId;
  player_handle: string;
  lap_ms: number;
  path_json: string;
  created_at: string;
}

const MAX_GHOST_BYTES = 32768;
const MAX_PATH_JSON_LEN = 28000;

function parsePath(raw: string): GhostPoint[] {
  try {
    const parsed: unknown = JSON.parse(raw);
    if (Array.isArray(parsed)) {
      return parsed as GhostPoint[];
    }
  } catch {
    // fallback below
  }
  return [];
}

function toGhostRun(row: GhostRow): GhostRun {
  return {
    id: row.id,
    track_id: row.track_id,
    player_handle: row.player_handle,
    lap_ms: row.lap_ms,
    path: parsePath(row.path_json),
    created_at: row.created_at,
  };
}

export const ghostsRoute = new Hono<{ Bindings: CloudflareEnv }>();

ghostsRoute.get('/', async (c) => {
  const trackParam = (c.req.query('track_id') ?? '').trim();
  const trackParsed = trackIdSchema.safeParse(trackParam);
  if (!trackParsed.success) {
    return c.json({ error: 'Invalid track_id' }, 400);
  }

  const res = await c.env.DB.prepare(
    `SELECT id, track_id, player_handle, lap_ms, path_json, created_at
     FROM ghost_runs
     WHERE track_id = ?1
     ORDER BY lap_ms ASC, created_at ASC
     LIMIT 5`,
  )
    .bind(trackParsed.data)
    .all<GhostRow>();

  return c.json({ ghosts: (res.results ?? []).map(toGhostRun) }, 200);
});

ghostsRoute.post('/', rateLimit('ghosts:post'), async (c) => {
  const bodyResult = await readSafeJsonBody(c.req.raw, MAX_GHOST_BYTES);
  if (!bodyResult.ok) {
    return c.json({ error: bodyResult.error }, bodyResult.status);
  }

  const parsed = ghostSubmitSchema.safeParse(bodyResult.data);
  if (!parsed.success) {
    return c.json(
      {
        error: 'Invalid ghost submission',
        issues: parsed.error.issues.map((issue) => ({
          path: issue.path.join('.'),
          message: issue.message,
        })),
      },
      400,
    );
  }

  const input = parsed.data;
  const pathJson = JSON.stringify(input.path);
  if (pathJson.length > MAX_PATH_JSON_LEN) {
    return c.json({ error: 'Ghost path exceeds maximum size' }, 400);
  }

  const inserted = await c.env.DB.prepare(
    `INSERT INTO ghost_runs (track_id, player_handle, lap_ms, path_json)
     VALUES (?1, ?2, ?3, ?4)
     RETURNING id, track_id, player_handle, lap_ms, path_json, created_at`,
  )
    .bind(input.track_id, input.player_handle, input.lap_ms, pathJson)
    .first<GhostRow>();

  if (!inserted) {
    throw new Error('Failed to insert ghost run');
  }

  return c.json({ ghost: toGhostRun(inserted) }, 201);
});
