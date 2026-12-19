/**
 * Extract the 10-char share code from a share-link request.
 *
 * Guests reach the function as:
 *   /functions/v1/share-link/<code>
 *   /functions/v1/share-link/<code>/<prettyFilename>
 *   /functions/v1/share-link?c=<code>
 *   /functions/v1/share-link?code=<code>
 *
 * The pretty filename is ignored for lookup; the first path segment after
 * `share-link/` is the code.
 */

export const SHARE_LINK_CODE_PATTERN = /^[a-f0-9]{10}$/;

export const parseShareLinkCode = (input: string | URL): string => {
  const url = typeof input === 'string'
    ? new URL(input, 'https://photo.funframephoto.com')
    : input;

  const fromQuery = (
    url.searchParams.get('c')
    || url.searchParams.get('code')
    || ''
  ).trim().toLowerCase();
  if (fromQuery) return fromQuery;

  const segments = url.pathname.split('/').filter(Boolean);
  const shareLinkIdx = segments.lastIndexOf('share-link');
  if (shareLinkIdx >= 0) {
    return (segments[shareLinkIdx + 1] || '').toLowerCase();
  }

  const first = (segments[0] || '').toLowerCase();
  return SHARE_LINK_CODE_PATTERN.test(first) ? first : '';
};
