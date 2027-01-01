import type {
  GameSlug,
  GhostPoint,
  GhostRun,
  QualityTier,
  TrackId,
} from '../../shared/types.ts';
import { MAX_SCORE_BY_GAME } from '../../shared/validation.ts';

export interface GameComponentProps<M = Record<string, unknown>> {
  quality: QualityTier;
  muted: boolean;
  onRunComplete: (score: number, metadata: M) => void;
  onScoreChange?: (score: number) => void;
  onFpsChange?: (fps: number) => void;
  bestGhost?: GhostRun | null;
  onGhostComplete?: (trackId: TrackId, lapMs: number, path: GhostPoint[]) => void;
}

export interface GameDefinition {
  slug: GameSlug;
  title: string;
  shortTitle: string;
  genre: string;
  tagline: string;
  accentHex: string;
  controlsHint: string;
  instructions: string;
  maxScore: number;
  scoreUnit: string;
  targetFps: number;
  hasGhosts?: boolean;
  hasWebcam?: boolean;
}

export const GAME_REGISTRY: readonly GameDefinition[] = [
  {
    slug: 'western-rob-run',
    title: 'Western Rob Run',
    shortTitle: 'Rob Run',
    genre: '3D Heist FPS',
    tagline: 'Raid the sandstone bank vault, dodge deputy sight cones, and extract gold before sunset.',
    accentHex: '#c98a3f',
    controlsHint: 'WASD move · Drag/Q/E aim · Click/Space fire · R restart',
    instructions:
      'Use WASD or Arrow Up/Down to move, mouse drag or Q/E (Left/Right) to aim, and Click/Space to fire. Grab golden loot bags from the bank vault and saloon porches, avoid deputy sight cones, and deliver them to the green extraction wagon before 90 seconds expire.',
    maxScore: MAX_SCORE_BY_GAME['western-rob-run'],
    scoreUnit: 'pts',
    targetFps: 60,
  },
  {
    slug: 'pong-master',
    title: 'Pong Master 3D',
    shortTitle: 'Pong 3D',
    genre: 'Table Sports',
    tagline: 'First-person spin physics table tennis with optional local-only webcam motion tracking.',
    accentHex: '#3f84b5',
    controlsHint: 'Mouse/Touch drag · A/D or Arrows · Optional local webcam',
    instructions:
      'First to 7 points wins. Steer your paddle with mouse/touch drag, A/D or Left/Right keys, or opt into local-only webcam motion tracking (processed in-browser with zero upload). Fast lateral swings impart Magnus spin that curves the ball in 3D.',
    maxScore: MAX_SCORE_BY_GAME['pong-master'],
    scoreUnit: 'pts',
    targetFps: 60,
    hasWebcam: true,
  },
  {
    slug: 'hank-cctv',
    title: 'Hank CCTV Watch',
    shortTitle: 'Hank CCTV',
    genre: 'Surveillance Survival',
    tagline: 'Monitor sector cameras, purge anomalies, and seal blast doors until 6 AM.',
    accentHex: '#b85c4a',
    controlsHint: '1-4 camera switch · Click purge · Door lock toggle',
    instructions:
      'Cycle between 4 surveillance cameras (1–4) to inspect hallways for shifting anomalies. Trigger Purge when an anomaly appears and lock security doors conservatively to conserve backup power until 6 AM.',
    maxScore: MAX_SCORE_BY_GAME['hank-cctv'],
    scoreUnit: 'pts',
    targetFps: 60,
  },
  {
    slug: 'asmon-td',
    title: 'Asmon Canyon TD',
    shortTitle: 'Canyon TD',
    genre: 'Voxel Tower Defense',
    tagline: 'Build layered canyon turrets and hold the choke point against armored boss waves.',
    accentHex: '#6f9c5f',
    controlsHint: 'Click build pad · Select turret tier · Launch wave',
    instructions:
      'Select a turret type and click open canyon build pads along the terraced ledges. Balance fast-fire, splash, and long-range towers to stop escalating waves and armored bosses before they breach the exit.',
    maxScore: MAX_SCORE_BY_GAME['asmon-td'],
    scoreUnit: 'pts',
    targetFps: 60,
  },
  {
    slug: 'ridge-rush',
    title: 'Ridge Rush 3D',
    shortTitle: 'Ridge Rush',
    genre: 'Drift Time Trial',
    tagline: 'Chain alpine apex drifts, chase stored D1 ghost laps, and trigger boost exits.',
    accentHex: '#c26b36',
    controlsHint: 'WASD/Arrows drive · Shift/Space drift boost · R reset',
    instructions:
      'Drive with WASD or Arrow keys and hold Shift/Space around hairpin turns to build drift charge and release exit boosts. Complete 3 laps while chasing stored ghost runs from the D1 leaderboard.',
    maxScore: MAX_SCORE_BY_GAME['ridge-rush'],
    scoreUnit: 'pts',
    targetFps: 60,
    hasGhosts: true,
  },
] as const;

const GAME_MAP = new Map<GameSlug, GameDefinition>(
  GAME_REGISTRY.map((spec) => [spec.slug, spec]),
);

export function getGameSpec(slug: GameSlug): GameDefinition {
  const found = GAME_MAP.get(slug);
  if (!found) {
    throw new Error(`Unknown game slug: ${slug}`);
  }
  return found;
}
