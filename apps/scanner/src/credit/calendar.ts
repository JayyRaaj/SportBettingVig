// Day/month boundaries for credit accounting use the UTC calendar, matching
// "store everything in UTC" (prompt.md "Time"). Dashboard display timezone
// (America/Phoenix) is a separate, presentation-only concern.

export function dayKey(date: Date): string {
  return date.toISOString().slice(0, 10); // YYYY-MM-DD
}

export function monthKey(date: Date): string {
  return date.toISOString().slice(0, 7); // YYYY-MM
}

export function daysInMonth(date: Date): number {
  const year = date.getUTCFullYear();
  const month = date.getUTCMonth();
  return new Date(Date.UTC(year, month + 1, 0)).getUTCDate();
}

export function dayOfMonth(date: Date): number {
  return date.getUTCDate();
}

export function dayKeyRange(day: string): { start: Date; end: Date } {
  const start = new Date(`${day}T00:00:00.000Z`);
  const end = new Date(start.getTime() + 24 * 60 * 60 * 1000);
  return { start, end };
}

export function monthKeyRange(month: string): { start: Date; end: Date } {
  const start = new Date(`${month}-01T00:00:00.000Z`);
  const end = new Date(Date.UTC(start.getUTCFullYear(), start.getUTCMonth() + 1, 1));
  return { start, end };
}
