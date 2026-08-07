import { CreditGuard } from "../credit/creditGuard.js";
import type { CallReason } from "../credit/types.js";
import {
  PHASE1_MARKETS,
  PHASE1_ODDS_FORMAT,
  PHASE1_REGIONS,
  PHASE1_SPORT_KEYS,
  isPhase1SportKey,
  type Phase1SportKey,
} from "../config/phase1.js";
import { CreditRefusalError, OddsApiError } from "./errors.js";
import type { GetOddsResult, OddsApiEvent, OddsApiOddsEvent, OddsApiSport } from "./types.js";

const DEFAULT_BASE_URL = "https://api.the-odds-api.com/v4";

export interface OddsApiClientConfig {
  apiKey: string;
  baseUrl?: string;
}

/**
 * Thin wrapper over The Odds API. /sports and /events are free and go
 * straight through; /odds is credit-gated through CreditGuard on the way in
 * and reconciled against the response headers on the way out (prompt.md
 * "Hard constraint: the credit budget").
 *
 * Phase 1 markets/regions are not caller-supplied params — they're fixed to
 * h2h/us here so nothing can silently double a call's cost.
 */
export class OddsApiClient {
  constructor(
    private readonly config: OddsApiClientConfig,
    private readonly creditGuard: CreditGuard,
    private readonly fetchImpl: typeof fetch = fetch,
    private readonly now: () => Date = () => new Date(),
  ) {}

  async getSports(): Promise<OddsApiSport[]> {
    return this.freeRequest<OddsApiSport[]>("/sports");
  }

  async getEvents(sportKey: Phase1SportKey): Promise<OddsApiEvent[]> {
    this.assertPhase1Sport(sportKey);
    return this.freeRequest<OddsApiEvent[]>(`/sports/${sportKey}/events`);
  }

  async getOdds(sportKey: Phase1SportKey, reason: CallReason): Promise<GetOddsResult> {
    this.assertPhase1Sport(sportKey);

    const estimatedCredits = PHASE1_MARKETS.length * PHASE1_REGIONS.length;
    const check = await this.creditGuard.checkBudget(estimatedCredits, reason);
    if (!check.allowed) {
      throw new CreditRefusalError(check.reason ?? `CreditGuard refused ${reason} call for ${sportKey}`);
    }

    const url = this.buildUrl(`/sports/${sportKey}/odds`, {
      apiKey: this.config.apiKey,
      regions: PHASE1_REGIONS.join(","),
      markets: PHASE1_MARKETS.join(","),
      oddsFormat: PHASE1_ODDS_FORMAT,
    });

    const response = await this.fetchImpl(url);
    if (!response.ok) {
      throw new OddsApiError(
        `Odds API /odds request failed for ${sportKey}: ${response.status} ${response.statusText}`,
        response.status,
      );
    }

    const events = (await response.json()) as OddsApiOddsEvent[];
    const requestsUsedHeader = parseHeaderInt(response.headers.get("x-requests-used"));
    const requestsRemainingHeader = parseHeaderInt(response.headers.get("x-requests-remaining"));
    // The API returns the exact cost of this call in x-requests-last (confirmed
    // live, though prompt.md only names the used/remaining headers) — trust it
    // when present. Fall back to the documented formula (markets x regions,
    // free on zero events) for mocked/older responses that don't set it.
    const requestsLastHeader = parseHeaderInt(response.headers.get("x-requests-last"));
    const creditsCharged =
      requestsLastHeader ?? (events.length > 0 ? PHASE1_MARKETS.length * PHASE1_REGIONS.length : 0);

    await this.creditGuard.recordCall({
      calledAt: this.now(),
      endpoint: `/sports/${sportKey}/odds`,
      sportKey,
      creditsCharged,
      requestsRemainingHeader,
    });

    return { events, creditsCharged, requestsUsedHeader, requestsRemainingHeader };
  }

  private assertPhase1Sport(sportKey: string): asserts sportKey is Phase1SportKey {
    if (!isPhase1SportKey(sportKey)) {
      throw new Error(
        `"${sportKey}" is outside the Phase 1 sport list (${PHASE1_SPORT_KEYS.join(", ")}). Ask before adding a sport.`,
      );
    }
  }

  private async freeRequest<T>(path: string): Promise<T> {
    const url = this.buildUrl(path, { apiKey: this.config.apiKey });
    const response = await this.fetchImpl(url);
    if (!response.ok) {
      throw new OddsApiError(`Odds API request failed: ${path} -> ${response.status} ${response.statusText}`, response.status);
    }
    return (await response.json()) as T;
  }

  private buildUrl(path: string, params: Record<string, string>): string {
    const url = new URL(`${this.config.baseUrl ?? DEFAULT_BASE_URL}${path}`);
    for (const [key, value] of Object.entries(params)) {
      url.searchParams.set(key, value);
    }
    return url.toString();
  }
}

function parseHeaderInt(value: string | null): number | null {
  if (value == null) return null;
  const parsed = Number.parseInt(value, 10);
  return Number.isNaN(parsed) ? null : parsed;
}
