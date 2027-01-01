import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { describe, it } from 'node:test';
import {
  applyWebAppDisplayClass,
  isStandaloneOrFullscreenDisplay,
  shouldRequestKioskFullscreen,
} from './webAppDisplay.ts';

const read = (rel: string) => readFileSync(new URL(rel, import.meta.url), 'utf8');

describe('standalone / fullscreen display detection', () => {
  it('treats navigator.standalone as a Home Screen web app', () => {
    assert.equal(isStandaloneOrFullscreenDisplay({ navigator: { standalone: true } }), true);
  });

  it('treats display-mode standalone and fullscreen as already immersive', () => {
    assert.equal(
      isStandaloneOrFullscreenDisplay({
        navigator: { standalone: false },
        matchMedia: (query) => ({ matches: query === '(display-mode: standalone)' }),
      }),
      true,
    );
    assert.equal(
      isStandaloneOrFullscreenDisplay({
        navigator: {},
        matchMedia: (query) => ({ matches: query === '(display-mode: fullscreen)' }),
      }),
      true,
    );
  });

  it('leaves a normal browser window alone', () => {
    assert.equal(
      isStandaloneOrFullscreenDisplay({
        navigator: { standalone: false },
        matchMedia: () => ({ matches: false }),
      }),
      false,
    );
    assert.equal(shouldRequestKioskFullscreen(false), true);
    assert.equal(shouldRequestKioskFullscreen(true), false);
  });

  it('toggles the ff-web-app class from the same detection', () => {
    const classes = new Set<string>();
    const doc = {
      documentElement: {
        classList: {
          add: (name: string) => { classes.add(name); },
          remove: (name: string) => { classes.delete(name); },
        },
      },
    };
    assert.equal(applyWebAppDisplayClass(doc, { navigator: { standalone: true } }), true);
    assert.equal(classes.has('ff-web-app'), true);
    assert.equal(applyWebAppDisplayClass(doc, { navigator: { standalone: false }, matchMedia: () => ({ matches: false }) }), false);
    assert.equal(classes.has('ff-web-app'), false);
  });
});

describe('iPad Home Screen wiring', () => {
  it('index.html declares a standalone web app and keeps viewport-fit for safe areas', () => {
    const html = read('../index.html');
    assert.match(html, /rel="manifest" href="\/manifest.webmanifest"/);
    assert.match(html, /apple-mobile-web-app-capable" content="yes"/);
    assert.match(html, /mobile-web-app-capable" content="yes"/);
    assert.match(html, /apple-mobile-web-app-title" content="AI Booth"/);
    assert.match(html, /apple-mobile-web-app-status-bar-style" content="black-translucent"/);
    assert.match(html, /apple-touch-icon" sizes="180x180" href="\/apple-touch-icon.png"/);
    assert.match(html, /viewport-fit=cover/);
    assert.doesNotMatch(html, /serviceWorker|service-worker/);
  });

  it('manifest omits start_url so Home Screen launches keep ?kiosk=', () => {
    const manifest = JSON.parse(read('../public/manifest.webmanifest'));
    assert.equal(manifest.name, 'Fun Frame AI Booth');
    assert.equal(manifest.short_name, 'AI Booth');
    assert.equal(manifest.display, 'standalone');
    assert.deepEqual(manifest.display_override, ['fullscreen', 'standalone']);
    assert.equal(manifest.scope, '/');
    assert.equal('start_url' in manifest, false);
    const sizes = manifest.icons.map((icon: { sizes: string; purpose: string }) => `${icon.sizes}:${icon.purpose}`);
    assert.ok(sizes.includes('192x192:any'));
    assert.ok(sizes.includes('512x512:any'));
    assert.ok(sizes.includes('192x192:maskable'));
    assert.ok(sizes.includes('512x512:maskable'));
  });

  it('kiosk skips requestFullscreen and hides the toggle in standalone display', () => {
    const kiosk = read('../components/KioskMode.tsx');
    assert.match(kiosk, /if \(!shouldRequestKioskFullscreen\(isStandaloneOrFullscreenDisplay\(\)\)\) return;/);
    assert.match(kiosk, /alreadyImmersiveDisplay: isStandaloneOrFullscreenDisplay\(\)/);
    assert.match(kiosk, /if \(fullscreenEnabled && shouldRequestKioskFullscreen\(isStandaloneOrFullscreenDisplay\(\)\)\)/);
  });
});
