import type { Db } from "./client.js";
import { signals } from "./schema.js";
import type { SignalRow } from "../core/signalDetector.js";

/** Append-only insert, mirroring snapshots — a signal is never revised after detection. */
export async function insertSignals(db: Db, rows: SignalRow[]): Promise<void> {
  if (rows.length === 0) return;
  await db.insert(signals).values(rows);
}
