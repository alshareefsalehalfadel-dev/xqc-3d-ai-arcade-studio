# 02 — Login & Access Rules

**Project:** XQC 3D AI Arcade & Swarm Studio  
**Branch:** `feat/xqc-3d-arcade`  
**Date:** 2027-01-01  

- **Zero-account stateless arcade:** Collects no emails, passwords, OAuth tokens, or session cookies.
- Password hashing (`104`): `N/A (justified — zero passwords)`.
- Session cookies / logout (`069`/`070`): `N/A (justified — no auth sessions)`.
- IDOR / BOLA (`102`): `N/A (justified — shared public non-PII leaderboards and studio workflow boards; PATCH /api/swarms/:id validates UUID + strict schema + rate limit)`.
