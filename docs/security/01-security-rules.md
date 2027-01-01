# 01 — Security Rules

**Project:** XQC 3D AI Arcade & Swarm Studio  
**Branch:** `feat/xqc-3d-arcade`  
**Owner:** `alshareefsalehalfadel-dev`  
**Date:** 2027-01-01  

- **Server-side validation:** Pre-parse byte caps (`<= 32KB` on `POST /api/ghosts`, `<= 8KB` on all other writes -> `413`), strict Zod `.strict()` schemas in `src/shared/validation.ts`, regex handles, per-game score sanity bounds.
- **Output encoding & CSP:** Zero `dangerouslySetInnerHTML`, `innerHTML`, `eval`, or inline JSX `style={{}}`. Strict WebGL2-compatible CSP (`default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data: blob:; font-src 'self'; connect-src 'self'; media-src 'self' blob:; worker-src 'self' blob:; frame-ancestors 'none'; base-uri 'none'; form-action 'self'; object-src 'none'`).
- **Secrets management:** Zero runtime secrets required; D1 accessed strictly via Worker binding `DB`. `.env*`/`.dev.vars*` gitignored; Gitleaks + TruffleHog + Semgrep enforced locally and in CI.
- **Rate limiting:** D1-backed SHA-256 `CF-Connecting-IP` buckets (`20 req / 60s`, ignores spoofed `X-Forwarded-For`/`X-Real-IP`, returns `429` + `Retry-After`).
- **Encryption:** HTTPS + HSTS in transit; Cloudflare D1 encryption at rest.
- **Dependency updates:** Owner `alshareefsalehalfadel-dev`, automated `npm audit --audit-level=high` in CI; explicit user approval required before major upgrades.
