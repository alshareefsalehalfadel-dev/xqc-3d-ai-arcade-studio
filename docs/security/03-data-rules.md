# 03 — Data Rules & Privacy Inventory

**Project:** XQC 3D AI Arcade & Swarm Studio  
**Branch:** `feat/xqc-3d-arcade`  
**Date:** 2027-01-01  

| Table | Stored Data | PII? | Constraints |
| --- | --- | --- | --- |
| `leaderboard_scores` | `game_slug`, `player_handle`, `score`, `metadata_json`, `created_at` | No | `CHECK` bounds |
| `ghost_runs` | `track_id`, `player_handle`, `lap_ms`, `path_json`, `created_at` | No | `<= 28KB`, `12000..600000ms` |
| `swarm_sessions` | `id`, `title`, `preset`, `lanes_json`, `status`, `created_at` | No | `<= 16KB` |
| `prompt_translations` | `id`, `raw_input`, `translated_spec`, `tags_json`, `created_at` | No | `<= 1200` chars raw |
| `rate_limits` | SHA-256 hash of `CF-Connecting-IP`, `window_start`, `request_count` | Hash only | Ephemeral window |

- **Webcam privacy:** Pong Master 3D uses `getUserMedia({ video: { width: 160, height: 120 }, audio: false })` strictly in local Canvas memory with zero video uploads and full `track.stop()` cleanup.
- **GDPR fonts (`02`):** Self-hosted latin `@fontsource/space-grotesk` + `@fontsource/jetbrains-mono` — zero requests to `fonts.googleapis.com` / `fonts.gstatic.com`.
- **Layer 3 `01`, `03`–`06`:** `N/A (justified — no signup, tracking, email, payments, or file uploads)`. Lawyer review required if any of those are added later.
