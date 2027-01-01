import { describe, it, expect } from 'vitest';
import {
  leaderboardSubmitSchema,
  ghostSubmitSchema,
  swarmCreateSchema,
  swarmUpdateSchema,
  translationCreateSchema,
} from '../src/shared/validation.ts';
import { translatePrompt } from '../src/shared/translator.ts';
import { generateSwarmSession } from '../src/shared/swarmEngine.ts';

describe('3D arcade validation schemas', () => {
  it('accepts valid 3D leaderboard payloads and blocks spoofed scores', () => {
    expect(
      leaderboardSubmitSchema.safeParse({
        game_slug: 'western-rob-run',
        player_handle: 'xqc_3d',
        score: 14200,
        metadata: { loadout: 'shotgun', bagsExtracted: 5, deputiesNeutralized: 4, timeLeftSec: 28 },
      }).success,
    ).toBe(true);

    expect(
      leaderboardSubmitSchema.safeParse({
        game_slug: 'asmon-td',
        player_handle: 'hacker',
        score: 9999999,
        metadata: { waveReached: 10, towersBuilt: 5, bossesDefeated: 2, livesLeft: 18 },
      }).success,
    ).toBe(false);
  });

  it('rejects XSS, SQLi, and unknown fields', () => {
    expect(
      leaderboardSubmitSchema.safeParse({
        game_slug: 'pong-master',
        player_handle: '<script>x</script>',
        score: 100,
        metadata: { controlMode: 'mouse', maxRally: 4, playerPoints: 2, aiPoints: 1 },
      }).success,
    ).toBe(false);

    expect(
      leaderboardSubmitSchema.safeParse({
        game_slug: 'pong-master',
        player_handle: 'valid_user',
        score: 100,
        role: 'admin',
        metadata: { controlMode: 'mouse', maxRally: 4, playerPoints: 2, aiPoints: 1 },
      }).success,
    ).toBe(false);
  });

  it('validates 3D ghost telemetry bounds', () => {
    const validPath = Array.from({ length: 14 }, (_, i) => [i * 1000, i * 2, i * 3, 0.25]);
    expect(
      ghostSubmitSchema.safeParse({
        track_id: 'ridge-hairpin',
        player_handle: 'apex_3d',
        lap_ms: 26500,
        path: validPath,
      }).success,
    ).toBe(true);

    expect(
      ghostSubmitSchema.safeParse({
        track_id: 'ridge-hairpin',
        player_handle: 'apex_3d',
        lap_ms: 1500,
        path: validPath,
      }).success,
    ).toBe(false);
  });

  it('validates swarm and translation schemas strictly', () => {
    expect(
      swarmCreateSchema.safeParse({
        title: 'Canyon Drift Lab',
        preset: 'megacook',
        idea: 'Full 3D ridge circuit with InstancedMesh sparks and D1 ghost kart.',
      }).success,
    ).toBe(true);
    expect(swarmUpdateSchema.safeParse({ status: 'broken' }).success).toBe(false);
    expect(translationCreateSchema.safeParse({ raw_input: 'a' }).success).toBe(false);
  });
});

describe('3D casual-to-technical prompt translator', () => {
  it('maps casual phrasing to real 3D graphics & gameplay terms', () => {
    const out = translatePrompt(
      'make lighting look real with shiny metal surfaces, tons of trees fast 3D, click in 3D, live security cam CRT, coyote jump and hitstop',
    );
    expect(out.tags).toContain('global-illumination');
    expect(out.tags).toContain('pbr-roughness-metalness');
    expect(out.tags).toContain('instanced-mesh');
    expect(out.tags).toContain('raycasting');
    expect(out.tags).toContain('webgl-render-target');
    expect(out.tags).toContain('coyote-time');
    expect(out.tags).toContain('hitstop');
    expect(out.translatedSpec).toContain('WebGLRenderTarget');
    expect(out.translatedSpec).toContain('InstancedMesh');
  });
});

describe('3D swarm engine generator', () => {
  it('creates 4 specialist 3D lanes across presets', () => {
    for (const preset of ['swarm', 'zerg', 'megacook'] as const) {
      const s = generateSwarmSession({
        title: 'Hank 3D Wing',
        preset,
        idea: 'Sterile fluorescent 3D office CCTV feeds with blast doors.',
      });
      expect(s.lanes.map((l) => l.key)).toEqual(['world', 'gameplay', 'shaders', 'qa']);
      expect(s.lanes.every((l) => l.tasks.length >= (preset === 'megacook' ? 3 : 2))).toBe(true);
    }
  });
});
