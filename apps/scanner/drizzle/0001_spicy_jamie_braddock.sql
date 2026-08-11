-- FIX 3: renormalized consensus. New columns must be nullable first because
-- existing signals rows predate them; backfilled with a neutral placeholder
-- since legacy signal rows are about to be superseded by `pnpm replay`
-- anyway (replay truncates `signals` and recomputes everything from
-- `snapshots`, which this migration never touches).
ALTER TABLE "signals" ADD COLUMN "consensus_raw_prob" double precision;--> statement-breakpoint
ALTER TABLE "signals" ADD COLUMN "consensus_raw_sum" double precision;--> statement-breakpoint
UPDATE "signals" SET "consensus_raw_prob" = "consensus_fair_prob", "consensus_raw_sum" = 1
  WHERE "consensus_raw_prob" IS NULL;--> statement-breakpoint
ALTER TABLE "signals" ALTER COLUMN "consensus_raw_prob" SET NOT NULL;--> statement-breakpoint
ALTER TABLE "signals" ALTER COLUMN "consensus_raw_sum" SET NOT NULL;--> statement-breakpoint

-- FIX 1: is_in_play. Added nullable, backfilled from events.commence_time,
-- then locked to NOT NULL. Never touches price/outcome/bookmaker data —
-- snapshots rows themselves are untouched by this migration.
ALTER TABLE "snapshots" ADD COLUMN "is_in_play" boolean;--> statement-breakpoint
UPDATE "snapshots" SET "is_in_play" = ("snapshots"."captured_at" > "events"."commence_time")
  FROM "events"
  WHERE "events"."event_id" = "snapshots"."event_id" AND "snapshots"."is_in_play" IS NULL;--> statement-breakpoint
ALTER TABLE "snapshots" ALTER COLUMN "is_in_play" SET NOT NULL;--> statement-breakpoint

-- FIX 5: dashboard visibility.
CREATE VIEW "public"."signals_view" AS (select "signals"."id", "signals"."detected_at", "signals"."event_id", "events"."commence_time", "signals"."detected_at" > "events"."commence_time" as "is_in_play", "signals"."bookmaker", "signals"."outcome", "signals"."book_decimal", "signals"."consensus_fair_prob", "signals"."consensus_raw_prob", "signals"."consensus_raw_sum", "signals"."n_books_in_consensus", "signals"."ev_pct", "signals"."kelly_used", "signals"."devig_method" from "signals" inner join "events" on "events"."event_id" = "signals"."event_id");
