CREATE TABLE IF NOT EXISTS "closing_lines" (
	"event_id" text NOT NULL,
	"outcome" text NOT NULL,
	"closing_fair_prob" double precision NOT NULL,
	"closing_decimal" double precision NOT NULL,
	"captured_at" timestamp with time zone NOT NULL,
	"n_books" integer NOT NULL,
	CONSTRAINT "closing_lines_event_id_outcome_pk" PRIMARY KEY("event_id","outcome")
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "credit_ledger" (
	"id" serial PRIMARY KEY NOT NULL,
	"called_at" timestamp with time zone NOT NULL,
	"endpoint" text NOT NULL,
	"sport_key" text,
	"credits_charged" integer NOT NULL,
	"requests_remaining_header" integer,
	"daily_running_total" integer NOT NULL
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "events" (
	"event_id" text PRIMARY KEY NOT NULL,
	"sport_key" text NOT NULL,
	"home_team" text NOT NULL,
	"away_team" text NOT NULL,
	"commence_time" timestamp with time zone NOT NULL,
	"closing_captured_at" timestamp with time zone,
	"missed_close" boolean DEFAULT false NOT NULL,
	"settled_at" timestamp with time zone,
	"winner" text
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "scheduler_state" (
	"sport_key" text PRIMARY KEY NOT NULL,
	"last_polled_at" timestamp with time zone NOT NULL,
	"last_tier" text NOT NULL
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "signals" (
	"id" serial PRIMARY KEY NOT NULL,
	"detected_at" timestamp with time zone NOT NULL,
	"event_id" text NOT NULL,
	"bookmaker" text NOT NULL,
	"outcome" text NOT NULL,
	"book_decimal" double precision NOT NULL,
	"consensus_fair_prob" double precision NOT NULL,
	"n_books_in_consensus" integer NOT NULL,
	"ev_pct" double precision NOT NULL,
	"kelly_used" double precision NOT NULL,
	"devig_method" text NOT NULL
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "snapshots" (
	"id" serial PRIMARY KEY NOT NULL,
	"captured_at" timestamp with time zone NOT NULL,
	"event_id" text NOT NULL,
	"bookmaker" text NOT NULL,
	"market" text NOT NULL,
	"outcome" text NOT NULL,
	"price_decimal" double precision NOT NULL,
	"book_overround" double precision NOT NULL,
	"credits_charged" integer NOT NULL
);
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "closing_lines" ADD CONSTRAINT "closing_lines_event_id_events_event_id_fk" FOREIGN KEY ("event_id") REFERENCES "public"."events"("event_id") ON DELETE no action ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "signals" ADD CONSTRAINT "signals_event_id_events_event_id_fk" FOREIGN KEY ("event_id") REFERENCES "public"."events"("event_id") ON DELETE no action ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "snapshots" ADD CONSTRAINT "snapshots_event_id_events_event_id_fk" FOREIGN KEY ("event_id") REFERENCES "public"."events"("event_id") ON DELETE no action ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "snapshots_event_captured_idx" ON "snapshots" USING btree ("event_id","captured_at");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "snapshots_captured_idx" ON "snapshots" USING btree ("captured_at");