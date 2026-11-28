/**
 * Keeps event overlay images in memory on the kiosk.
 *
 * Overlays used to arrive inline in the event row, so compositing never needed the network. Now that
 * they are Storage URLs, the kiosk fetches each one once at start into a Blob and composites from an
 * object URL. A flaky Wi-Fi moment at photo time can no longer cost a guest their overlay, and a failed
 * fetch is retried before giving up. Dependencies are injected so this is unit tested without a browser.
 */

export interface OverlayCacheDeps {
  fetchBlob: (url: string) => Promise<Blob>;
  createObjectUrl: (blob: Blob) => string;
  revokeObjectUrl: (url: string) => void;
  sleep?: (ms: number) => Promise<void>;
  /** Attempts per overlay before giving up (default 3). */
  attempts?: number;
  /** Wait before retry n is retryDelayMs * n (default 400). */
  retryDelayMs?: number;
}

export interface OverlayCache {
  /** The in-memory object URL if this overlay is cached, otherwise the original URL. */
  resolve: (url: string) => string;
  /** Fetch these overlays now (http/https only; inline data URLs need nothing). Never rejects. */
  preload: (urls: Array<string | null | undefined>) => Promise<void>;
  /** Cached object URL, fetching with retries first if needed. Falls back to the original URL. */
  ensure: (url: string) => Promise<string>;
  dispose: () => void;
}

export const isRemoteImageUrl = (value: unknown): value is string =>
  typeof value === 'string' && /^https?:\/\//i.test(value);

export const createOverlayCache = (deps: OverlayCacheDeps): OverlayCache => {
  const sleep = deps.sleep ?? ((ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)));
  const attempts = Math.max(1, deps.attempts ?? 3);
  const retryDelayMs = deps.retryDelayMs ?? 400;
  const cached = new Map<string, string>();
  const inflight = new Map<string, Promise<string | null>>();

  const load = (url: string): Promise<string | null> => {
    const existing = inflight.get(url);
    if (existing) return existing;
    const job = (async () => {
      for (let attempt = 1; attempt <= attempts; attempt += 1) {
        try {
          const blob = await deps.fetchBlob(url);
          const objectUrl = deps.createObjectUrl(blob);
          cached.set(url, objectUrl);
          return objectUrl;
        } catch (error) {
          console.warn(`Overlay fetch failed (attempt ${attempt}/${attempts}):`, error);
          if (attempt < attempts) await sleep(retryDelayMs * attempt);
        }
      }
      return null;
    })().finally(() => { inflight.delete(url); });
    inflight.set(url, job);
    return job;
  };

  return {
    resolve: (url) => cached.get(url) ?? url,
    preload: async (urls) => {
      const wanted = Array.from(new Set(urls.filter(isRemoteImageUrl))).filter((u) => !cached.has(u));
      await Promise.all(wanted.map((u) => load(u)));
    },
    ensure: async (url) => {
      if (!isRemoteImageUrl(url)) return url;
      const hit = cached.get(url);
      if (hit) return hit;
      return (await load(url)) ?? url;
    },
    dispose: () => {
      cached.forEach((objectUrl) => deps.revokeObjectUrl(objectUrl));
      cached.clear();
      inflight.clear();
    },
  };
};
