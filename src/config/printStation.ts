/** Shared FF Print Station download and guide details. Update this file when a new installer ships. */

export const PRINT_STATION_VERSION = '1.0.6';

export const PRINT_STATION_DOWNLOAD_URL =
  'https://qzktj05kqwcjw8th.public.blob.vercel-storage.com/print-station/FFPrintStation-Setup.exe';

export const PRINT_STATION_DOWNLOAD_FILENAME = 'FFPrintStation-Setup.exe';

export const PRINT_STATION_DOWNLOAD_SIZE_LABEL = '~55 MB';

export const PRINT_STATION_GUIDE_PATH = '/print-station';

export const PRINT_STATION_PAIRING_PATH = '/?printStations=1';

export function isPrintStationGuidePath(pathname: string): boolean {
  const path = pathname.replace(/\/+$/, '') || '/';
  return path === PRINT_STATION_GUIDE_PATH;
}
