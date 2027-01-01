import { Hono } from 'hono';
import { generateSwarmSession } from '../../shared/swarmEngine.ts';
import type { SwarmLane, SwarmPreset, SwarmSession, SwarmStatus } from '../../shared/types.ts';
import {
  swarmCreateSchema,
  swarmIdSchema,
  swarmUpdateSchema,
} from '../../shared/validation.ts';
import { readSafeJsonBody } from '../middleware/originGuard.ts';
import { rateLimit } from '../middleware/rateLimit.ts';

interface SwarmRow {
  id: string;
  title: string;
  preset: SwarmPreset;
  lanes_json: string;
  status: SwarmStatus;
  created_at: string;
}

const MAX_SWARM_BYTES = 8192;
const MAX_LANES_JSON_LEN = 16384;

function parseLanes(raw: string): SwarmLane[] {
  try {
    const parsed: unknown = JSON.parse(raw);
    if (Array.isArray(parsed)) {
      return parsed as SwarmLane[];
    }
  } catch {
    // fallback below
  }
  return [];
}

function toSession(row: SwarmRow): SwarmSession {
  return {
    id: row.id,
    title: row.title,
    preset: row.preset,
    lanes: parseLanes(row.lanes_json),
    status: row.status,
    created_at: row.created_at,
  };
}

export const swarmsRoute = new Hono<{ Bindings: CloudflareEnv }>();

swarmsRoute.get('/', async (c) => {
  const res = await c.env.DB.prepare(
    `SELECT id, title, preset, lanes_json, status, created_at
     FROM swarm_sessions
     ORDER BY created_at DESC
     LIMIT 20`,
  ).all<SwarmRow>();

  return c.json({ sessions: (res.results ?? []).map(toSession) }, 200);
});

swarmsRoute.post('/', rateLimit('swarms:post'), async (c) => {
  const bodyResult = await readSafeJsonBody(c.req.raw, MAX_SWARM_BYTES);
  if (!bodyResult.ok) {
    return c.json({ error: bodyResult.error }, bodyResult.status);
  }

  const parsed = swarmCreateSchema.safeParse(bodyResult.data);
  if (!parsed.success) {
    return c.json(
      {
        error: 'Invalid swarm session payload',
        issues: parsed.error.issues.map((issue) => ({
          path: issue.path.join('.'),
          message: issue.message,
        })),
      },
      400,
    );
  }

  const generated = generateSwarmSession(parsed.data);
  const lanesJson = JSON.stringify(generated.lanes);
  if (lanesJson.length > MAX_LANES_JSON_LEN) {
    return c.json({ error: 'Swarm lanes exceed maximum size' }, 400);
  }

  const inserted = await c.env.DB.prepare(
    `INSERT INTO swarm_sessions (id, title, preset, lanes_json, status, created_at)
     VALUES (?1, ?2, ?3, ?4, ?5, ?6)
     RETURNING id, title, preset, lanes_json, status, created_at`,
  )
    .bind(
      generated.id,
      generated.title,
      generated.preset,
      lanesJson,
      generated.status,
      generated.created_at,
    )
    .first<SwarmRow>();

  if (!inserted) {
    throw new Error('Failed to insert swarm session');
  }

  return c.json({ session: toSession(inserted) }, 201);
});

swarmsRoute.patch('/:id', rateLimit('swarms:patch'), async (c) => {
  const idParsed = swarmIdSchema.safeParse(c.req.param('id'));
  if (!idParsed.success) {
    return c.json({ error: 'Invalid swarm session id' }, 400);
  }

  const bodyResult = await readSafeJsonBody(c.req.raw, MAX_SWARM_BYTES);
  if (!bodyResult.ok) {
    return c.json({ error: bodyResult.error }, bodyResult.status);
  }

  const parsed = swarmUpdateSchema.safeParse(bodyResult.data);
  if (!parsed.success) {
    return c.json(
      {
        error: 'Invalid swarm update payload',
        issues: parsed.error.issues.map((issue) => ({
          path: issue.path.join('.'),
          message: issue.message,
        })),
      },
      400,
    );
  }

  const id = idParsed.data;
  const { status, lanes } = parsed.data;
  let updated: SwarmRow | null = null;

  if (status !== undefined && lanes !== undefined) {
    const lanesJson = JSON.stringify(lanes);
    if (lanesJson.length > MAX_LANES_JSON_LEN) {
      return c.json({ error: 'Swarm lanes exceed maximum size' }, 400);
    }
    updated = await c.env.DB.prepare(
      `UPDATE swarm_sessions
       SET status = ?1, lanes_json = ?2
       WHERE id = ?3
       RETURNING id, title, preset, lanes_json, status, created_at`,
    )
      .bind(status, lanesJson, id)
      .first<SwarmRow>();
  } else if (status !== undefined) {
    updated = await c.env.DB.prepare(
      `UPDATE swarm_sessions
       SET status = ?1
       WHERE id = ?2
       RETURNING id, title, preset, lanes_json, status, created_at`,
    )
      .bind(status, id)
      .first<SwarmRow>();
  } else if (lanes !== undefined) {
    const lanesJson = JSON.stringify(lanes);
    if (lanesJson.length > MAX_LANES_JSON_LEN) {
      return c.json({ error: 'Swarm lanes exceed maximum size' }, 400);
    }
    updated = await c.env.DB.prepare(
      `UPDATE swarm_sessions
       SET lanes_json = ?1
       WHERE id = ?2
       RETURNING id, title, preset, lanes_json, status, created_at`,
    )
      .bind(lanesJson, id)
      .first<SwarmRow>();
  }

  if (!updated) {
    return c.json({ error: 'Swarm session not found' }, 404);
  }

  return c.json({ session: toSession(updated) }, 200);
});
