# Archived skills

Moved here on 2026-12-13 instead of being deleted. Neither skill is loaded any more:

- `methods-audit` audits `methods/`, the engine that was removed (scoring now lives in `src/scoring/`).
- `workflow-audit` checks the daily-pull job against a 180-minute timeout; the job has 200 minutes (`.github/workflows/daily-pull.yml`), so its arithmetic is wrong.
