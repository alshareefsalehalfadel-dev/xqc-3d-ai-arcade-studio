import type { MatchedTerm, TranslationResult } from './types.ts';

interface LexiconRule {
  patterns: RegExp[];
  casual: string;
  technical: string;
  tag: string;
  explanation: string;
  specLine: string;
}

const LEXICON_3D: LexiconRule[] = [
  {
    patterns: [/lighting\s+look\s+real/i, /realistic\s+light/i, /bounce\s+light/i, /good\s+lighting/i, /global\s+illumination/i, /shadows/i],
    casual: 'realistic lighting / soft shadows',
    technical: 'Global Illumination & Directional Shadow Mapping',
    tag: 'global-illumination',
    explanation: 'Pair HemisphereLight ambient bounce with shadow-casting DirectionalLight PCFSoftShadowMap and calibrated ACESFilmic tone mapping.',
    specLine: 'Lighting: Pair HemisphereLight bounce fill with PCFSoftShadowMap directional key light, ACESFilmic tone mapping, and subtle fog depth.',
  },
  {
    patterns: [/materials?/i, /shiny|matte|metal|rough|wood|sand|asphalt|surface\s+detail/i, /\bpbr\b/i],
    casual: 'realistic surfaces (metal/wood/asphalt)',
    technical: 'PBR Roughness / Metalness Workflow (Procedural CanvasTexture)',
    tag: 'pbr-roughness-metalness',
    explanation: 'Generate diffuse, bump, and roughness maps procedurally via CanvasTexture and drive MeshStandardMaterial roughness/metalness values.',
    specLine: 'Materials: Author procedural PBR CanvasTextures feeding MeshStandardMaterial with physically plausible roughness (0.2–0.95) and metalness maps.',
  },
  {
    patterns: [/tons\s+of\s+objects|lots\s+of\s+trees|many\s+cacti|voxel|crowd|fast\s+3d|draw\s+calls|batch/i, /instancedmesh/i],
    casual: 'lots of 3D props without lag',
    technical: 'InstancedMesh Draw-Call Batching',
    tag: 'instanced-mesh',
    explanation: 'Collapse repeated cacti, voxel tiles, particles, or debris into a single GPU draw call using THREE.InstancedMesh matrices.',
    specLine: 'Rendering: Batch repeated 3D props, terrain voxels, and spark particles via THREE.InstancedMesh to keep draw calls minimal at 60fps.',
  },
  {
    patterns: [/hide\s+off.?screen|don.?t\s+render\s+behind|culling|frustum/i],
    casual: 'skip invisible objects',
    technical: 'Frustum Culling & Distance LOD',
    tag: 'frustum-culling',
    explanation: 'Keep bounding spheres accurate and enable Three.js frustum culling so off-camera meshes never waste vertex or fragment work.',
    specLine: 'Culling: Compute tight bounding spheres on instanced groups and keep frustum culling enabled with quality-scaled shadow distances.',
  },
  {
    patterns: [/click\s+in\s+3d|place\s+tower|select\s+pedestal|aim\s+3d|pick\s+object|raycast/i],
    casual: 'click 3D objects accurately',
    technical: 'Three.js Raycasting & Plane Intersection',
    tag: 'raycasting',
    explanation: 'Project normalized pointer coordinates through the active PerspectiveCamera with THREE.Raycaster for accurate 3D tile and prop picking.',
    specLine: 'Picking: Use THREE.Raycaster from NDC pointer coordinates against interactive layer groups and ground planes for snappy 3D selection.',
  },
  {
    patterns: [/security\s+cam|cctv|live\s+monitor|multi.?cam|screen\s+inside\s+3d|crt|rendertarget/i],
    casual: 'live 3D security cameras / CRT look',
    technical: 'WebGLRenderTarget Multi-Camera Feed & GLSL CRT Post-Pass',
    tag: 'webgl-render-target',
    explanation: 'Render distinct 3D rooms into an offscreen THREE.WebGLRenderTarget, then sample through a custom GLSL scanline/vignette ShaderMaterial.',
    specLine: 'Multi-Cam Pipeline: Render active 3D surveillance rooms to a pooled WebGLRenderTarget and composite with a custom GLSL CRT scanline shader.',
  },
  {
    patterns: [/jump.*forgiving|late\s+jump|edge\s+jump|coyote/i],
    casual: 'forgiving jump',
    technical: 'Coyote Time (90–140ms Grace Window)',
    tag: 'coyote-time',
    explanation: 'Allow jump input briefly after leaving a ledge so 3D traversal feels crisp and intentional.',
    specLine: 'Movement Feel: Add 110ms Coyote Time grace window plus 100ms input buffering before ground contact.',
  },
  {
    patterns: [/freeze.*hit|punch.*heavy|impact\s+feel|hitstop|pause\s+on\s+hit/i],
    casual: 'heavy impact freeze',
    technical: 'Hitstop (40–80ms Simulation Pause) & Micro-Recoil',
    tag: 'hitstop',
    explanation: 'Briefly pause simulation updates on critical hits while preserving camera impulse and spark emission.',
    specLine: 'Combat Juice: Trigger 50ms Hitstop on heavy hits alongside 3D viewmodel recoil kick and pooled radial spark bursts.',
  },
  {
    patterns: [/collision|hitbox|wall\s+clip|stuck\s+in\s+wall|aabb|obb/i],
    casual: 'no clipping through walls',
    technical: 'Axis-Separated AABB / Circle-XZ Collision Resolution',
    tag: 'aabb-collision',
    explanation: 'Resolve X and Z axes independently against solid bounding boxes so players slide cleanly along 3D walls.',
    specLine: 'Physics: Resolve player/enemy movement with decoupled X/Z AABB collision checks and forgiving swept ray checks for fast shots.',
  },
  {
    patterns: [/drift|kart|body\s+roll|boost\s+pad|circuit|track/i],
    casual: 'arcade drift kart physics',
    technical: 'Lateral-Slip Vehicle Model & Camera Chase Lag',
    tag: 'drift-physics',
    explanation: 'Decompose kart velocity into forward/lateral components, lower lateral grip while drifting, bank chassis roll, and release 3-tier boost.',
    specLine: 'Vehicle Dynamics: Implement lateral-slip drift physics, chassis roll/pitch damping, 3-tier spark charge, and spring-damped chase camera.',
  },
  {
    patterns: [/ghost|replay|best\s+lap/i],
    casual: 'race against best 3D ghost',
    technical: 'Sampled 3D Transform Telemetry Playback',
    tag: 'ghost-telemetry',
    explanation: 'Record [t_ms, x, z, yaw] keyframes, validate bounds server-side, and interpolate a translucent 3D ghost mesh smoothly on replay.',
    specLine: 'Telemetry: Sample capped 3D keyframes (<= 180 points), store in D1, and interpolate a translucent MeshStandardMaterial ghost kart.',
  },
  {
    patterns: [/webcam|hand\s+move|motion\s+track|camera\s+control/i],
    casual: 'webcam hand controls',
    technical: 'Client-Side Frame-Difference Motion Tracking (Zero Upload)',
    tag: 'motion-diff',
    explanation: 'Compute luminance delta centroid on an offscreen 160x120 canvas strictly in browser memory with full track.stop() cleanup.',
    specLine: 'Vision Input: Opt-in getUserMedia (audio:false, 160x120) frame-diff steering locally with instant mouse/keyboard fallback and teardown.',
  },
  {
    patterns: [/memory\s+leak|dispose|switch\s+scenes|black\s+screen|context\s+lost/i],
    casual: 'no lag/leaks switching games',
    technical: 'Deterministic GPU Resource Disposal Lifecycle',
    tag: 'webgl-disposal',
    explanation: 'Traverse scene graphs on unmount to dispose every BufferGeometry, Material, Texture, WebGLRenderTarget, and renderer cleanly.',
    specLine: 'Lifecycle Hygiene: Route every 3D scene through Engine3D manager disposing geometries, materials, textures, render targets, and RAF handles on unmount.',
  },
  {
    patterns: [/enemy\s+smart|patrol|chase|boss\s+phase|state\s+machine|vision\s+cone/i],
    casual: 'smart enemy patrols & vision cones',
    technical: 'Finite State Machine (FSM) & Sight-Cone Ray Checks',
    tag: 'state-machine',
    explanation: 'Drive enemies with explicit PATROL, ALERT, CHASE, FIRE states backed by distance/angle/LOS occlusion checks.',
    specLine: 'AI: Model 3D sheriff and enemy agents via explicit Finite State Machine (FSM) with visible sight-cone meshes and attack telegraphs.',
  },
  {
    patterns: [/mobile|phone|touch|responsive/i],
    casual: 'works smoothly on phone',
    technical: 'High/Balanced Quality Tier & Touch Parity',
    tag: 'touch-parity',
    explanation: 'Cap devicePixelRatio, expose High/Balanced quality presets, and mirror 3D actions onto 44px+ touch controls with touch-action:none.',
    specLine: 'Mobile Parity: Clamp DPR <= 1.5 (Balanced) / 2.0 (High), expose 44px+ touch controls, and prevent accidental scroll on WebGL canvases.',
  },
  {
    patterns: [/no\s+slop|no\s+neon|clean\s+hud|minimal|crisp/i],
    casual: 'clean non-slop HUD',
    technical: 'Matte Architectural Studio Framing & Tabular Telemetry',
    tag: 'editorial-hud',
    explanation: 'Keep the 3D viewport center-stage framed by matte 1px hairline controls, max 2 self-hosted fonts, and zero neon glows or stacked glass.',
    specLine: 'HUD Craft: Frame the WebGL2 canvas with minimal matte surfaces, 2 self-hosted fonts, tabular-nums mono metrics, and 140-220ms UI motion.',
  },
  {
    patterns: [/sound|audio|sfx|beep|whoosh/i],
    casual: 'built-in sound effects',
    technical: 'Procedural Web Audio API Synthesizer',
    tag: 'procedural-audio',
    explanation: 'Synthesize impacts, shots, bounces, door slams, and drift boosts using OscillatorNode envelopes with mute toggle.',
    specLine: 'Audio: Generate zero-asset procedural Web Audio API SFX gated behind first user gesture with persistent Mute toggle.',
  },
  {
    patterns: [/cheat|hack|spam|exploit|secure|leaderboard/i],
    casual: 'online high scores without cheaters',
    technical: 'Zod Sanity Bounds, Parameterized D1 & Rate Limiting',
    tag: 'anti-cheat-bounds',
    explanation: 'Reject spoofed scores, oversized JSON, SQLi, and burst spam at the Cloudflare Worker edge before writing to D1.',
    specLine: 'Edge Security: Validate every leaderboard/ghost payload with strict Zod bounds, 8KB/32KB caps, CF-Connecting-IP rate limiting, and parameterized D1 SQL.',
  },
];

export function translatePrompt(rawInput: string): TranslationResult {
  const cleaned = rawInput.replace(/[\r\n\t]+/g, ' ').trim();
  const matchedTerms: MatchedTerm[] = [];
  const specLines: string[] = [];
  const tagSet = new Set<string>();

  for (const rule of LEXICON_3D) {
    if (rule.patterns.some((rx) => rx.test(cleaned))) {
      matchedTerms.push({
        casual: rule.casual,
        technical: rule.technical,
        tag: rule.tag,
        explanation: rule.explanation,
      });
      specLines.push(`- ${rule.specLine}`);
      tagSet.add(rule.tag);
    }
  }

  if (matchedTerms.length === 0) {
    matchedTerms.push(
      {
        casual: 'real-time 3D scene',
        technical: 'Three.js WebGL2 Scene + InstancedMesh & PBR Lighting',
        tag: 'instanced-mesh',
        explanation: 'Use procedural geometry, InstancedMesh batching, and PBR MeshStandardMaterial with Hemisphere + Directional lighting.',
      },
      {
        casual: 'smooth 60fps cleanup',
        technical: 'Fixed-Timestep Clamping & GPU Resource Disposal',
        tag: 'webgl-disposal',
        explanation: 'Clamp dt <= 0.05s and dispose geometries, materials, textures, and render targets cleanly on unmount.',
      },
    );
    tagSet.add('instanced-mesh');
    tagSet.add('webgl-disposal');
    specLines.push(
      '- Rendering: Build procedural 3D meshes with InstancedMesh batching, PBR CanvasTextures, and ACESFilmic tone mapping.',
      '- Lifecycle: Clamp simulation dt <= 0.05s and invoke Engine3D disposal on every scene transition (zero context leaks).',
    );
  } else if (!tagSet.has('webgl-disposal')) {
    specLines.push(
      '- Lifecycle: Dispose all BufferGeometries, Materials, Textures, and WebGLRenderTargets on unmount to prevent WebGL context leaks.',
    );
  }

  const lines = [
    '## 3D Engineering Specification Brief',
    `Objective: ${cleaned}`,
    '',
    '### Technical Requirements (Three.js + WebGL2)',
    ...specLines,
    '',
    '### Acceptance Criteria',
    '- Render non-blank 60fps WebGL2 frames on desktop (1440x900) and mobile (390x844) with zero console/WebGL/CSP errors.',
    '- Enforce strict CSP (zero unsafe-inline / unsafe-eval) and validate all D1 writes with Zod .strict() bounds and rate limiting.',
    '- Verify clean scene switching across High / Balanced quality tiers with zero retained GPU objects.',
  ];

  return {
    rawInput: cleaned,
    translatedSpec: lines.join('\n'),
    tags: Array.from(tagSet).slice(0, 12),
    matchedTerms,
    engine: 'local-lexicon',
  };
}
