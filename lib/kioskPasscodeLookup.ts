/**
 * Helpers for opening the kiosk by passcode (Section C of the Snowflake safety SQL).
 * Pure, no Supabase client, so they can be unit tested.
 */

/** The database function is not installed yet (PostgREST PGRST202, or Postgres 42883). */
export const isMissingFunctionError = (
  error: { code?: string | null; message?: string | null } | null | undefined,
): boolean => {
  if (!error) return false;
  if (error.code === 'PGRST202' || error.code === '42883') return true;
  const msg = error.message || '';
  return /could not find the function/i.test(msg) || /function .* does not exist/i.test(msg);
};

/** A read was refused by column/table privileges (Postgres 42501). */
export const isPermissionDeniedError = (
  error: { code?: string | null; message?: string | null } | null | undefined,
): boolean => {
  if (!error) return false;
  if (error.code === '42501') return true;
  return /permission denied/i.test(error.message || '');
};

/**
 * Remove one column from a comma-separated select list.
 */
export const withoutColumn = (columns: string, column: string): string =>
  columns
    .split(',')
    .map((c) => c.trim())
    .filter((c) => c.length > 0 && c !== column)
    .join(', ');

/** rpc('get_event_by_passcode') returns a set (array). Take the first row, or null. */
export const firstRpcRow = (data: unknown): Record<string, unknown> | null => {
  if (Array.isArray(data)) return (data[0] as Record<string, unknown> | undefined) ?? null;
  if (data && typeof data === 'object') return data as Record<string, unknown>;
  return null;
};

/**
 * The kiosk sends event.passcode to enqueue_print_job. The lookup is an exact match on active events,
 * so the code the kiosk was opened with is the event's passcode. Use it when the row does not carry
 * the passcode (for example a read that left the column out).
 */
export const withOpenedPasscode = <T extends { passcode?: string | null }>(row: T, openedWith: string): T =>
  row.passcode ? row : { ...row, passcode: openedWith };
