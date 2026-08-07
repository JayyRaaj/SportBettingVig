import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";
import * as schema from "./schema.js";

/**
 * Read-write connection — used by the scheduler/poller process only.
 * prompt.md: "The HTTP server never writes to the database" — the server
 * must use createReadOnlyDb() below, connected through a read-only Postgres
 * role, not this one.
 */
export function createDb(databaseUrl: string) {
  const client = postgres(databaseUrl);
  return drizzle(client, { schema });
}

export type Db = ReturnType<typeof createDb>;
