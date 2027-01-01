export type GameSlug =
  | 'western-rob-run'
  | 'pong-master'
  | 'hank-cctv'
  | 'asmon-td'
  | 'ridge-rush';

export type TrackId = 'ridge-hairpin' | 'canyon-switchback';

export type QualityTier = 'high' | 'balanced';

export type SwarmPreset = 'swarm' | 'zerg' | 'megacook';

export type SwarmStatus = 'queued' | 'running' | 'completed' | 'archived';

export type SwarmLaneKey = 'world' | 'gameplay' | 'shaders' | 'qa';

export type SwarmTaskStatus = 'todo' | 'active' | 'done';

export interface WesternRobRunMetadata {
  loadout: 'revolver' | 'shotgun' | 'repeater';
  bagsExtracted: number;
  deputiesNeutralized: number;
  timeLeftSec: number;
}

export interface PongMasterMetadata {
  controlMode: 'webcam' | 'mouse' | 'keyboard' | 'touch';
  maxRally: number;
  playerPoints: number;
  aiPoints: number;
}

export interface HankCctvMetadata {
  survivedTo6AM: boolean;
  hourReached: number;
  anomaliesCleared: number;
  powerLeftPct: number;
}

export interface AsmonTdMetadata {
  waveReached: number;
  towersBuilt: number;
  bossesDefeated: number;
  livesLeft: number;
}

export interface RidgeRushMetadata {
  trackId: TrackId;
  bestLapMs: number;
  totalMs: number;
  maxDriftBoosts: number;
}

export interface LeaderboardEntry {
  id: number;
  game_slug: GameSlug;
  player_handle: string;
  score: number;
  metadata: Record<string, unknown>;
  created_at: string;
}

/** 3D ghost sample: [t_ms, x, z, yaw_rad] */
export type GhostPoint = [t_ms: number, x: number, z: number, angle: number];

export interface GhostRun {
  id: number;
  track_id: TrackId;
  player_handle: string;
  lap_ms: number;
  path: GhostPoint[];
  created_at: string;
}

export interface SwarmTask {
  id: string;
  title: string;
  owner: string;
  status: SwarmTaskStatus;
  estimateMin: number;
}

export interface SwarmLane {
  key: SwarmLaneKey;
  label: string;
  agentRole: string;
  tasks: SwarmTask[];
}

export interface SwarmSession {
  id: string;
  title: string;
  preset: SwarmPreset;
  lanes: SwarmLane[];
  status: SwarmStatus;
  created_at: string;
}

export interface MatchedTerm {
  casual: string;
  technical: string;
  tag: string;
  explanation: string;
}

export interface TranslationResult {
  rawInput: string;
  translatedSpec: string;
  tags: string[];
  matchedTerms: MatchedTerm[];
  engine: 'local-lexicon' | 'workers-ai';
}

export interface PromptTranslationRecord {
  id: string;
  raw_input: string;
  translated_spec: string;
  tags: string[];
  created_at: string;
}
