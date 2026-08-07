// Hard limits from prompt.md "API parameters (Phase 1)". These are not
// configuration knobs — widening any of them changes credit cost per call
// and requires asking the user first, so they're baked in as constants
// rather than passed through as caller-supplied params.

export const PHASE1_SPORT_KEYS = ["baseball_mlb", "basketball_wnba"] as const;
export type Phase1SportKey = (typeof PHASE1_SPORT_KEYS)[number];

export const PHASE1_MARKETS = ["h2h"] as const;
export const PHASE1_REGIONS = ["us"] as const;
export const PHASE1_ODDS_FORMAT = "decimal" as const;

export function isPhase1SportKey(value: string): value is Phase1SportKey {
  return (PHASE1_SPORT_KEYS as readonly string[]).includes(value);
}
