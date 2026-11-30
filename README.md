# Pre-Token Radar (token-radar-01)

[![make.fun · token-radar-01](https://make.fun/badge/token-radar-01.svg)](https://make.fun/bounty/token-radar-01?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)
[![rank](https://make.fun/badge/token-radar-01/Alix974278/token-radar/rank.svg)](https://make.fun/bounty/token-radar-01/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)
[![reward](https://make.fun/badge/token-radar-01/Alix974278/token-radar/reward.svg)](https://make.fun/bounty/token-radar-01?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)

A token launch radar built on the sealed DefiLlama snapshot of 2026-11-14 (758 protocols,
$50M watchlist floor). It ranks **203 pre-token protocols** by implied value and covers the
house watchlist 40/40.

## The model (radar-2, in `lib/model.ts`)

Implied value is calibrated from the snapshot itself, not asserted:

- The 128 protocols that already have a token are the comps. Each category's TVL→market-cap
  multiple is the **median mcap/TVL of its own comps** (ratios winsorized to [0.01, 10]),
  shrunk toward its category-family median and then the global median (0.214x) when comp
  counts are thin, and clamped to [0.02, 4].
- `implied = TVL x category multiple x momentum factor x age factor`, where momentum is
  `1 + 0.30 x clamp(change_7d, -60, +150)/100` and the age factor pays up to +30% for four
  years of running in public with no token. Unknown listing dates score at the ranked set's
  median age, computed at run time.
- Wrapped, staked and bridged products and canonical bridges (139 entries, e.g. WBTC) are
  set aside unranked: they are another asset in transit, not a launch that has not happened.
- Every row carries a 7-step farm plan generated from its category, first chain (gas tier),
  TVL (capital size) and age (hold length) — concrete actions with costs and durations.

## The dashboard (`dashboard/` + generated `data.js`)

Static, no network: a sortable/filterable board with category chips and watchlist badges, a
per-protocol detail view that recomputes the row's valuation step by step from the
calibration table, a comps view showing the calibration set, and a model view with the full
per-category calibration table.

## Run

```
mkdir -p out && MAKEFUN_OUTPUT_DIR=out node main.ts --input <kit>/input/snapshot.json
```

Writes `out/board.json`, `out/data.js`, `out/dashboard/`, `out/screenshots/` and
`out/dossier.json` (built with the vendored `vendor/makefun-board.ts`, used as-is).

## Screenshots

`screenshots/` currently holds placeholders — see `SCREENSHOTS.md` for the capture
instructions to replace them before submitting.
