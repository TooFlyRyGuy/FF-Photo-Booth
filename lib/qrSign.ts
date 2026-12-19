/**
 * Guest-facing copy and layout for the Print QR sign.
 *
 * The live sign is the HTML print window opened from AdminDashboard.printQRCode.
 * Headline casing matches the existing all-caps two-line layout.
 */

import { normalizeEnabledModes } from './regularPhoto.ts';

/** Two-line headline on the QR sign. "AI" was removed so mixed-mode events stay accurate. */
export const QR_SIGN_HEADLINE_LINE_1 = 'SCAN HERE TO USE OUR';
export const QR_SIGN_HEADLINE_LINE_2 = 'PHOTO BOOTH!';
export const QR_SIGN_HEADLINE = `${QR_SIGN_HEADLINE_LINE_1} ${QR_SIGN_HEADLINE_LINE_2}`;

export interface QrSignMode {
  key: string;
  label: string;
  aliases?: readonly string[];
}

/**
 * Guest-friendly labels, in the same order as the event editor and kiosk mode picker.
 * Regular Photo uses the full name so it stays distinct from AI Photo on a printed sign.
 */
export const QR_SIGN_MODE_ORDER: readonly QrSignMode[] = [
  { key: 'photo', label: 'AI Photo' },
  { key: 'regular_photo', label: 'Regular Photo' },
  { key: 'sticker', label: 'Sticker' },
  { key: 'card', label: 'Trading Card', aliases: ['trading_card'] },
  { key: 'video', label: 'Video' },
];

const modeIsEnabled = (mode: QrSignMode, enabled: readonly string[]): boolean =>
  enabled.includes(mode.key) || (mode.aliases || []).some((alias) => enabled.includes(alias));

/** Enabled modes as guest-facing labels. Missing/empty lists mean AI Photo, matching kiosk defaults. */
export function enabledModeLabelsForQrSign(
  enabledModes: readonly string[] | null | undefined
): string[] {
  const enabled = normalizeEnabledModes(enabledModes);
  return QR_SIGN_MODE_ORDER.filter((mode) => modeIsEnabled(mode, enabled)).map((mode) => mode.label);
}

/** Compact outline used in tests and as accessible text for the pill row. */
export function formatEnabledModesForQrSign(
  enabledModes: readonly string[] | null | undefined
): string {
  return enabledModeLabelsForQrSign(enabledModes).join(' · ');
}

export interface QrSignPrintInput {
  eventName: string;
  hideEventName?: boolean;
  hideLogo?: boolean;
  logoUrl?: string | null;
  logoMaxWidth: string;
  logoMaxHeight: string;
  kioskUrl: string;
  qrSize?: number;
  enabledModes?: readonly string[] | null;
}

const escapeHtml = (value: string): string =>
  value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');

const escapeJsString = (value: string): string =>
  value.replace(/\\/g, '\\\\').replace(/'/g, "\\'").replace(/\n/g, '\\n').replace(/\r/g, '\\r');

export function qrSignModePillsHtml(enabledModes: readonly string[] | null | undefined): string {
  const labels = enabledModeLabelsForQrSign(enabledModes);
  const pills = labels
    .map((label) => `<span class="mode-pill">${escapeHtml(label)}</span>`)
    .join('');
  return `<div class="modes" aria-label="${escapeHtml(formatEnabledModesForQrSign(enabledModes))}">${pills}</div>`;
}

/** Full HTML document written into the Print QR window. */
export function buildQrSignPrintHtml(input: QrSignPrintInput): string {
  const qrSize = input.qrSize ?? 280;
  const eventName = escapeHtml(input.eventName || '');
  const showLogo = Boolean(input.logoUrl) && !input.hideLogo;
  const logoHtml = showLogo
    ? `<img src="${escapeHtml(input.logoUrl || '')}" alt="Event Logo" class="logo" onerror="this.style.display='none'" />`
    : '';
  const nameHtml = !input.hideEventName ? `<h2>${eventName}</h2>` : '';
  const modesHtml = qrSignModePillsHtml(input.enabledModes);

  return `<!DOCTYPE html>
<html>
  <head>
    <title>Print QR Code - ${eventName}</title>
    <meta charset="UTF-8">
    <meta name="viewport" content="width=device-width, initial-scale=1.0">
    <style>
      * { margin: 0; padding: 0; box-sizing: border-box; }
      body {
        font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, 'Helvetica Neue', Arial, sans-serif;
        display: flex;
        flex-direction: column;
        align-items: center;
        justify-content: center;
        min-height: 100vh;
        padding: 40px;
        background: white;
      }
      .container {
        text-align: center;
        max-width: 700px;
      }
      .logo {
        max-width: ${input.logoMaxWidth};
        max-height: ${input.logoMaxHeight};
        margin-bottom: 32px;
        object-fit: contain;
      }
      h2 {
        font-size: 36px;
        font-weight: 700;
        color: #059669;
        margin-bottom: 24px;
      }
      h1 {
        font-size: 48px;
        font-weight: 900;
        color: #1f2937;
        margin-bottom: 20px;
        letter-spacing: -0.5px;
      }
      .modes {
        display: flex;
        flex-wrap: wrap;
        justify-content: center;
        align-items: center;
        gap: 10px 12px;
        margin: 0 auto 36px;
        max-width: 640px;
      }
      .mode-pill {
        display: inline-block;
        padding: 8px 16px;
        border: 2px solid #1f2937;
        border-radius: 999px;
        font-size: 16px;
        font-weight: 700;
        letter-spacing: 0.02em;
        color: #1f2937;
        background: #f8fafc;
        white-space: nowrap;
        -webkit-print-color-adjust: exact;
        print-color-adjust: exact;
      }
      .qr-container {
        display: inline-block;
        padding: 24px;
        background: white;
        border: 4px solid #1f2937;
        border-radius: 16px;
        box-shadow: 0 10px 30px rgba(0, 0, 0, 0.15);
      }
      #qr-code canvas {
        display: block;
      }
      @media print {
        body {
          padding: 0;
        }
        .no-print {
          display: none;
        }
      }
    </style>
  </head>
  <body>
    <div class="container">
      ${logoHtml}
      ${nameHtml}
      <h1>${QR_SIGN_HEADLINE_LINE_1}<br>${QR_SIGN_HEADLINE_LINE_2}</h1>
      ${modesHtml}
      <div class="qr-container">
        <div id="qr-code"></div>
      </div>
    </div>
    <script src="https://cdnjs.cloudflare.com/ajax/libs/qrcodejs/1.0.0/qrcode.min.js"></script>
    <script>
      window.addEventListener('load', function() {
        try {
          new QRCode(document.getElementById('qr-code'), {
            text: '${escapeJsString(input.kioskUrl)}',
            width: ${qrSize},
            height: ${qrSize},
            colorDark: '#000000',
            colorLight: '#ffffff',
            correctLevel: QRCode.CorrectLevel.H
          });
          setTimeout(function() {
            window.print();
          }, 1000);
        } catch (error) {
          console.error('QR Code generation error:', error);
          document.getElementById('qr-code').innerHTML = '<p>Error generating QR code</p>';
        }
      });
    </script>
  </body>
</html>`;
}
