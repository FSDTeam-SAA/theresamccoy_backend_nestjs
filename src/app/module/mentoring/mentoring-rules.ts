/**
 * Mentoring scheduling rules (proposal journey step 12: "Mentoring Session").
 * Pure, so they are tested without a database.
 */
const HOUR_MS = 3_600_000;
const MINUTE_MS = 60_000;

export interface Slot {
  startsAt: Date;
  durationMinutes: number;
}

export const endsAt = (slot: Slot) =>
  new Date(slot.startsAt.getTime() + slot.durationMinutes * MINUTE_MS);

/** Two sessions clash when their time ranges overlap (touching ends do not). */
export function overlaps(a: Slot, b: Slot) {
  return (
    a.startsAt.getTime() < endsAt(b).getTime() &&
    b.startsAt.getTime() < endsAt(a).getTime()
  );
}

/** A booking can be cancelled by the learner until `cancelHours` before it starts. */
export function canCancel(startsAt: Date, now: Date, cancelHours: number) {
  return startsAt.getTime() - now.getTime() >= cancelHours * HOUR_MS;
}

/** Sessions to remind about: booked, starting within the next `withinHours`. */
export function reminderWindow(now: Date, withinHours = 24) {
  return { from: now, to: new Date(now.getTime() + withinHours * HOUR_MS) };
}

/** Validates a meeting link: https only, no credentials. Returns it normalised. */
export function normaliseMeetingLink(raw?: string | null): string | undefined {
  const value = raw?.trim();
  if (!value) return undefined;
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return undefined;
  }
  if (url.protocol !== 'https:' || url.username || url.password)
    return undefined;
  return url.toString();
}
