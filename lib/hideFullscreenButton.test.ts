import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  DEFAULT_GUEST_THEME,
  GUEST_THEME_PRESETS,
  guestThemeColumnPayload,
  isCustomThemeActive,
  normalizeGuestTheme,
  preserveHideFullscreenButton,
  preserveShowFullscreenExitButton,
  readGuestThemeFromRow,
  readHideFullscreenButton,
  readShowFullscreenExitButton,
  setHideFullscreenButton,
  setShowFullscreenExitButton,
  shouldShowKioskFullscreenButton,
} from './guestTheme.ts';

const read = (rel: string) => readFileSync(new URL(rel, import.meta.url), 'utf8');

describe('kiosk Full Screen button visibility', () => {
  it('shows the button by default (windowed, no auto fullscreen, no hide option)', () => {
    assert.equal(shouldShowKioskFullscreenButton({ isFullscreen: false }), true);
    assert.equal(shouldShowKioskFullscreenButton({ isFullscreen: false, fullscreenEnabled: false, guestTheme: null }), true);
    assert.equal(shouldShowKioskFullscreenButton({ isFullscreen: false, guestTheme: { ...DEFAULT_GUEST_THEME } }), true);
  });

  it('hides the button while the kiosk is already in fullscreen', () => {
    assert.equal(shouldShowKioskFullscreenButton({ isFullscreen: true }), false);
  });

  it('hides the button when automatic fullscreen is enabled', () => {
    assert.equal(shouldShowKioskFullscreenButton({ isFullscreen: false, fullscreenEnabled: true }), false);
  });

  it('hides the button when "Hide fullscreen button on kiosk" is on', () => {
    const theme = setHideFullscreenButton(null, true);
    assert.equal(shouldShowKioskFullscreenButton({ isFullscreen: false, fullscreenEnabled: false, guestTheme: theme }), false);
    const branded = setHideFullscreenButton({ ...GUEST_THEME_PRESETS[0].theme, enabled: true }, true);
    assert.equal(shouldShowKioskFullscreenButton({ isFullscreen: false, guestTheme: branded }), false);
  });

  it('shows the button again after leaving fullscreen when nothing else hides it', () => {
    assert.equal(shouldShowKioskFullscreenButton({ isFullscreen: true, guestTheme: null }), false);
    assert.equal(shouldShowKioskFullscreenButton({ isFullscreen: false, guestTheme: null }), true);
  });

  it('hides the button in fullscreen by default (Exit Full Screen hidden unless opted in)', () => {
    assert.equal(shouldShowKioskFullscreenButton({ isFullscreen: true, guestTheme: { ...DEFAULT_GUEST_THEME } }), false);
    assert.equal(shouldShowKioskFullscreenButton({ isFullscreen: true, guestTheme: null }), false);
  });

  it('shows the Exit Full Screen button in fullscreen only when the event opts in', () => {
    const theme = setShowFullscreenExitButton(null, true);
    assert.equal(shouldShowKioskFullscreenButton({ isFullscreen: true, guestTheme: theme }), true);
    // Still hidden when the event also hides the fullscreen button entirely.
    const both = setHideFullscreenButton(setShowFullscreenExitButton(null, true)!, true);
    assert.equal(shouldShowKioskFullscreenButton({ isFullscreen: true, guestTheme: both }), false);
    assert.equal(shouldShowKioskFullscreenButton({ isFullscreen: true, fullscreenEnabled: true, guestTheme: theme }), false);
  });

  it('hides Full Screen and Exit Full Screen when already running as a Home Screen web app', () => {
    const theme = setShowFullscreenExitButton(null, true);
    assert.equal(shouldShowKioskFullscreenButton({ isFullscreen: false, alreadyImmersiveDisplay: true }), false);
    assert.equal(shouldShowKioskFullscreenButton({ isFullscreen: true, guestTheme: theme, alreadyImmersiveDisplay: true }), false);
    assert.equal(shouldShowKioskFullscreenButton({ isFullscreen: false, alreadyImmersiveDisplay: false }), true);
  });
});

describe('showFullscreenExitButton persistence inside guest_theme', () => {
  it('turning it on with no theme stores a disabled carrier that does not activate branding', () => {
    const carrier = setShowFullscreenExitButton(null, true);
    assert.ok(carrier);
    assert.equal(carrier!.enabled, false);
    assert.equal(carrier!.showFullscreenExitButton, true);
    assert.equal(isCustomThemeActive(carrier), false);
  });

  it('turning it on keeps every other theme field, and clears a flag-only carrier back to null', () => {
    const theme = normalizeGuestTheme({ ...GUEST_THEME_PRESETS[1].theme, enabled: true, welcomeTitle: 'Hi' });
    const next = setShowFullscreenExitButton(theme, true)!;
    assert.equal(next.showFullscreenExitButton, true);
    const { showFullscreenExitButton: _s, ...rest } = next;
    assert.deepEqual(rest, theme);
    assert.equal(setShowFullscreenExitButton(setShowFullscreenExitButton(undefined, true), false), null);
    assert.equal(setShowFullscreenExitButton(null, false), null);
  });

  it('survives the save payload and the read-back, absent on themes without the flag', () => {
    const saved = guestThemeColumnPayload({ guestTheme: setShowFullscreenExitButton({ ...DEFAULT_GUEST_THEME }, true) });
    assert.equal(saved.guest_theme!.showFullscreenExitButton, true);
    const loaded = readGuestThemeFromRow({ guest_theme: JSON.parse(JSON.stringify(saved.guest_theme)) });
    assert.equal(readShowFullscreenExitButton(loaded), true);
    assert.equal(readShowFullscreenExitButton(null), false);
    const plain = guestThemeColumnPayload({ guestTheme: DEFAULT_GUEST_THEME });
    assert.equal('showFullscreenExitButton' in plain.guest_theme!, false);
  });

  it('theme editor changes keep the event\'s own show-exit flag, and both flags coexist', () => {
    const previous = setHideFullscreenButton(setShowFullscreenExitButton(null, true)!, true);
    const preset = normalizeGuestTheme({ ...GUEST_THEME_PRESETS[3].theme, enabled: true });
    const after = preserveShowFullscreenExitButton(preserveHideFullscreenButton(preset, previous), previous)!;
    assert.equal(after.hideFullscreenButton, true);
    assert.equal(after.showFullscreenExitButton, true);
    assert.equal(after.primaryColor, preset.primaryColor);
    assert.equal(preserveShowFullscreenExitButton(null, null), null);
  });
});

describe('hideFullscreenButton persistence inside guest_theme', () => {
  it('turning it on with no theme stores a disabled carrier that does not activate branding', () => {
    const carrier = setHideFullscreenButton(null, true);
    assert.ok(carrier);
    assert.equal(carrier!.enabled, false);
    assert.equal(carrier!.hideFullscreenButton, true);
    assert.equal(isCustomThemeActive(carrier), false);
    assert.equal(isCustomThemeActive(readGuestThemeFromRow({ guest_theme: guestThemeColumnPayload({ guestTheme: carrier }).guest_theme })), false);
  });

  it('turning it on keeps every other theme field', () => {
    const theme = normalizeGuestTheme({ ...GUEST_THEME_PRESETS[1].theme, enabled: true, welcomeTitle: 'Welcome to the party', primaryColor: '#123456' });
    const next = setHideFullscreenButton(theme, true)!;
    assert.equal(next.hideFullscreenButton, true);
    const { hideFullscreenButton: _h, ...rest } = next;
    assert.deepEqual(rest, theme);
    assert.equal(isCustomThemeActive(next), true);
  });

  it('turning it off keeps the theme, and clears a flag-only carrier back to null', () => {
    const theme = normalizeGuestTheme({ ...GUEST_THEME_PRESETS[2].theme, enabled: true, brandName: 'Acme' });
    const on = setHideFullscreenButton(theme, true)!;
    assert.deepEqual(setHideFullscreenButton(on, false), theme);
    assert.equal(setHideFullscreenButton(setHideFullscreenButton(undefined, true), false), null);
    assert.equal(setHideFullscreenButton(null, false), null);
    // A disabled theme that holds real settings is kept when the flag is turned off.
    const disabledCustom = normalizeGuestTheme({ ...DEFAULT_GUEST_THEME, enabled: false, brandName: 'Kept Brand', hideFullscreenButton: true });
    const off = setHideFullscreenButton(disabledCustom, false)!;
    assert.ok(off);
    assert.equal(off.brandName, 'Kept Brand');
    assert.equal(off.hideFullscreenButton, undefined);
  });

  it('survives the save payload and the read-back from a guest_theme row', () => {
    const saved = guestThemeColumnPayload({ guestTheme: setHideFullscreenButton({ ...DEFAULT_GUEST_THEME, welcomeTitle: 'Hi there' }, true) });
    assert.equal(saved.guest_theme!.hideFullscreenButton, true);
    const loaded = readGuestThemeFromRow({ guest_theme: JSON.parse(JSON.stringify(saved.guest_theme)) });
    assert.equal(readHideFullscreenButton(loaded), true);
    assert.equal(loaded!.welcomeTitle, 'Hi there');

    const carrier = guestThemeColumnPayload({ guestTheme: setHideFullscreenButton(null, true) });
    assert.equal(readHideFullscreenButton(readGuestThemeFromRow({ guest_theme: carrier.guest_theme })), true);
    assert.equal(isCustomThemeActive(readGuestThemeFromRow({ guest_theme: carrier.guest_theme })), false);
  });

  it('existing themes without the flag keep their saved shape', () => {
    const payload = guestThemeColumnPayload({ guestTheme: DEFAULT_GUEST_THEME });
    assert.equal('hideFullscreenButton' in payload.guest_theme!, false);
    assert.equal(readHideFullscreenButton(null), false);
    assert.equal(readHideFullscreenButton(undefined), false);
  });

  it('theme editor changes (presets, copy, disable to null) keep the event\'s own flag', () => {
    const previous = setHideFullscreenButton(null, true);
    const preset = normalizeGuestTheme({ ...GUEST_THEME_PRESETS[3].theme, enabled: true });
    const afterPreset = preserveHideFullscreenButton(preset, previous)!;
    assert.equal(afterPreset.hideFullscreenButton, true);
    assert.equal(afterPreset.enabled, true);
    assert.equal(afterPreset.primaryColor, preset.primaryColor);

    const afterDisable = preserveHideFullscreenButton(null, previous)!;
    assert.equal(afterDisable.hideFullscreenButton, true);
    assert.equal(afterDisable.enabled, false);

    // Copying a theme from another event does not import that event's flag.
    const source = setHideFullscreenButton({ ...DEFAULT_GUEST_THEME }, true);
    const destNoFlag = preserveHideFullscreenButton(source, { ...DEFAULT_GUEST_THEME })!;
    assert.equal(destNoFlag.hideFullscreenButton, undefined);
    assert.equal(preserveHideFullscreenButton(null, null), null);
  });
});

describe('wiring', () => {
  it('kiosk renders the Full Screen button only when shouldShowKioskFullscreenButton allows it', () => {
    const kiosk = read('../components/KioskMode.tsx');
    assert.match(kiosk, /const showFullscreenButton = shouldShowKioskFullscreenButton\(\{/);
    assert.match(kiosk, /\{showFullscreenButton && \(\s*<button\s*type="button"\s*onClick=\{handleToggleFullscreen\}/);
    // Exit Kiosk stays available regardless.
    assert.match(kiosk, /\{t\('kiosk.exitKiosk'\)\}<\/button>\s*\{showFullscreenButton && \(/);
    // Passcode-protected fullscreen exit is unchanged.
    assert.match(kiosk, /if \(hasPasscode\) \{\s*setPasscodeAction\('fullscreen'\);/);
  });

  it('admin checkboxes sit in Kiosk Security and preserve other guestTheme fields', () => {
    const admin = read('../components/AdminDashboard.tsx');
    const auto = admin.indexOf('Enable automatic fullscreen');
    const hide = admin.indexOf('Hide fullscreen button on kiosk');
    const hideExit = admin.indexOf('Hide fullscreen exit button');
    const passcode = admin.indexOf('Kiosk exit passcode (optional)');
    assert.ok(auto >= 0 && hide > auto && hideExit > hide && passcode > hideExit);
    assert.match(admin, /guestTheme: setHideFullscreenButton\(editingEvent\.guestTheme, e\.target\.checked\)/);
    assert.match(admin, /checked=\{!readShowFullscreenExitButton\(editingEvent\.guestTheme\)\}/);
    assert.match(admin, /guestTheme: setShowFullscreenExitButton\(editingEvent\.guestTheme, !e\.target\.checked\)/);
    assert.match(admin, /guestTheme: preserveShowFullscreenExitButton\(preserveHideFullscreenButton\(next, editingEvent\.guestTheme\), editingEvent\.guestTheme\)/);
  });

  it('backend reads guest_theme back for the kiosk, the editor, and the events lists', () => {
    const backend = read('../services/backendService.ts');
    const settings = backend.slice(backend.indexOf('const EVENT_SETTINGS_COLUMNS = ['), backend.indexOf('const EVENT_IMAGE_COLUMN_LIST'));
    assert.match(settings, /GUEST_THEME_COLUMN,/);
    const listSelects = backend.match(/\.select\('id, name, event_date, city, is_active, passcode[^']*'\)/g) || [];
    assert.ok(listSelects.length >= 2);
    // Primary list queries include guest_theme; the getEvents fallback (older DB without the column) intentionally omits it.
    assert.ok(listSelects.filter((sel) => /guest_theme/.test(sel)).length >= 2);
    assert.match(backend, /Older database without the guest_theme column/);
    assert.match(backend, /falling back to select\(\*\)/);
    assert.ok((backend.match(/guestTheme: readGuestThemeFromRow\(/g) || []).length >= 3);
  });
});
