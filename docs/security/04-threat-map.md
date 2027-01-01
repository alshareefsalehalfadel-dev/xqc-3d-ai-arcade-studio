# 04 — Threat Map (Phase 1 Red Team Model)

**Project:** XQC 3D AI Arcade & Swarm Studio  
**Branch:** `feat/xqc-3d-arcade`  
**Date:** 2027-01-01  

| ID | Surface | Threat | Risk | Mitigation |
| --- | --- | --- | --- | --- |
| T1 | `POST /api/leaderboard`, `POST /api/ghosts` | Score/lap spoofing & oversized JSON D1 bloat | High | Pre-parse byte cap (`8KB`/`32KB` -> `413`), Zod `.strict()`, D1 `CHECK` |
| T2 | All `/api/*` D1 queries | SQL injection | Critical | 100% parameterized `DB.prepare(...).bind(...)` |
| T3 | Client DOM + WebGL2 | Stored/reflected XSS & CSP bypass | High | Zero `innerHTML`/`dangerouslySetInnerHTML`/`eval`/inline `style={{}}`, strict CSP incl. `worker-src 'self' blob:` |
| T4 | All write routes | Rate-limit bypass via spoofed XFF | High | `CF-Connecting-IP` SHA-256 bucket in D1 `rate_limits` (`429` + `Retry-After`) |
| T5 | Pong Master 3D webcam | Privacy leak / lingering camera LED | Medium | Opt-in local 160x120 frame-diff only, `Permissions-Policy: camera=(self), microphone=()`, guaranteed `track.stop()` |
| T6 | Prompt Translator | SSRF / secret leak | Medium | Deterministic local 3D lexicon only, zero outbound fetch |
| T7 | Static assets (`ASSETS`) | Exposed `.env`, `.git`, `.map`, `.sql` | High | `sourcemap: false` + Worker `run_worker_first: true` 404 blocker |
| T8 | Cross-origin writes | CSRF / permissive CORS | Medium | Explicit allowlist (no `*`) + JSON `Content-Type` (`415`) |
| T9 | GPU lifecycle | WebGL context leaks across 6 3D views | Medium | Shared `Engine3D` disposes geometries/materials/textures/renderTargets + Playwright transition test |
