export interface OddsApiSport {
  key: string;
  group: string;
  title: string;
  description: string;
  active: boolean;
  has_outrights: boolean;
}

export interface OddsApiEvent {
  id: string;
  sport_key: string;
  sport_title: string;
  commence_time: string; // ISO 8601, UTC
  home_team: string;
  away_team: string;
}

export interface OddsApiOutcome {
  name: string;
  price: number; // decimal odds (Phase 1 always requests oddsFormat=decimal)
}

export interface OddsApiMarket {
  key: string; // "h2h" in Phase 1
  last_update: string;
  outcomes: OddsApiOutcome[];
}

export interface OddsApiBookmaker {
  key: string;
  title: string;
  last_update: string;
  markets: OddsApiMarket[];
}

export interface OddsApiOddsEvent extends OddsApiEvent {
  bookmakers: OddsApiBookmaker[];
}

export interface GetOddsResult {
  events: OddsApiOddsEvent[];
  creditsCharged: number;
  requestsUsedHeader: number | null;
  requestsRemainingHeader: number | null;
}
