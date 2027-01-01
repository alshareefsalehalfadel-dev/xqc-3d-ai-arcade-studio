# XQC 3D AI Arcade & Swarm Studio

Full-3D browser-native arcade and multi-agent game-dev workflow studio powered by **Three.js + WebGL2**, React 19, TypeScript, Hono, and Cloudflare Workers + D1.

## Features
- **Interactive 3D Arcade Hub** — Sunlit architectural showcase room with orbit camera and 6 rotating procedural 3D diorama pedestals.
- **Western Rob Run 3D** — Wild West extraction heist with 3D town, instanced cacti & dust, 3D weapon viewmodel, sheriff patrol cones, loot bags, and getaway wagon.
- **Pong Master 3D** — First-person 3D table tennis with curved spin physics, dynamic drop shadows, opt-in local webcam motion tracking (`getUserMedia`, zero upload), and mouse/keyboard/touch fallback.
- **Hank 3D (CCTV Horror)** — 6 live procedural 3D Severance-style office rooms rendered through `WebGLRenderTarget` feeds with a GLSL CRT scanline post-pass, physical 3D anomalies, and slamming 3D blast doors.
- **Asmon TD 3D** — Elevated voxel canyon terrain (`InstancedMesh`) with orbit/pan/zoom camera, Raycaster build/upgrade, 4 animated 3D tracking turrets, projectiles, particles, and boss waves.
- **Ridge Rush 3D** — Banked 3D ridge & canyon circuits, chase camera, kart body-roll, 3-tier `InstancedMesh` drift sparks, boost pads, and translucent 3D D1 ghost kart replays.
- **Swarm Command Board & 3D Prompt Translator** — Multi-lane `Swarm / Zerg / Megacook` dispatcher and deterministic 3D engineering lexicon persisted to D1.

## Local Development
```powershell
npm install
node .\node_modules\wrangler\bin\wrangler.js d1 migrations apply xqc-3d-arcade-db --local
npm run build
node .\node_modules\wrangler\bin\wrangler.js dev --port 8789 --local
```
