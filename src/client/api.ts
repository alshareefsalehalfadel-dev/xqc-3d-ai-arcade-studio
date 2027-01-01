import type {
  GameSlug,
  GhostPoint,
  GhostRun,
  LeaderboardEntry,
  MatchedTerm,
  PromptTranslationRecord,
  SwarmLane,
  SwarmPreset,
  SwarmSession,
  SwarmStatus,
  TrackId,
} from '../shared/types.ts';

async function readJson<T>(res: Response): Promise<T> {
  const data = (await res.json().catch(() => ({}))) as T & { error?: string };
  if (!res.ok) {
    throw new Error(data.error ?? `Request failed (${res.status})`);
  }
  return data;
}

export async function fetchHealth(): Promise<{ status: string; db: string }> {
  return readJson(await fetch('/health'));
}

export async function fetchAllTopScores(): Promise<Record<GameSlug, LeaderboardEntry | null>> {
  const data = await readJson<{ topByGame: Record<GameSlug, LeaderboardEntry | null> }>(
    await fetch('/api/leaderboard?game=all'),
  );
  return data.topByGame;
}

export async function fetchLeaderboard(game: GameSlug): Promise<LeaderboardEntry[]> {
  const data = await readJson<{ entries: LeaderboardEntry[] }>(
    await fetch(`/api/leaderboard?game=${encodeURIComponent(game)}`),
  );
  return data.entries;
}

export async function submitLeaderboardScore(input: {
  game_slug: GameSlug;
  player_handle: string;
  score: number;
  metadata: Record<string, unknown>;
}): Promise<LeaderboardEntry> {
  const data = await readJson<{ entry: LeaderboardEntry }>(
    await fetch('/api/leaderboard', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(input),
    }),
  );
  return data.entry;
}

export async function fetchGhosts(trackId: TrackId): Promise<GhostRun[]> {
  const data = await readJson<{ ghosts: GhostRun[] }>(
    await fetch(`/api/ghosts?track_id=${encodeURIComponent(trackId)}`),
  );
  return data.ghosts;
}

export async function submitGhostRun(input: {
  track_id: TrackId;
  player_handle: string;
  lap_ms: number;
  path: GhostPoint[];
}): Promise<GhostRun> {
  const data = await readJson<{ ghost: GhostRun }>(
    await fetch('/api/ghosts', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(input),
    }),
  );
  return data.ghost;
}

export async function fetchSwarms(): Promise<SwarmSession[]> {
  const data = await readJson<{ sessions: SwarmSession[] }>(await fetch('/api/swarms'));
  return data.sessions;
}

export async function createSwarmSession(input: {
  title: string;
  preset: SwarmPreset;
  idea: string;
}): Promise<SwarmSession> {
  const data = await readJson<{ session: SwarmSession }>(
    await fetch('/api/swarms', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(input),
    }),
  );
  return data.session;
}

export async function updateSwarmSession(
  id: string,
  patch: { status?: SwarmStatus; lanes?: SwarmLane[] },
): Promise<SwarmSession> {
  const data = await readJson<{ session: SwarmSession }>(
    await fetch(`/api/swarms/${encodeURIComponent(id)}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(patch),
    }),
  );
  return data.session;
}

export async function fetchTranslations(): Promise<PromptTranslationRecord[]> {
  const data = await readJson<{ translations: PromptTranslationRecord[] }>(
    await fetch('/api/translations'),
  );
  return data.translations;
}

export async function createTranslation(rawInput: string): Promise<{
  translation: PromptTranslationRecord;
  matchedTerms: MatchedTerm[];
  engine: string;
}> {
  return readJson(
    await fetch('/api/translations', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ raw_input: rawInput }),
    }),
  );
}
