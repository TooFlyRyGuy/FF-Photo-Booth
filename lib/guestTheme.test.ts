import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  DEFAULT_GUEST_THEME,
  GUEST_THEME_PRESETS,
  WCAG_AA_THRESHOLD,
  autoFixThemeContrast,
  checkThemeContrast,
  getContrastRatio,
  getGuestButtonStyle,
  getGuestScreenBackgroundStyle,
  getGuestThemeGoogleFontsUrl,
  guestModePickerPreviewTiles,
  guestThemeColumnPayload,
  guestThemeToCssVars,
  isCustomThemeActive,
  normalizeGuestTheme,
  readGuestThemeFromRow,
  sanitizeHexColor,
  trimGuestThemeCopy,
} from './guestTheme.ts';

describe('guestTheme', () => {
  it('returns false from isCustomThemeActive for null, undefined, or disabled themes', () => {
    assert.equal(isCustomThemeActive(null), false);
    assert.equal(isCustomThemeActive(undefined), false);
    assert.equal(isCustomThemeActive({ ...DEFAULT_GUEST_THEME, enabled: false }), false);
    assert.equal(isCustomThemeActive(DEFAULT_GUEST_THEME), true);
  });

  it('normalizes partial or invalid inputs safely', () => {
    const normalized = normalizeGuestTheme({
      primaryColor: '#abc',
      secondaryColor: 'not-a-color',
      scrimOpacity: 1.5,
      logoSize: 'giant',
      logoPosition: 'bottom-right',
      backgroundType: 'hologram',
      headingFont: 'Comic Sans',
      logoUrl: 'javascript:alert(1)',
      backgroundImageUrl: 'https://example.com/bg.jpg',
      welcomeTitle: '   Welcome to Gala   ',
      showLanguagePicker: false,
    });

    assert.equal(normalized.primaryColor, '#aabbcc');
    assert.equal(normalized.secondaryColor, DEFAULT_GUEST_THEME.secondaryColor);
    assert.equal(normalized.scrimOpacity, 0.85);
    assert.equal(normalized.logoSize, DEFAULT_GUEST_THEME.logoSize);
    assert.equal(normalized.logoPosition, DEFAULT_GUEST_THEME.logoPosition);
    assert.equal(normalized.backgroundType, DEFAULT_GUEST_THEME.backgroundType);
    assert.equal(normalized.headingFont, DEFAULT_GUEST_THEME.headingFont);
    assert.equal(normalized.logoUrl, '');
    assert.equal(normalized.backgroundImageUrl, 'https://example.com/bg.jpg');
    // Spaces are kept while editing; trimming happens only when saving (guestThemeColumnPayload).
    assert.equal(normalized.welcomeTitle, '   Welcome to Gala   ');
    assert.equal(normalized.showLanguagePicker, false);
    assert.equal(normalized.showLastPhotoButton, true);
  });

  it('sanitizes 3-digit and 6-digit hex colors and rejects invalid values', () => {
    assert.equal(sanitizeHexColor('#FFF', '#000000'), '#ffffff');
    assert.equal(sanitizeHexColor('#1A2b3C', '#000000'), '#1a2b3c');
    assert.equal(sanitizeHexColor('rgb(0,0,0)', '#123456'), '#123456');
  });

  it('computes WCAG contrast ratios accurately', () => {
    assert.equal(getContrastRatio('#ffffff', '#000000'), 21);
    assert.equal(getContrastRatio('#000000', '#000000'), 1);
    assert.ok(getContrastRatio('#f8fafc', '#09090b') >= 18);
  });

  it('all built-in presets pass WCAG AA contrast out of the box', () => {
    assert.equal(GUEST_THEME_PRESETS.length, 5);
    for (const preset of GUEST_THEME_PRESETS) {
      const result = checkThemeContrast(preset.theme);
      assert.equal(
        result.passes,
        true,
        `Preset "${preset.name}" failed contrast: ${JSON.stringify(result.issues)}`
      );
      assert.ok(result.ratios.textOnBackground >= WCAG_AA_THRESHOLD);
      assert.ok(result.ratios.textOnSurface >= WCAG_AA_THRESHOLD);
      assert.ok(result.ratios.buttonTextOnPrimary >= WCAG_AA_THRESHOLD);
    }
  });

  it('detects contrast issues and auto-fixes them to pass WCAG AA', () => {
    const lowContrast = normalizeGuestTheme({
      backgroundColor: '#111111',
      surfaceColor: '#222222',
      textColor: '#333333',
      primaryColor: '#fde047',
      buttonTextColor: '#ffffff',
    });

    const before = checkThemeContrast(lowContrast);
    assert.equal(before.passes, false);
    assert.equal(before.issues.length, 3);

    const fixed = autoFixThemeContrast(lowContrast);
    const after = checkThemeContrast(fixed);
    assert.equal(after.passes, true);
    assert.equal(after.issues.length, 0);
    // Preserves brand primary & background colors
    assert.equal(fixed.primaryColor, '#fde047');
    assert.equal(fixed.backgroundColor, '#111111');
  });

  it('generates CSS variables, button styles, screen backgrounds, and Google Fonts URL', () => {
    const theme = normalizeGuestTheme({
      headingFont: 'Playfair Display',
      bodyFont: 'Lora',
      buttonRadius: 'pill',
      buttonStyle: 'gradient',
      buttonShadow: false,
      backgroundType: 'video',
      flowBackgroundMode: 'solid',
    });

    const vars = guestThemeToCssVars(theme);
    assert.equal(vars['--gt-primary'], theme.primaryColor);
    assert.equal(vars['--gt-btn-radius'], '9999px');
    assert.match(vars['--gt-font-heading'], /Playfair Display/);

    const btnStyle = getGuestButtonStyle(theme);
    assert.match(btnStyle.background, /linear-gradient/);
    assert.equal(btnStyle.boxShadow, 'none');

    const flowBg = getGuestScreenBackgroundStyle(theme, false);
    assert.equal(flowBg.backgroundColor, theme.backgroundColor);
    assert.equal(flowBg.backgroundImage, undefined);

    const fontUrl = getGuestThemeGoogleFontsUrl(theme);
    assert.ok(fontUrl);
    assert.match(fontUrl, /Playfair\+Display/);
    assert.match(fontUrl, /Lora/);
  });

  it('reads and serializes DB row payloads safely', () => {
    assert.equal(readGuestThemeFromRow(null), null);
    assert.equal(readGuestThemeFromRow({}), null);
    assert.equal(readGuestThemeFromRow({ guest_theme: null }), null);

    const parsed = readGuestThemeFromRow({ guest_theme: { brandName: 'Acme Corp', primaryColor: '#123456' } });
    assert.ok(parsed);
    assert.equal(parsed.brandName, 'Acme Corp');
    assert.equal(parsed.primaryColor, '#123456');

    assert.deepEqual(guestThemeColumnPayload({ guestTheme: null }), { guest_theme: null });
    const payload = guestThemeColumnPayload({ guestTheme: DEFAULT_GUEST_THEME });
    assert.ok(payload.guest_theme);
    assert.equal(payload.guest_theme.primaryColor, DEFAULT_GUEST_THEME.primaryColor);
  });

  it('keeps internal and trailing spaces in guest copy fields while typing', () => {
    const fields = ['brandName', 'welcomeTitle', 'welcomeSubtitle', 'startButtonLabel', 'modePickerTitle', 'sharingHeadline'] as const;
    // Simulate typing "Welcome to Dev Bundle Test" one character at a time through the editor's
    // normalize-on-every-keystroke path.
    for (const field of fields) {
      let current = normalizeGuestTheme({ ...DEFAULT_GUEST_THEME });
      let typed = '';
      for (const ch of 'Welcome to Dev Bundle Test') {
        typed += ch;
        current = normalizeGuestTheme({ ...current, [field]: typed, enabled: true });
        assert.equal(current[field], typed, field + ' lost characters while typing ' + JSON.stringify(typed));
      }
      assert.equal(current[field], 'Welcome to Dev Bundle Test');
      const trailing = normalizeGuestTheme({ ...current, [field]: 'Welcome ' });
      assert.equal(trailing[field], 'Welcome ');
      const leading = normalizeGuestTheme({ ...current, [field]: ' Hi there ' });
      assert.equal(leading[field], ' Hi there ');
    }
    // Still enforces the length limit.
    assert.equal(normalizeGuestTheme({ brandName: 'a '.repeat(100) }).brandName.length, 80);
  });

  it('trims leading/trailing spaces from guest copy only when saving', () => {
    const theme = normalizeGuestTheme({ welcomeTitle: '  Welcome to Dev Bundle Test ', brandName: 'Acme ' });
    const trimmed = trimGuestThemeCopy(theme);
    assert.equal(trimmed.welcomeTitle, 'Welcome to Dev Bundle Test');
    assert.equal(trimmed.brandName, 'Acme');
    const payload = guestThemeColumnPayload({ guestTheme: theme });
    assert.ok(payload.guest_theme);
    assert.equal(payload.guest_theme.welcomeTitle, 'Welcome to Dev Bundle Test');
    assert.equal(payload.guest_theme.brandName, 'Acme');
  });

  it('reads a saved guest_theme (with spaces in copy) back from an events row', () => {
    const saved = guestThemeColumnPayload({
      guestTheme: normalizeGuestTheme({ ...DEFAULT_GUEST_THEME, enabled: true, welcomeTitle: 'Welcome to Dev Bundle Test', brandName: 'Dev Bundle' }),
    });
    const row = { id: 'evt', name: 'Dev Bundle Test', guest_theme: saved.guest_theme };
    const parsed = readGuestThemeFromRow(row);
    assert.ok(parsed);
    assert.equal(parsed.enabled, true);
    assert.equal(parsed.welcomeTitle, 'Welcome to Dev Bundle Test');
    assert.equal(parsed.brandName, 'Dev Bundle');
    assert.equal(isCustomThemeActive(parsed), true);
  });

  it('builds Mode Picker preview tiles from the enabled modes, like the kiosk', () => {
    const labels = (modes: string[] | null | undefined) => guestModePickerPreviewTiles(modes).map((t) => t.label);
    assert.deepEqual(labels(['photo']), ['AI Photo', 'Sticker', 'Video']);
    assert.deepEqual(labels([]), ['AI Photo', 'Sticker', 'Video']);
    assert.deepEqual(labels(undefined), ['AI Photo', 'Sticker', 'Video']);
    assert.deepEqual(labels(['photo', 'regular_photo']), ['AI Photo', 'Photo', 'Sticker', 'Video']);
    assert.deepEqual(labels(['regular_photo']), ['AI Photo', 'Photo', 'Sticker', 'Video']);
    assert.equal(guestModePickerPreviewTiles(['regular_photo']).find((t) => t.key === 'photo')?.enabled, false);
    assert.deepEqual(labels(['photo', 'sticker', 'card']), ['AI Photo', 'Sticker', 'Trading Card']);
  });
});
