/**
 * Pretty guest download names: `<Event-Name>-<NNN>.jpg`
 * e.g. Sonoma-County-Alano-Club-Holiday-002.jpg
 *
 * Sequence numbers are zero-padded when photo_seq is present. If photo_seq is
 * missing (SQL not applied yet, or the row is still null), a short clean suffix
 * such as the share_code is used instead.
 */

const DEFAULT_EVENT_SLUG = 'Fun-Frame-Photo';
const DEFAULT_SUFFIX = 'photo';

export const sanitizeEventNameForFilename = (eventName: string | null | undefined): string => {
  const cleaned = String(eventName || '')
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^A-Za-z0-9]+/g, '-')
    .replace(/-{2,}/g, '-')
    .replace(/^-+|-+$/g, '');
  return cleaned || DEFAULT_EVENT_SLUG;
};

const sanitizeExt = (ext: string | null | undefined): string => {
  const cleaned = String(ext || 'jpg').replace(/^\./, '').toLowerCase().replace(/[^a-z0-9]/g, '');
  return cleaned || 'jpg';
};

const suffixFromSeqOrCode = (seqOrCode: number | string | null | undefined): string => {
  if (typeof seqOrCode === 'number' && Number.isFinite(seqOrCode) && seqOrCode > 0) {
    return String(Math.floor(seqOrCode)).padStart(3, '0');
  }
  if (typeof seqOrCode === 'string') {
    const trimmed = seqOrCode.trim();
    if (/^\d+$/.test(trimmed)) {
      const n = parseInt(trimmed, 10);
      if (n > 0) return String(n).padStart(3, '0');
    }
    const clean = trimmed.replace(/[^A-Za-z0-9]/g, '').slice(0, 12);
    if (clean) return clean;
  }
  return DEFAULT_SUFFIX;
};

/** Build `<Event-Name>-<NNN>.<ext>` (or a short clean suffix when seq is missing). */
export const buildPrettyPhotoFilename = (
  eventName: string | null | undefined,
  seqOrCode: number | string | null | undefined,
  ext: string | null | undefined = 'jpg'
): string => `${sanitizeEventNameForFilename(eventName)}-${suffixFromSeqOrCode(seqOrCode)}.${sanitizeExt(ext)}`;
