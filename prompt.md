# Build Prompt (Final): +EV Line-Shopping Scanner

> Paste this entire document as your opening message in Claude Code, inside a fresh empty repo.
> Supersedes all earlier versions.

---

## Context

You are helping me build a **personal sports betting research tool**. It is read-only analysis. It does not place bets, does not connect to any sportsbook account, and is not sold to anyone.

It exists to answer exactly one question: **does my line-shopping signal actually beat the closing line?**

Everything in this build is subordinate to that question. Features that don't serve it are out of scope.

---

## Architecture

**One service. One database. One deploy.**

A single TypeScript Node process on **Railway**, running both a scheduler loop and a small HTTP server, backed by **Railway-managed Postgres**.

```
apps/scanner/
  src/
    credit/      CreditGuard — budget enforcement
    api/         The Odds API client
    schedule/    tiered polling loop
    core/        de-vig, consensus, EV, CLV  (pure functions, heavily tested)
    db/          Drizzle schema + queries
    server/      read-only HTTP dashboard
    cli/         report command
```

Deliberately **not** using serverless. The poller needs sub-minute scheduling precision and a long-lived process; serverless cron on the free tiers caps out at daily granularity with within-the-hour timing, which makes closing-line capture impossible. Do not propose moving the poller to serverless.

**Stack:** Node 20+, TypeScript, Fastify, Drizzle ORM, Postgres, Vitest, native fetch. pnpm. That is the whole dependency list — ask before adding anything.

**Config:** env vars only. `ODDS_API_KEY`, `DATABASE_URL`, `DASHBOARD_PASSWORD`. Never commit keys.

**Time:** store everything in UTC. Display in `America/Phoenix` (which conveniently never observes DST, so no offset math).

---

## Explicitly NOT building

- No bet placement, no sportsbook account integration, no autobetting
- No "confidence score," "lock of the day," "best bet," or any tout-style framing. The UI shows EV% and fair probability. Nothing else.
- No ML model. No game-outcome prediction. We measure disagreement between bookmakers, not who wins.
- No sports beyond MLB and WNBA until validation completes
- No player props, spreads, or totals in Phase 1
- No public access, no user accounts. Single shared password on the dashboard.
- No UI polish until Phase 3

---

## Hard constraint: the credit budget

The Odds API. Start on the **free tier (500 credits/month)** for development, upgrade to the **$30 tier (20,000 credits/month)** only after the pipeline runs clean for several days.

- Cost formula: `credits = (unique markets returned) × (regions specified)` per `/odds` call
- The `/sports` and `/events` endpoints are **free** — use them liberally
- Calls returning **no events are not charged** (so out-of-season sports cost nothing)
- Every response carries `x-requests-used` and `x-requests-remaining` headers — parse and persist on every single call

### CreditGuard requirements

- Configurable daily ceiling: **60 credits/day in dev (free tier), 600/day in production**
- Refuses any call that would breach the ceiling; logs the refusal with a reason
- Reserves a protected daily allocation for closing-line captures that ordinary polling cannot consume
- After every call, reconciles its internal counter against `x-requests-remaining`; if they diverge by more than 5, trust the header and log a warning
- Exposes current burn rate and projected month-end usage

**Build and test CreditGuard first. Nothing else matters if it's broken.**

### API parameters (Phase 1)

- Sport keys: `baseball_mlb`, `basketball_wnba`
- Markets: `h2h` only
- Regions: `us` only — a second region doubles the cost of every call. Do not add one without asking me.
- Odds format: `decimal`

A full sweep of both sports costs 2 credits.

---

## Tiered polling schedule

Use the free `/events` endpoint to discover upcoming games, then poll `/odds` per sport based on time-to-first-game **for that sport**:

| Time to first game | Interval |
|---|---|
| > 12h | do not poll |
| 12h – 6h | 120 min |
| 6h – 2h | 30 min |
| 2h – 20 min | 10 min |
| 20 min – start | 3 min |

Implement as a **single scheduler tick every 60 seconds** that evaluates which sports are due. Do not spawn per-event timers.

The final pre-start poll is the **closing-line capture** and is the single most important call of the day. A missed capture makes every signal on that game permanently ungradeable.

### Deploy safety (this will bite otherwise)

Railway restarts the process on every deploy. If a restart lands inside a closing-capture window, that game's closing line is lost forever.

- Persist scheduler state (last-polled timestamp per sport) to Postgres, not memory
- On boot, immediately check for any game that started while the process was down and log a `MISSED_CLOSE` record rather than silently skipping
- Add a `report` warning listing all missed closes
- Refuse to start a deploy-time migration if a game starts within 20 minutes; print a warning and require an explicit override flag

---

## Math specification

Implement in `src/core/` as pure functions. Exactly as written — do not improvise or simplify.

### 1. De-vig a single book

Given decimal odds `d_1 ... d_n` for all outcomes in a market:

```
q_i       = 1 / d_i
overround = Σ q_i          // > 1.0
```

Implement **two** methods, config-selectable, defaulting to `power`:

**Multiplicative** (simple, biased toward favorites):
```
p_i = q_i / overround
```

**Power** (default):
```
find k such that Σ (q_i ^ k) = 1
p_i = q_i ^ k
```
Solve `k` numerically — bisection over `k ∈ [0.5, 1.5]`, tolerance `1e-9`.

Persist `overround` per book per snapshot. Books with overround > 1.12 on a two-way market are excluded from consensus — they're too soft to be informative.

### 2. Consensus fair probability

To evaluate book `B` on a given event + outcome:

1. Collect the de-vigged fair probability from **every book except B**
2. Discard books with overround > 1.12
3. Require **at least 5 remaining books** — otherwise skip the evaluation and log the reason
4. Take the **median**, not the mean (outlier robustness is the entire point)

**Critical:** excluding B from its own consensus is not optional. Including it drags the consensus toward the outlier and systematically understates EV. Write a unit test that fails if B is included.

### 3. Expected value

Given consensus fair probability `p` and book B's decimal odds `d`:

```
EV     = p × (d - 1) - (1 - p)
EV_pct = EV × 100
```

Flag threshold: `EV_pct >= 2.0`. Configurable, but default 2.0 — anything lower is inside the noise of a consensus anchor that has no Pinnacle in it.

### 4. Position sizing (recorded, never acted on)

```
kelly_full = (p × d - 1) / (d - 1)
kelly_used = min(0.25 × kelly_full, 0.02)    // quarter Kelly, capped at 2% bankroll
```

Paper-tracking only. Nothing in this system ever places a wager.

### 5. CLV — the actual scoreboard

At game start, compute consensus fair probability from the final snapshot → `p_close`, then `d_close = 1 / p_close`.

For each signal flagged at price `d_signal`:
```
CLV_pct    = (d_signal / d_close - 1) × 100
beat_close = d_signal > d_close
```

**This is the only metric that matters.** Win rate is pure noise at any sample size I will reach in one season. Do not build a win-rate display that competes with this for attention.

---

## Data model (Postgres via Drizzle)

Snapshots are **append-only and immutable**. Never update, never delete. The accumulated snapshot history is the real asset here — it is worth more than the code, and it cannot be regenerated.

```
events(event_id PK, sport_key, home_team, away_team, commence_time,
       closing_captured_at, missed_close bool, settled_at, winner)

snapshots(id PK, captured_at, event_id FK, bookmaker, market, outcome,
          price_decimal, book_overround, credits_charged)
  index (event_id, captured_at), (captured_at)

signals(id PK, detected_at, event_id FK, bookmaker, outcome,
        book_decimal, consensus_fair_prob, n_books_in_consensus,
        ev_pct, kelly_used, devig_method)

closing_lines(event_id FK, outcome, closing_fair_prob, closing_decimal,
              captured_at, n_books)

credit_ledger(id PK, called_at, endpoint, sport_key, credits_charged,
              requests_remaining_header, daily_running_total)

scheduler_state(sport_key PK, last_polled_at, last_tier)
```

The HTTP server connects with a **read-only Postgres role**. This is not paranoia — it's what guarantees the snapshot history survives the night I'm tired and want to "just fix" a bad row from the dashboard.

---

## Build order

**Phase 1 — Pipeline.** CreditGuard → API client with header parsing → `/events` discovery → scheduler with persisted state → snapshot storage → closing capture + missed-close detection. Deploy to Railway. Run **three days on MLB alone** before touching Phase 2. Verify actual credit burn matches projection.

**Phase 2 — Math engine.** De-vig (both methods, unit tested against hand-computed fixtures) → consensus builder → EV calculator → signal logging → CLV grading job triggered after each game starts.

**Phase 3 — Dashboard.** Password-protected, server-rendered, no framework beyond Fastify + templates. Two views: live signals sorted by EV%, and the CLV scorecard. Plain HTML. Zero styling effort.

---

## Validation harness (Phase 2, not later)

A `report` CLI command, mirrored on the dashboard:

- Signals flagged, broken out by sport and by bookmaker
- **% beating the closing line** — displayed largest and first
- Mean and median CLV%
- EV% at flag time vs. realized CLV%, bucketed (this is how I find out if my threshold is calibrated)
- Credit burn: month-to-date, daily average, projected month-end
- Missed closing captures
- Database size vs. plan headroom

**Pre-committed decision rule:** if after 300+ graded signals the beat-close rate is below 52%, or mean CLV is negative, the approach has failed and I stop.

Build the report so that verdict is impossible to rationalize away. No hedging copy, no "small sample" caveats next to a bad number, no alternative metrics offered as consolation.

---

## Known unsolved problems — surface these, do not silently guess

- **Postponed / suspended games.** MLB rain delays will hit constantly. What counts as a "closing line" for a game that starts four hours late? Ask me before implementing.
- **Books vanishing mid-day** from the API response. Does consensus membership change retroactively for already-flagged signals?
- **Suspended markets** returning stale prices. How do we distinguish a line that hasn't moved because it's frozen from one that hasn't moved because it's stable?

These are methodological decisions, not implementation details.

---

## Ground rules for you as the implementer

- Ask before adding any dependency, sport, market, or region
- Ask before any change that increases credit burn
- Write the tests for de-vig and consensus-exclusion **before** the implementation
- If you're unsure whether something is in scope, it isn't — ask
- Do not build UI during Phase 1 or 2. I will be tempted to ask for it. Push back.
- The HTTP server never writes to the database and never calls the odds API. If you find yourself wanting it to, stop and tell me why.

---

## Setup checklist (do this with me before coding)

1. I sign up at the-odds-api.com, free tier, key arrives by email
2. Railway project created, Postgres addon provisioned
3. `ODDS_API_KEY`, `DATABASE_URL`, `DASHBOARD_PASSWORD` set in Railway
4. Read-only Postgres role created for the server
5. `CREDIT_DAILY_CEILING=60` for dev

**Start by scaffolding the repo and building CreditGuard with tests. Show me that before anything else.**