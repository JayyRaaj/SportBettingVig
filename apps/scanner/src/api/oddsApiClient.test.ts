import { beforeEach, describe, expect, it, vi } from "vitest";
import { OddsApiClient } from "./oddsApiClient.js";
import { CreditGuard } from "../credit/creditGuard.js";
import { MemoryCreditStore } from "../credit/memoryStore.js";
import { CreditRefusalError, OddsApiError } from "./errors.js";
import type { CreditGuardConfig, Logger } from "../credit/types.js";

const NOW = new Date("2026-08-06T12:00:00.000Z");
const CONFIG: CreditGuardConfig = { dailyCeiling: 60, closingReserve: 6, monthlyQuota: 500 };

function jsonResponse(body: unknown, headers: Record<string, string> = {}, ok = true, status = 200): Response {
  return {
    ok,
    status,
    statusText: ok ? "OK" : "Error",
    headers: { get: (key: string) => headers[key.toLowerCase()] ?? headers[key] ?? null },
    json: async () => body,
  } as unknown as Response;
}

function silentLogger(): Logger {
  return { warn: vi.fn(), info: vi.fn() };
}

function makeClient(fetchImpl: typeof fetch) {
  const guard = new CreditGuard(CONFIG, new MemoryCreditStore(), () => NOW, silentLogger());
  const client = new OddsApiClient({ apiKey: "test-key" }, guard, fetchImpl, () => NOW);
  return { client, guard };
}

describe("OddsApiClient.getSports / getEvents (free endpoints)", () => {
  it("fetches sports without touching CreditGuard", async () => {
    const fetchMock = vi.fn().mockResolvedValue(jsonResponse([{ key: "baseball_mlb" }]));
    const { client } = makeClient(fetchMock as unknown as typeof fetch);

    const sports = await client.getSports();
    expect(sports).toEqual([{ key: "baseball_mlb" }]);
    const calledUrl = new URL(fetchMock.mock.calls[0]?.[0] as string);
    expect(calledUrl.pathname).toBe("/v4/sports");
  });

  it("fetches events for a Phase 1 sport", async () => {
    const fetchMock = vi.fn().mockResolvedValue(jsonResponse([{ id: "abc" }]));
    const { client } = makeClient(fetchMock as unknown as typeof fetch);

    const events = await client.getEvents("baseball_mlb");
    expect(events).toEqual([{ id: "abc" }]);
    const calledUrl = new URL(fetchMock.mock.calls[0]?.[0] as string);
    expect(calledUrl.pathname).toBe("/v4/sports/baseball_mlb/events");
  });

  it("rejects a sport outside the Phase 1 list", async () => {
    const fetchMock = vi.fn();
    const { client } = makeClient(fetchMock as unknown as typeof fetch);

    // @ts-expect-error deliberately passing an out-of-scope sport key
    await expect(client.getEvents("americanfootball_nfl")).rejects.toThrow(/Phase 1 sport list/);
    expect(fetchMock).not.toHaveBeenCalled();
  });
});

describe("OddsApiClient.getOdds", () => {
  it("requests decimal odds, h2h/us only, and records credits charged", async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      jsonResponse(
        [{ id: "evt1", bookmakers: [] }],
        { "x-requests-used": "3", "x-requests-remaining": "497" },
      ),
    );
    const { client, guard } = makeClient(fetchMock as unknown as typeof fetch);

    const result = await client.getOdds("baseball_mlb", "poll");

    const calledUrl = new URL(fetchMock.mock.calls[0]?.[0] as string);
    expect(calledUrl.pathname).toBe("/v4/sports/baseball_mlb/odds");
    expect(calledUrl.searchParams.get("regions")).toBe("us");
    expect(calledUrl.searchParams.get("markets")).toBe("h2h");
    expect(calledUrl.searchParams.get("oddsFormat")).toBe("decimal");

    expect(result.creditsCharged).toBe(1);
    expect(result.requestsUsedHeader).toBe(3);
    expect(result.requestsRemainingHeader).toBe(497);
    expect((await guard.getBurnRate()).todayCredits).toBe(1);
  });

  it("trusts x-requests-last over the formula when the header is present", async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      jsonResponse(
        [{ id: "evt1" }],
        { "x-requests-used": "10", "x-requests-remaining": "490", "x-requests-last": "3" },
      ),
    );
    const { client } = makeClient(fetchMock as unknown as typeof fetch);

    const result = await client.getOdds("baseball_mlb", "poll");
    expect(result.creditsCharged).toBe(3);
  });

  it("charges zero credits when the response has no events", async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      jsonResponse([], { "x-requests-used": "3", "x-requests-remaining": "500" }),
    );
    const { client, guard } = makeClient(fetchMock as unknown as typeof fetch);

    const result = await client.getOdds("basketball_wnba", "poll");
    expect(result.creditsCharged).toBe(0);
    expect((await guard.getBurnRate()).todayCredits).toBe(0);
  });

  it("refuses the call up front when CreditGuard denies budget, without hitting the network", async () => {
    const fetchMock = vi.fn();
    const guard = new CreditGuard(
      { dailyCeiling: 0, closingReserve: 0, monthlyQuota: 500 },
      new MemoryCreditStore(),
      () => NOW,
      silentLogger(),
    );
    const client = new OddsApiClient({ apiKey: "test-key" }, guard, fetchMock as unknown as typeof fetch, () => NOW);

    await expect(client.getOdds("baseball_mlb", "poll")).rejects.toThrow(CreditRefusalError);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("throws OddsApiError on a non-ok response", async () => {
    const fetchMock = vi.fn().mockResolvedValue(jsonResponse({ message: "bad key" }, {}, false, 401));
    const { client } = makeClient(fetchMock as unknown as typeof fetch);

    await expect(client.getOdds("baseball_mlb", "poll")).rejects.toThrow(OddsApiError);
  });

  it("lets a closing_capture call through even when it would exhaust the ordinary poll budget", async () => {
    const guard = new CreditGuard(
      { dailyCeiling: 60, closingReserve: 6, monthlyQuota: 500 },
      new MemoryCreditStore(),
      () => NOW,
      silentLogger(),
    );
    // Burn the poll-only budget (54) first.
    await guard.recordCall({
      calledAt: NOW,
      endpoint: "/odds",
      sportKey: "baseball_mlb",
      creditsCharged: 54,
      requestsRemainingHeader: null,
    });

    const fetchMock = vi.fn().mockResolvedValue(
      jsonResponse([{ id: "evt1" }], { "x-requests-used": "54", "x-requests-remaining": "446" }),
    );
    const client = new OddsApiClient({ apiKey: "test-key" }, guard, fetchMock as unknown as typeof fetch, () => NOW);

    await expect(client.getOdds("baseball_mlb", "poll")).rejects.toThrow(CreditRefusalError);
    const result = await client.getOdds("baseball_mlb", "closing_capture");
    expect(result.creditsCharged).toBe(1);
  });
});
