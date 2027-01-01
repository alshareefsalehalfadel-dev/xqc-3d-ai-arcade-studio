import type { SwarmLane, SwarmPreset, SwarmSession, SwarmTask } from './types.ts';

function makeId(prefix: string): string {
  const bytes = new Uint8Array(6);
  crypto.getRandomValues(bytes);
  return `${prefix}-${Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('')}`;
}

function summarize(idea: string): string {
  const clean = idea.replace(/\s+/g, ' ').trim();
  return clean.length > 52 ? `${clean.slice(0, 49)}...` : clean;
}

function task(
  id: string,
  title: string,
  owner: string,
  estimateMin: number,
  status: SwarmTask['status'] = 'todo',
): SwarmTask {
  return { id, title, owner, status, estimateMin };
}

export function generateSwarmSession(input: {
  title: string;
  preset: SwarmPreset;
  idea: string;
}): SwarmSession {
  const focus = summarize(input.idea);
  const deep = input.preset === 'megacook';
  const mult = input.preset === 'zerg' ? 0.65 : deep ? 1.25 : 1;
  const est = (n: number) => Math.max(5, Math.round(n * mult));

  const worldTasks: SwarmTask[] = [
    task('w-1', `Block out procedural 3D terrain & sightlines for "${focus}"`, 'World-Architect', est(20), 'active'),
    task('w-2', 'Batch repeated props/voxels via THREE.InstancedMesh with tight bounds', 'Env-Agent', est(16), 'todo'),
  ];
  if (deep) worldTasks.push(task('w-3', 'Add alternate canyon/room layout & frustum culling audit', 'World-Architect', est(22), 'todo'));

  const gameplayTasks: SwarmTask[] = [
    task('g-1', 'Implement fixed-timestep loop (dt <= 0.05s) & X/Z AABB collision', 'Physics-Lead', est(24), 'active'),
    task('g-2', 'Wire Three.js Raycaster picking, keyboard/mouse/touch parity & R reset', 'Input-Agent', est(16), 'todo'),
  ];
  if (deep) gameplayTasks.push(task('g-3', 'Tune coyote time/hitstop, FSM AI cones & D1 score sanity bounds', 'Systems-Agent', est(20), 'todo'));

  const shaderTasks: SwarmTask[] = [
    task('s-1', 'Generate procedural PBR CanvasTextures (albedo, roughness, bump)', 'Shader-Agent', est(18), 'todo'),
    task('s-2', 'Configure Hemisphere + PCFSoftShadowMap key light & ACESFilmic tone map', 'Lighting-Agent', est(14), 'todo'),
  ];
  if (deep) shaderTasks.push(task('s-3', 'Build WebGLRenderTarget post-pass & High/Balanced DPR scaler', 'Pipeline-Agent', est(20), 'todo'));

  const qaTasks: SwarmTask[] = [
    task('q-1', 'Audit Engine3D GPU disposal (geometries, materials, textures, RT)', 'Perf-Auditor', est(14), 'todo'),
    task('q-2', 'Run Playwright WebGL2 desktop/mobile QA (non-blank frames, 0 errors)', 'QA-Runner', est(18), 'todo'),
  ];
  if (deep) qaTasks.push(task('q-3', 'Run Semgrep, Gitleaks, npm audit & rate-limit burst replay', 'Red-Team', est(20), 'todo'));

  const lanes: SwarmLane[] = [
    { key: 'world', label: '3D World / Map', agentRole: 'Environment Architect', tasks: worldTasks },
    { key: 'gameplay', label: 'Physics / Gameplay', agentRole: 'Simulation Engineer', tasks: gameplayTasks },
    { key: 'shaders', label: 'Shaders / Lighting', agentRole: 'Graphics Engineer', tasks: shaderTasks },
    { key: 'qa', label: 'QA & Disposal', agentRole: 'Verifier & Red Team', tasks: qaTasks },
  ];

  return {
    id: makeId(input.preset),
    title: input.title.trim(),
    preset: input.preset,
    lanes,
    status: 'running',
    created_at: new Date().toISOString(),
  };
}
