# Archived skills

Moved here on 2026-12-13 instead of being deleted. Neither skill is loaded any more:

- `methods-audit` audits the `methods/` engine (runner, registry, method files), which was removed; scoring now lives in `src/scoring/`, and only `methods/data-quality.js` is left there.
- `workflow-audit` checks the daily-pull job against a 180-minute timeout; the job has 200 minutes (`.github/workflows/daily-pull.yml`), so its arithmetic is wrong.
