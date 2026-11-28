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
