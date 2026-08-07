import {
  boolean,
  doublePrecision,
  index,
  integer,
  pgTable,
  primaryKey,
  serial,
  text,
  timestamp,
} from "drizzle-orm/pg-core";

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
  consensusFairProb: doublePrecision("consensus_fair_prob").notNull(),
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
