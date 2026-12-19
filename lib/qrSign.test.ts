import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  QR_SIGN_HEADLINE,
  QR_SIGN_HEADLINE_LINE_1,
  QR_SIGN_HEADLINE_LINE_2,
  buildQrSignPrintHtml,
  enabledModeLabelsForQrSign,
  formatEnabledModesForQrSign,
} from './qrSign.ts';

const read = (rel: string) => readFileSync(new URL(rel, import.meta.url), 'utf8');

const sampleSign = (enabledModes?: readonly string[] | null) =>
  buildQrSignPrintHtml({
    eventName: 'Summer Gala',
    logoMaxWidth: '300px',
    logoMaxHeight: '175px',
    kioskUrl: 'https://example.com/?kiosk=ABC123',
    enabledModes,
  });

describe('QR sign headline copy', () => {
  it('drops AI from the printed headline while keeping casing, punctuation, and the two-line layout', () => {
    assert.equal(QR_SIGN_HEADLINE_LINE_1, 'SCAN HERE TO USE OUR');
    assert.equal(QR_SIGN_HEADLINE_LINE_2, 'PHOTO BOOTH!');
    assert.equal(QR_SIGN_HEADLINE, 'SCAN HERE TO USE OUR PHOTO BOOTH!');
    assert.equal(QR_SIGN_HEADLINE.toLowerCase().includes('ai photo booth'), false);

    const html = sampleSign(['photo']);
    assert.match(html, /<h1>SCAN HERE TO USE OUR<br>PHOTO BOOTH!<\/h1>/);
    assert.equal(/AI PHOTO BOOTH/i.test(html), false);
    assert.equal(/ai photo booth/i.test(html), false);
  });

  it('keeps the Print QR window on the shared sign template and off the old AI headline', () => {
    const admin = read('../components/AdminDashboard.tsx');
    assert.match(admin, /buildQrSignPrintHtml\(/);
    assert.match(admin, /enabledModes: event\.enabledModes/);
    assert.equal(admin.includes('AI PHOTO BOOTH'), false);
    assert.equal(/AI photo booth/i.test(admin), false);
  });
});

describe('QR sign enabled mode labels', () => {
  it('defaults missing, empty, or legacy mode fields to AI Photo', () => {
    assert.deepEqual(enabledModeLabelsForQrSign(undefined), ['AI Photo']);
    assert.deepEqual(enabledModeLabelsForQrSign(null), ['AI Photo']);
    assert.deepEqual(enabledModeLabelsForQrSign([]), ['AI Photo']);
    assert.equal(formatEnabledModesForQrSign(undefined), 'AI Photo');
  });

  it('maps a single enabled mode to the guest-facing label', () => {
    assert.deepEqual(enabledModeLabelsForQrSign(['photo']), ['AI Photo']);
    assert.deepEqual(enabledModeLabelsForQrSign(['regular_photo']), ['Regular Photo']);
    assert.deepEqual(enabledModeLabelsForQrSign(['sticker']), ['Sticker']);
    assert.deepEqual(enabledModeLabelsForQrSign(['card']), ['Trading Card']);
    assert.deepEqual(enabledModeLabelsForQrSign(['video']), ['Video']);
  });

  it('lists multiple modes in a consistent kiosk/editor order, regardless of stored order', () => {
    assert.deepEqual(
      enabledModeLabelsForQrSign(['card', 'regular_photo', 'photo', 'sticker']),
      ['AI Photo', 'Regular Photo', 'Sticker', 'Trading Card']
    );
    assert.equal(
      formatEnabledModesForQrSign(['sticker', 'photo']),
      'AI Photo · Sticker'
    );
    assert.deepEqual(
      enabledModeLabelsForQrSign(['video', 'trading_card', 'regular_photo', 'sticker', 'photo']),
      ['AI Photo', 'Regular Photo', 'Sticker', 'Trading Card', 'Video']
    );
  });

  it('renders mode pills on the printed sign for one mode and for five modes', () => {
    const one = sampleSign(['regular_photo']);
    assert.match(one, /class="mode-pill">Regular Photo<\/span>/);
    assert.equal(one.includes('class="mode-pill">AI Photo</span>'), false);
    assert.match(one, /aria-label="Regular Photo"/);

    const five = sampleSign(['photo', 'regular_photo', 'sticker', 'card', 'video']);
    for (const label of ['AI Photo', 'Regular Photo', 'Sticker', 'Trading Card', 'Video']) {
      assert.match(five, new RegExp(`class="mode-pill">${label}</span>`));
    }
    assert.match(five, /aria-label="AI Photo · Regular Photo · Sticker · Trading Card · Video"/);
    assert.match(five, /flex-wrap:\s*wrap/);
  });
});
