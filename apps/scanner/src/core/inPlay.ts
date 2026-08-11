// FIX 1 (remediation spec): the single predicate deciding whether a price
// observation is pregame or in-play. Shared by snapshot storage and signal
// generation so the two can never drift apart.
export function isInPlay(capturedAt: Date, commenceTime: Date): boolean {
  return capturedAt.getTime() > commenceTime.getTime();
}
