# 05 — Binary Pre-Launch Checklist

**Project:** XQC 3D AI Arcade & Swarm Studio  
**Branch:** `feat/xqc-3d-arcade`  
**Date:** 2027-01-01  

- [x] Layer 1 docs created (`01`–`06`)
- [x] Dedicated branch `feat/xqc-3d-arcade`
- [x] All unit/API/Engine3D tests pass (`npm test` — 21/21 pass)
- [x] Production build passes (`npm run build`, `three` chunk split cleanly, 0 source maps, 0 external fonts)
- [x] `npm audit --audit-level=high` exits 0 (0 vulnerabilities)
- [x] `uvx semgrep` + `gitleaks` exit 0 (0 findings, 0 leaks)
- [x] Localhost Red Team probes pass (`127.0.0.1:8789`: 5 headers, 6 exposed-file 404s, 400/403/413/415, XFF-spoofed 429 + `Retry-After`)
- [x] Playwright WebGL2 Desktop (`1440×900`) & Mobile (`390×844`) QA pass (non-blank 3D renders across Hub + 5 games + Hub return, 0 WebGL/console/CSP errors, D1 persistence verified, all screenshots visually verified)
- [ ] GitHub Actions CI passes green *(pending push)*
- [ ] Remote Cloudflare D1 (`xqc-3d-arcade-db`) + live Worker verified *(pending Cloudflare auth)*
