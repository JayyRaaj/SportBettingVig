import {
  boolean,
  doublePrecision,
  index,
  integer,
  pgTable,
  pgView,
  primaryKey,
  serial,
  text,
  timestamp,
} from "drizzle-orm/pg-core";
import { eq, sql } from "drizzle-orm";

// Mirrors prompt.md "Data model (Postgres via Drizzle)" exactly. Snapshots
// are append-only and immutable — nothing in this codebase should ever
// UPDATE or DELETE a row in `snapshots`. All timestamps are stored UTC
// (prompt.md "Time"); display-timezone conversion to America/Phoenix
// happens only in the dashboard layer.

export const events = pgTable("events", {
  eventId: text("event_id").primaryKey(), // The Odds API's event id
  sportKey: text("sport_key").notNull(),
  homeTeam: text("home_team").notNull(),
  awayTeam: text("away_team").notNull(),
  commenceTime: timestamp("commence_time", { withTimezone: true }).notNull(),
  closingCapturedAt: timestamp("closing_captured_at", { withTimezone: true }),
  missedClose: boolean("missed_close").notNull().default(false),
  settledAt: timestamp("settled_at", { withTimezone: true }),
  winner: text("winner"),
});

export const snapshots = pgTable(
  "snapshots",
  {
    id: serial("id").primaryKey(),
    capturedAt: timestamp("captured_at", { withTimezone: true }).notNull(),
    eventId: text("event_id")
      .notNull()
      .references(() => events.eventId),
    bookmaker: text("bookmaker").notNull(),
    market: text("market").notNull(), // "h2h" in Phase 1
    outcome: text("outcome").notNull(),
    priceDecimal: doublePrecision("price_decimal").notNull(),
    bookOverround: doublePrecision("book_overround").notNull(),
    creditsCharged: integer("credits_charged").notNull(),
    // true when captured_at is after the event's commence_time at capture
    // time. In-play snapshots are kept (never dropped) but must never reach
    // consensus/signal generation — see core/inPlay.ts.
    isInPlay: boolean("is_in_play").notNull(),
  },
  (table) => [
    index("snapshots_event_captured_idx").on(table.eventId, table.capturedAt),
    index("snapshots_captured_idx").on(table.capturedAt),
  ],
);

export const signals = pgTable("signals", {
  id: serial("id").primaryKey(),
  detectedAt: timestamp("detected_at", { withTimezone: true }).notNull(),
  eventId: text("event_id")
    .notNull()
    .references(() => events.eventId),
  bookmaker: text("bookmaker").notNull(),
  outcome: text("outcome").notNull(),
  bookDecimal: doublePrecision("book_decimal").notNull(),
  // Renormalized so that, per market, consensus_fair_prob across outcomes
  // sums to exactly 1 (math spec FIX 3). consensus_raw_prob/consensus_raw_sum
  // preserve the pre-normalization values for auditing book disagreement.
  consensusFairProb: doublePrecision("consensus_fair_prob").notNull(),
  consensusRawProb: doublePrecision("consensus_raw_prob").notNull(),
  consensusRawSum: doublePrecision("consensus_raw_sum").notNull(),
  nBooksInConsensus: integer("n_books_in_consensus").notNull(),
  evPct: doublePrecision("ev_pct").notNull(),
  kellyUsed: doublePrecision("kelly_used").notNull(),
  devigMethod: text("devig_method").notNull(), // "multiplicative" | "power"
});

export const closingLines = pgTable(
  "closing_lines",
  {
    eventId: text("event_id")
      .notNull()
      .references(() => events.eventId),
    outcome: text("outcome").notNull(),
    closingFairProb: doublePrecision("closing_fair_prob").notNull(),
    closingDecimal: doublePrecision("closing_decimal").notNull(),
    capturedAt: timestamp("captured_at", { withTimezone: true }).notNull(),
    nBooks: integer("n_books").notNull(),
  },
  (table) => [primaryKey({ columns: [table.eventId, table.outcome] })],
);

export const creditLedger = pgTable("credit_ledger", {
  id: serial("id").primaryKey(),
  calledAt: timestamp("called_at", { withTimezone: true }).notNull(),
  endpoint: text("endpoint").notNull(),
  sportKey: text("sport_key"),
  creditsCharged: integer("credits_charged").notNull(),
  requestsRemainingHeader: integer("requests_remaining_header"),
  dailyRunningTotal: integer("daily_running_total").notNull(),
});

export const schedulerState = pgTable("scheduler_state", {
  sportKey: text("sport_key").primaryKey(),
  lastPolledAt: timestamp("last_polled_at", { withTimezone: true }).notNull(),
  lastTier: text("last_tier").notNull(),
});

// FIX 4/5: one row per exclusion reason per `replay` (or live tick) run, so
// `pnpm report` can show which eligibility filter is doing the work without
// requiring every individual exclusion to be retained.
export const exclusionLog = pgTable("exclusion_log", {
  id: serial("id").primaryKey(),
  runAt: timestamp("run_at", { withTimezone: true }).notNull(),
  source: text("source").notNull(), // "replay" | "live"
  reason: text("reason").notNull(),
  count: integer("count").notNull(),
});

// FIX 5 (dashboard visibility): a signal on its own doesn't show which event
// it belongs to or whether it was accidentally evaluated in-play — a prior
// debugging cycle was lost to a hidden doubleheader. This view joins in the
// event context every signal listing should show by default.
export const signalsView = pgView("signals_view").as((qb) =>
  qb
    .select({
      id: signals.id,
      detectedAt: signals.detectedAt,
      eventId: signals.eventId,
      commenceTime: events.commenceTime,
      isInPlay: sql<boolean>`${signals.detectedAt} > ${events.commenceTime}`.as("is_in_play"),
      bookmaker: signals.bookmaker,
      outcome: signals.outcome,
      bookDecimal: signals.bookDecimal,
      consensusFairProb: signals.consensusFairProb,
      consensusRawProb: signals.consensusRawProb,
      consensusRawSum: signals.consensusRawSum,
      nBooksInConsensus: signals.nBooksInConsensus,
      evPct: signals.evPct,
      kellyUsed: signals.kellyUsed,
      devigMethod: signals.devigMethod,
    })
    .from(signals)
    .innerJoin(events, eq(events.eventId, signals.eventId)),
);
