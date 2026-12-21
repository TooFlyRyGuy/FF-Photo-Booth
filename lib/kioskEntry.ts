/** Public guest entry URLs must load without waiting on a login/session check. */
export function isPublicKioskEntry(search: string): boolean {
  const params = new URLSearchParams(search.startsWith('?') ? search.slice(1) : search);
  return Boolean(params.get('kiosk') || params.get('access'));
}

export function readPublicKioskParams(search: string): { kioskPasscode: string | null; accessToken: string | null } {
  const params = new URLSearchParams(search.startsWith('?') ? search.slice(1) : search);
  return {
    kioskPasscode: params.get('kiosk'),
    accessToken: params.get('access'),
  };
}
