// FIX 2 (remediation spec): lowvig.ag is a BetOnline white-label — same
// operator, same prices, same overround to 16 significant figures. Feeding
// both into a median gives that operator double weight, and it's the
// sharpest book in the pool, so it skews the median hardest. Collapse to a
// single canonical key before any book counts votes in a consensus.
export const BOOK_ENTITY_MAP: Readonly<Record<string, string>> = {
  lowvig: "betonlineag",
};

export function canonicalizeBookmaker(bookmaker: string): string {
  return BOOK_ENTITY_MAP[bookmaker] ?? bookmaker;
}
