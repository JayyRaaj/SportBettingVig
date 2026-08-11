import { loadEnv } from "../config/loadEnv.js";
loadEnv();

import { sql } from "drizzle-orm";
import { createDb } from "../db/client.js";

function requireEnv(name: string): string {
  const value = process.env[name];
  if (!value) throw new Error(`Missing required env var ${name}`);
  return value;
}

interface AgreementRow extends Record<string, unknown> {
  book_a: string;
  book_b: string;
  total: number;
  matching: number;
  agreement_pct: number;
}

/**
 * FIX 2 verification: finds bookmaker pairs whose prices agree on the same
 * (event, captured_at, market, outcome) more than 95% of the time — the
 * signature of a white-label relationship like lowvig/betonlineag. Run
 * before finalizing BOOK_ENTITY_MAP (config/bookEntityMap.ts) so any other
 * >95%-agreement pair gets added, not just the one already known.
 */
async function main(): Promise<void> {
  const databaseUrl = requireEnv("DATABASE_URL");
  const db = createDb(databaseUrl);

  try {
    const rows = await db.execute<AgreementRow>(sql`
      WITH paired AS (
        SELECT
          s1.bookmaker AS book_a,
          s2.bookmaker AS book_b,
          COUNT(*) AS total,
          COUNT(*) FILTER (WHERE s1.price_decimal = s2.price_decimal) AS matching
        FROM snapshots s1
        JOIN snapshots s2
          ON s1.event_id = s2.event_id
         AND s1.captured_at = s2.captured_at
         AND s1.market = s2.market
         AND s1.outcome = s2.outcome
         AND s1.bookmaker < s2.bookmaker
        GROUP BY s1.bookmaker, s2.bookmaker
      )
      SELECT book_a, book_b, total, matching,
             ROUND(100.0 * matching / NULLIF(total, 0), 2) AS agreement_pct
      FROM paired
      WHERE total >= 20
      ORDER BY agreement_pct DESC, total DESC
    `);

    console.log("bookmaker_a, bookmaker_b, paired_rows, matching_price_rows, agreement_pct");
    for (const row of rows) {
      console.log(`${row.book_a}, ${row.book_b}, ${row.total}, ${row.matching}, ${row.agreement_pct}%`);
    }

    const above95 = rows.filter((r) => Number(r.agreement_pct) > 95);
    console.log("");
    console.log(`${above95.length} pair(s) above 95% agreement (>=20 paired rows):`);
    for (const row of above95) {
      console.log(`  ${row.book_a} <-> ${row.book_b}: ${row.agreement_pct}%`);
    }
  } finally {
    await db.$client.end();
  }
}

main()
  .then(() => process.exit(0))
  .catch((err) => {
    console.error("[duplicate-detection] fatal:", err);
    process.exit(1);
  });
