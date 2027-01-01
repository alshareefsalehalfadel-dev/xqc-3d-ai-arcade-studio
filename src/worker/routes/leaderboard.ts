import { Hono } from 'hono';
import type { GameSlug, LeaderboardEntry } from '../../shared/types.ts';
import {
  GAME_SLUGS,
  MAX_SCORE_BY_GAME,
  gameSlugSchema,
  leaderboardSubmitSchema,
} from '../../shared/validation.ts';
import { readSafeJsonBody } from '../middleware/originGuard.ts';
import { rateLimit } from '../middleware/rateLimit.ts';

interface LeaderboardRow {
  id: number;
  game_slug: GameSlug;
  player_handle: string;
  score: number;
  metadata_json: string;
  created_at: string;
}

const MAX_LEADERBOARD_BYTES = 8192;
const MAX_METADATA_JSON_LEN = 2048;

function parseMetadata(raw: string): Record<string, unknown> {
  try {
    const parsed: unknown = JSON.parse(raw);
    if (parsed !== null && typeof parsed === 'object' && !Array.isArray(parsed)) {
      return parsed as Record<string, unknown>;
    }
  } catch {
    // fallback below
  }
  return {};
}

function toEntry(row: LeaderboardRow): LeaderboardEntry {
  return {
    id: row.id,
    game_slug: row.game_slug,
    player_handle: row.player_handle,
    score: row.score,
    metadata: parseMetadata(row.metadata_json),
    created_at: row.created_at,
  };
}

export const leaderboardRoute = new Hono<{ Bindings: CloudflareEnv }>();

leaderboardRoute.get('/', async (c) => {
  const gameParam = (c.req.query('game') ?? 'western-rob-run').trim();

  if (gameParam === 'all') {
    const results = await Promise.all(
      GAME_SLUGS.map(async (slug) => {
        const res = await c.env.DB.prepare(
          `SELECT id, game_slug, player_handle, score, metadata_json, created_at
           FROM leaderboard_scores
           WHERE game_slug = ?1
           ORDER BY score DESC, created_at ASC
           LIMIT 1`,
        )
          .bind(slug)
          .all<LeaderboardRow>();
        const first = (res.results ?? [])[0];
        return [slug, first ? toEntry(first) : null] as const;
      }),
    );

    const topByGame = Object.fromEntries(results) as Record<GameSlug, LeaderboardEntry | null>;
    return c.json({ topByGame }, 200);
  }

  const slugParsed = gameSlugSchema.safeParse(gameParam);
  if (!slugParsed.success) {
    return c.json({ error: 'Invalid game slug' }, 400);
  }

  const res = await c.env.DB.prepare(
    `SELECT id, game_slug, player_handle, score, metadata_json, created_at
     FROM leaderboard_scores
     WHERE game_slug = ?1
     ORDER BY score DESC, created_at ASC
     LIMIT 25`,
  )
    .bind(slugParsed.data)
    .all<LeaderboardRow>();

  return c.json({ entries: (res.results ?? []).map(toEntry) }, 200);
});

leaderboardRoute.post('/', rateLimit('leaderboard:post'), async (c) => {
  const bodyResult = await readSafeJsonBody(c.req.raw, MAX_LEADERBOARD_BYTES);
  if (!bodyResult.ok) {
    return c.json({ error: bodyResult.error }, bodyResult.status);
  }

  const parsed = leaderboardSubmitSchema.safeParse(bodyResult.data);
  if (!parsed.success) {
    return c.json(
      {
        error: 'Invalid leaderboard submission',
        issues: parsed.error.issues.map((issue) => ({
          path: issue.path.join('.'),
          message: issue.message,
        })),
      },
      400,
    );
  }

  const input = parsed.data;
  if (input.score > MAX_SCORE_BY_GAME[input.game_slug]) {
    return c.json({ error: 'Score exceeds allowed maximum for this game' }, 400);
  }

  const metadataJson = JSON.stringify(input.metadata);
  if (metadataJson.length > MAX_METADATA_JSON_LEN) {
    return c.json({ error: 'Metadata exceeds maximum size' }, 400);
  }

  const inserted = await c.env.DB.prepare(
    `INSERT INTO leaderboard_scores (game_slug, player_handle, score, metadata_json)
     VALUES (?1, ?2, ?3, ?4)
     RETURNING id, game_slug, player_handle, score, metadata_json, created_at`,
  )
    .bind(input.game_slug, input.player_handle, input.score, metadataJson)
    .first<LeaderboardRow>();

  if (!inserted) {
    throw new Error('Failed to insert leaderboard score');
  }

  return c.json({ entry: toEntry(inserted) }, 201);
});
