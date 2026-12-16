/**
 * Keeps the admin events list in step after a save without reloading everything.
 * Pure so it can be unit tested.
 */

export interface EventListLike {
  id: string;
  isActive: boolean;
  startDatetime?: string | null;
  endDatetime?: string | null;
  prompts?: unknown[];
}

/** The list shows an event as inactive outside its start/end window, same rule as the loaders. */
export const effectiveIsActive = (
  event: { isActive: boolean; startDatetime?: string | null; endDatetime?: string | null },
  now: Date = new Date(),
): boolean => {
  let active = event.isActive;
  if (event.endDatetime && now > new Date(event.endDatetime)) active = false;
  if (event.startDatetime && now < new Date(event.startDatetime)) active = false;
  return active;
};

/**
 * Replace the saved event in the list (keeping the list's own fields such as owner name and its
 * prompts placeholder) or put a brand new one first. `extras` fills list-only fields for a new event.
 */
export const mergeSavedEventIntoList = <T extends EventListLike>(
  list: T[],
  saved: T,
  extras: Partial<T> = {},
  now: Date = new Date(),
): T[] => {
  const index = list.findIndex((item) => item.id === saved.id);
  if (index === -1) {
    const created = { ...saved, ...extras, prompts: [] as unknown[] } as T;
    created.isActive = effectiveIsActive(created, now);
    return [created, ...list];
  }
  const existing = list[index];
  const merged = { ...existing, ...saved, prompts: existing.prompts ?? [] } as T;
  merged.isActive = effectiveIsActive(merged, now);
  const next = list.slice();
  next[index] = merged;
  return next;
};

/**
 * Sort the admin events list by the event date (newest or oldest first).
 * Events with the same date, or no usable date, fall back to name A–Z. Returns a new array.
 */
export type EventDateSort = 'newest' | 'oldest';

const eventDateValue = (event: { date?: string | null; startDatetime?: string | null }): number | null => {
  const raw = event.date || event.startDatetime;
  if (!raw) return null;
  // A plain YYYY-MM-DD date is read as that calendar day, not shifted by the browser's timezone.
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(raw);
  const t = m ? new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3])).getTime() : new Date(raw).getTime();
  return Number.isNaN(t) ? null : t;
};

export const sortEventsByDate = <T extends { date?: string | null; startDatetime?: string | null; name?: string }>(
  list: T[],
  direction: EventDateSort = 'newest',
): T[] =>
  list.slice().sort((a, b) => {
    const ta = eventDateValue(a);
    const tb = eventDateValue(b);
    if (ta !== null && tb !== null && ta !== tb) return direction === 'newest' ? tb - ta : ta - tb;
    if (ta === null && tb !== null) return 1;
    if (tb === null && ta !== null) return -1;
    return (a.name || '').localeCompare(b.name || '');
  });
