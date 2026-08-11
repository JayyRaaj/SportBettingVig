# Remediation Spec v2: Scanner Data Quality Fixes

> Paste into Claude Code in the existing repo. Supersedes remediation spec v1.
> Prerequisite: drop the provided `core/` directory into the repo first — the math is already written and tested (22 passing tests). Do not rewrite it.

## Diagnosis summary

The scanner was producing false signals. Root cause analysis against the snapshot history found five defects, one of which (in-play polling) accounts for the majority of bad output.

Snapshots themselves are clean and correctly structured — the capture layer is healthy and the overround hierarchy across books is realistic. All defects are in the scheduler and the consensus builder. **Do not modify or delete the snapshots table.**

---

## What is already done

`core/` contains the verified math and needs no changes:

- `core/src/devig.ts` — power and multiplicative de-vig
- `core/src/consensus.ts` — entity merge, filters, median, renormalization
- `core/src/ev.ts` — EV, Kelly, CLV
- `core/src/types.ts` — config, entity map, exclusion reasons
- `core/test/core.test.ts` — 22 tests, all passing

Your job is to wire this into the poller and the database, not to reimplement it.

### Correction to earlier documentation

Earlier specs described multiplicative de-vig as "biased toward favorites." **That was wrong and is inverted.** Verified numerically:

| Market | Power (fav / dog) | Multiplicative (fav / dog) |
|---|---|---|
| 1.65 / 2.30 | 0.5873 / 0.4127 | 0.5823 / 0.4177 |
| 1.10 / 6.50 | 0.8926 / 0.1074 | 0.8553 / 0.1447 |

Power shades favourites **up** and longshots **down** — the standard favourite-longshot correction. The methods diverge by under half a point on close markets and by 26% relative on lopsided ones. Since post-filter signals cluster in the close band, the choice barely matters in practice, but persist `devig_method` on every signal so it can be tested later.

---

## FIX 1 — Stop polling at commence_time (P0, root cause)

The scheduler polls at 3-minute intervals approaching game start and never terminates, so it captures in-play odds indefinitely.

Evidence: event `af254894...` moved 2.46 → 1.09 over two hours while a parallel event held steady, and rows exist priced 1.02 vs 49 (a team that has effectively already won).

**Change:** the scheduler must not issue an `/odds` call for a sport when the only remaining events have `commence_time` in the past. Per-event, exclude any event whose `commence_time <= now()` from signal evaluation.

Add `snapshots.is_in_play`, computed at insert as `captured_at > events.commence_time`. Backfill for existing rows. Consensus and signal generation filter on `is_in_play = false`.

Keep storing in-play snapshots — they're harmless and may be useful later. Just never evaluate them.

## FIX 2 — Deduplicate LowVig and BetOnline (P0)

`lowvig` and `betonlineag` are the same operator. Confirmed empirically: **99.41% identical prices across 6,738 paired observations**, against a 12–17% baseline for genuinely independent book pairs.

Feeding both into an 8-book median gives one operator double weight — and it's the sharpest operator, so it skews the median hardest.

Already implemented in `core/src/types.ts` as `BOOK_ENTITY_MAP`. Apply it after loading snapshots, before median computation. Store raw bookmaker names in snapshots unchanged.

**Do not merge `betus`.** It correlates 53.1% with `betonlineag` — roughly 4× baseline, indicating a shared line feed — but disagrees nearly half the time, so it carries real independent information. A median is robust to partial correlation. It is recorded in `CORRELATED_CLUSTERS` for reporting only.

## FIX 3 — Renormalize consensus (P0, structural)

Medians computed independently per outcome do not preserve the sum: `median(side_A) + median(side_B) ≠ 1`. Observed sums ranged from 1.0023 to 1.043 on two-way markets, and that drift landed directly in EV. Confirmed present even on clean pregame input, so it was never an artifact of the in-play data.

Already implemented in `buildConsensus`. Persist both `consensus_fair_prob` (renormalized) and `consensus_raw_sum` on signals. If `|raw_sum - 1| > 0.03`, log a warning.

## FIX 4 — Book eligibility filters (P1)

The old `overround > 1.12` filter never excluded a single row (highest observed average was 1.0556). It was protecting nothing.

`core` implements these in order, and testing showed the ordering matters:

1. **Extreme price** — exclude any outcome below 1.15 or above 6.0. **This does almost all the work.** The in-play blowout that produced the phantom 43% edge returns `null` at this step alone, before any other filter runs, because the underdog side was priced 6.00–6.82.
2. **Overround floor** — exclude if `overround < 1.005`. Catches zero-vig quantization artifacts that survive the price guard.
3. **Overround ceiling** — `> 1.12`. Retained, harmless.
4. **Deviation / staleness** — exclude if a book's de-vigged probability sits more than **8 percentage points** from the median of the others. This is what catches FanDuel frozen at 1.61 while the rest of the market sat at 1.10.
5. **Continuity** — a book must appear in the last 3 consecutive snapshots for that event. **This is the one piece `core` does not implement**, because it requires snapshot history. Compute the eligible set in the worker and pass it to `buildConsensus` as `eligibleBooks`.

Minimum 5 books after all filters and after entity deduplication.

Log every exclusion with book, event, reason, and value. `core` returns these in `ConsensusResult.exclusions` — persist them.

## FIX 5 — Dashboard visibility (P2)

Add `event_id`, `commence_time`, and `is_in_play` to any signals view. A full debugging cycle was previously lost because the display hid a doubleheader — two events, same team names, wildly different prices, appearing as one broken market.

Also surface `n_books_in_consensus` and `consensus_raw_sum` per signal.

---

## Replay procedure (only after all fixes are merged and tested)

1. Truncate `signals` and `closing_lines`. **Never touch `snapshots`.**
2. Backfill `snapshots.is_in_play`.
3. Build a `replay` CLI command that re-runs consensus + EV + CLV over the full snapshot history and repopulates the derived tables. This is permanent infrastructure, not a one-off script — every future math change gets validated this way.
4. Run `replay`, then `report`.

## Expected outcome

Signal volume should drop by roughly an order of magnitude. **That is the correct result, not a regression.**

Calibration from the test suite, using real snapshot data: the clean pregame Blue Jays nightcap board produces **zero signals**, and the best price on that board (BetOnline at 1.71) grades at approximately **−1.2% EV**. A normally-priced game yielding nothing is the system working.

Post-replay, expect EV% concentrated in the 2–5% band, nothing above ~8%, and any single signal above 10% treated as a bug report rather than an opportunity.

---

## Tests required before replay

`core/test/core.test.ts` already covers de-vig, consensus, exclusion, renormalization, EV, Kelly, and CLV. Add integration tests for the parts that touch the database:

- In-play snapshots never reach signal generation
- Continuity set is computed correctly from snapshot history and passed through
- `replay` over a fixed snapshot fixture produces byte-identical signals across two runs
- Exclusions persist with the correct reason for each filter
- Backfill of `is_in_play` matches a hand-checked sample

## Do not change

`core/src/devig.ts`. The power method solving `Σ q_i^k = 1` was verified against real data and reproduces the stored `book_overround` values to 1e-12. An earlier hypothesis that the overround operation was inverted was wrong.
