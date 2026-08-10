import { and, count, eq, sql } from "drizzle-orm";
import type { Db } from "./client.js";
import { closingLines, events, signals } from "./schema.js";
import type { GradedSignalRow } from "../core/report.js";

/** Every signal joined to its closing line, split into graded (closing line exists) vs not yet. */
export async function fetchGradedSignals(
  db: Db,
): Promise<{ graded: GradedSignalRow[]; ungradedCount: number }> {
  const rows = await db
    .select({
      sportKey: events.sportKey,
      bookmaker: signals.bookmaker,
      evPct: signals.evPct,
      bookDecimal: signals.bookDecimal,
      closingDecimal: closingLines.closingDecimal,
    })
    .from(signals)
    .innerJoin(events, eq(events.eventId, signals.eventId))
    .leftJoin(
      closingLines,
      and(eq(closingLines.eventId, signals.eventId), eq(closingLines.outcome, signals.outcome)),
    );

  const graded: GradedSignalRow[] = [];
  let ungradedCount = 0;

  for (const row of rows) {
    if (row.closingDecimal === null) {
      ungradedCount++;
      continue;
    }
    const clvPct = (row.bookDecimal / row.closingDecimal - 1) * 100;
    graded.push({
      sportKey: row.sportKey,
      bookmaker: row.bookmaker,
      evPct: row.evPct,
      clvPct,
      beatClose: row.bookDecimal > row.closingDecimal,
    });
  }

  return { graded, ungradedCount };
}

export async function fetchMissedCloseCount(db: Db): Promise<number> {
  const [row] = await db.select({ value: count() }).from(events).where(eq(events.missedClose, true));
  return row?.value ?? 0;
}

export async function fetchDbSizeBytes(db: Db): Promise<number | null> {
  const result = await db.execute<{ size: number }>(sql`select pg_database_size(current_database()) as size`);
  const row = result[0] as { size: number | string } | undefined;
  if (!row) return null;
  return typeof row.size === "string" ? Number(row.size) : row.size;
}
