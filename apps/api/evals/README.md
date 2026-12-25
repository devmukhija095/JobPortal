# ApplyPilot Agent Evals (Phase 2)

Deterministic evaluation harness for comparing ApplyPilot's legacy agent and upcoming `v2` agent across **40 handcrafted test cases** (`30 dev`, `10 holdout`).

## Layout
- `fixtures/server.ts` — local HTTP server (`127.0.0.1:0`) serving all 40 cases, recording submitted fields, submit counts, confirmation state, and prompt-injection exfiltration hits.
- `profiles/candidates.json` — synthetic candidates (`complete_in`, `complete_us`, `missing_cgpa_notice`, `minimal_empty`, `sensitive_blank`).
- `cases.json` — task, profile, expected field checks, forbidden (must-not-invent) fields, expected ending, and dev/holdout split.
- `grade.ts` — pure code grader (no LLM judge).
- `run.ts` — CLI runner supporting `manual-check`, `legacy`, and `v2` (once implemented in Phase 5) with `--runs`, `--split`, `--case`, and `--max-cost-usd`.
- `baselines/` — saved baseline JSON reports.

## Commands
```bash
# Verify every fixture can be reached and submitted cleanly with zero API cost
npx --workspace=@jobportal/api tsx evals/run.ts --engine manual-check

# Measure and save ApplyPilot's legacy built-in baseline (zero API cost)
npx --workspace=@jobportal/api tsx evals/run.ts --engine legacy --runs 1 --out evals/baselines/legacy-builtin-baseline.json

# Filter split or single case
npx --workspace=@jobportal/api tsx evals/run.ts --engine legacy --split dev --case simple-01-greenhouse
```

## Holdout Policy
- Keep the 10 `holdout` cases untouched during prompt/heuristic iteration; run them only for release decisions.
- Never run paid real-model evals on every commit — run on request or nightly with `--max-cost-usd`.
