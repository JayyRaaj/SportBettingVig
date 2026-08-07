import Fastify, { type FastifyInstance } from "fastify";
import type { Db } from "../db/client.js";
import { CreditGuard } from "../credit/creditGuard.js";
import type { SchedulerStateStore } from "../schedule/schedulerState.js";
import { getStatusSnapshot } from "./status.js";

export interface HttpServerDeps {
  db: Db;
  creditGuard: CreditGuard;
  schedulerStateStore: SchedulerStateStore;
  statusToken: string;
}

/**
 * Minimal read-only ops endpoint — not the Phase 3 dashboard. Never writes
 * to the database, never calls the odds API (prompt.md constraint on the
 * HTTP server side of this single process).
 */
export function buildHttpServer(deps: HttpServerDeps): FastifyInstance {
  const app = Fastify({ logger: false });

  app.get("/status", async (request, reply) => {
    const token = request.headers["x-status-token"];
    if (token !== deps.statusToken) {
      return reply.code(401).send({ error: "unauthorized" });
    }
    return getStatusSnapshot(deps.db, deps.creditGuard, deps.schedulerStateStore);
  });

  return app;
}
