import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import {
  canGuestPrintMore,
  hasSharingTimeout,
  isSharingCountdownView,
  normalizeSharingTimeoutInput,
  pickSharingLayout,
  sharingCountdownShouldTick,
  sharingTimeoutSeconds,
  showSharingCountdown,
  showStartOverControls,
  THANK_YOU_HOLD_SECONDS,
} from './sharingScreen.ts';

test('missing timeout keeps the 30 second default', () => {
  assert.equal(sharingTimeoutSeconds(undefined), 30);
  assert.equal(sharingTimeoutSeconds(null), 30);
  assert.equal(sharingTimeoutSeconds(45), 45);
});

test('0 means no timeout', () => {
  assert.equal(sharingTimeoutSeconds(0), 0);
  assert.equal(hasSharingTimeout(0), false);
  assert.equal(hasSharingTimeout(30), true);
});

test('editor input keeps 0 and clamps everything else', () => {
  assert.equal(normalizeSharingTimeoutInput('0'), 0);
  assert.equal(normalizeSharingTimeoutInput('2'), 5);
  assert.equal(normalizeSharingTimeoutInput('500'), 120);
  assert.equal(normalizeSharingTimeoutInput(''), 30);
});

test('start over is forced on when there is no timeout, even if the event hides it', () => {
  assert.equal(showStartOverControls({ hideSkipStartOver: true, sharingScreenTimeout: 0 }), true);
  assert.equal(showStartOverControls({ hideSkipStartOver: true, sharingScreenTimeout: 30 }), false);
  assert.equal(showStartOverControls({ hideSkipStartOver: false, sharingScreenTimeout: 30 }), true);
});

test('touch devices get the touch layout at every width, including the 12.9 inch iPad', () => {
  const base = { coarsePointer: false, anyFinePointer: true, canHover: true, maxTouchPoints: 0, wide: true };
  assert.equal(pickSharingLayout(base), 'desktop');
  assert.equal(pickSharingLayout({ ...base, wide: false }), 'touch');
  assert.equal(pickSharingLayout({ ...base, coarsePointer: true, anyFinePointer: false, canHover: false, maxTouchPoints: 5 }), 'touch');
  assert.equal(pickSharingLayout({ ...base, anyFinePointer: false, maxTouchPoints: 5 }), 'touch');
  assert.equal(pickSharingLayout({ ...base, maxTouchPoints: 10 }), 'desktop', 'touchscreen laptop with a mouse stays desktop');
  assert.equal(pickSharingLayout({ ...base, override: 'touch' }), 'touch');
});

test('auto-print guests can print more up to the per-photo cap', () => {
  assert.equal(canGuestPrintMore({ printEnabled: true, printMaxCopies: 1, copiesSent: 1 }), false);
  assert.equal(canGuestPrintMore({ printEnabled: true, printMaxCopies: 3, copiesSent: 1 }), true);
  assert.equal(canGuestPrintMore({ printEnabled: false, printMaxCopies: 3, copiesSent: 0 }), false);
});

test('countdown shows on the sharing and Sent screens when a timeout is set', () => {
  assert.equal(isSharingCountdownView('result'), true);
  assert.equal(isSharingCountdownView('delivery'), true);
  assert.equal(isSharingCountdownView('camera'), false);
  assert.equal(showSharingCountdown({ view: 'result', sharingScreenTimeout: 55 }), true);
  assert.equal(showSharingCountdown({ view: 'delivery', sharingScreenTimeout: 55 }), true);
  assert.equal(showSharingCountdown({ view: 'result', sharingScreenTimeout: 0 }), false);
  assert.equal(showSharingCountdown({ view: 'attract', sharingScreenTimeout: 55 }), false);
});

test('countdown ticking is paused until the share link is ready', () => {
  assert.equal(sharingCountdownShouldTick({ view: 'result', sharingScreenTimeout: 55, shareUrl: null }), false);
  assert.equal(sharingCountdownShouldTick({ view: 'result', sharingScreenTimeout: 55, shareUrl: '' }), false);
  assert.equal(sharingCountdownShouldTick({ view: 'result', sharingScreenTimeout: 55, shareUrl: 'https://example.com/p' }), true);
  assert.equal(sharingCountdownShouldTick({ view: 'delivery', sharingScreenTimeout: 55, shareUrl: 'https://example.com/p' }), true);
  assert.equal(sharingCountdownShouldTick({ view: 'result', sharingScreenTimeout: 0, shareUrl: 'https://example.com/p' }), false);
  assert.equal(sharingCountdownShouldTick({ view: 'camera', sharingScreenTimeout: 55, shareUrl: 'https://example.com/p' }), false);
});

test('countdown ticking pauses while an email or phone field is focused or a share sheet is open', () => {
  const ready = { view: 'result', sharingScreenTimeout: 30, shareUrl: 'https://example.com/p' };
  assert.equal(sharingCountdownShouldTick(ready), true);
  assert.equal(sharingCountdownShouldTick({ ...ready, inputFocused: true }), false);
  assert.equal(sharingCountdownShouldTick({ ...ready, sheetOpen: true }), false);
  assert.equal(sharingCountdownShouldTick({ ...ready, inputFocused: true, sheetOpen: true }), false);
  assert.equal(sharingCountdownShouldTick({ ...ready, inputFocused: false, sheetOpen: false }), true);
  assert.equal(sharingCountdownShouldTick({ ...ready, view: 'delivery', sheetOpen: true }), false);
});

test('thank-you hold is a short auto-return, not a second full sharing timeout', () => {
  assert.equal(THANK_YOU_HOLD_SECONDS, 5);
  assert.ok(THANK_YOU_HOLD_SECONDS < 30);
});

test('kiosk countdown does not run when there is no timeout', () => {
  const kiosk = readFileSync(new URL('../components/KioskMode.tsx', import.meta.url), 'utf8');
  const i = kiosk.indexOf('// Handle sharing/Sent countdown');
  assert.ok(i >= 0);
  const effect = kiosk.slice(i, kiosk.indexOf('}, [', i));
  assert.match(effect, /sharingCountdownShouldTick/);
  assert.match(effect, /shareUrl/);
});

test('kiosk shows the countdown on sharing and Sent layouts and resets it at the right times', () => {
  const kiosk = readFileSync(new URL('../components/KioskMode.tsx', import.meta.url), 'utf8');
  assert.match(kiosk, /showSharingCountdown\(\{ view, sharingScreenTimeout: event\.sharingScreenTimeout \}\)/);
  assert.match(kiosk, /setDeliveryCountdown\(sharingTimeout\);\s*setView\('result'\)/s);
  assert.match(kiosk, /const returnToSharing = \(\) => \{\s*setDeliveryCountdown\(sharingTimeout\);\s*setView\('result'\);\s*\}/s);
  assert.match(kiosk, /onClick=\{returnToSharing\}/);
  // Desktop sharing (result) layout includes the countdown next to Skip & Start Over.
  const desktopResult = kiosk.indexOf("t('kiosk.downloadNowOrSent')");
  assert.ok(desktopResult >= 0);
  const desktopSkip = kiosk.indexOf("t('kiosk.skipStartOver')", desktopResult);
  assert.ok(desktopSkip >= 0);
  const snippet = kiosk.slice(desktopResult, desktopSkip);
  assert.match(snippet, /renderCountdown\('text-xs md:text-sm text-slate-500'\)/);
  // Touch footer already renders the countdown for portrait and landscape.
  assert.match(kiosk, /renderCountdown\('text-xs md:text-sm text-slate-500'\)/);
});

test('kiosk pauses the share countdown during typing or an open sheet, and resets it on activity', () => {
  const kiosk = readFileSync(new URL('../components/KioskMode.tsx', import.meta.url), 'utf8');
  assert.match(kiosk, /inputFocused:\s*shareInputFocused/);
  assert.match(kiosk, /sheetOpen:\s*activeSheet !== null/);
  assert.match(kiosk, /t\('kiosk.needMoreTime'\)/);
  assert.match(kiosk, /onPointerDown=\{view === 'thank-you' \? undefined : bumpShareActivity\}/);
  assert.match(kiosk, /THANK_YOU_HOLD_SECONDS/);
  const thank = kiosk.indexOf('// Auto-return from Thank You');
  assert.ok(thank >= 0, 'thank-you auto-return effect is present');
  assert.match(kiosk.slice(thank, thank + 800), /resetKiosk\(\)/);
});

import { pickShareButtonColors, readableTextColor, relativeLuminance, SHARE_BUTTON_FALLBACK_BG } from './sharingScreen.ts';

test('share button colours come from the event palette, primary first', () => {
  const c = pickShareButtonColors({ primaryColor: '#1d4ed8', accentColor: '#f59e0b', secondaryColor: '#000000' });
  assert.equal(c.bg, '#1d4ed8');
  assert.equal(c.fg, '#ffffff');
  assert.equal(c.fromPalette, true);
});

test('share button colours fall back to accent, then secondary, when primary is missing or invalid', () => {
  assert.equal(pickShareButtonColors({ primaryColor: '', accentColor: '#be123c' }).bg, '#be123c');
  assert.equal(pickShareButtonColors({ primaryColor: 'red', accentColor: null, secondaryColor: '#0e7490' }).bg, '#0e7490');
});

test('very light palette colours are skipped so buttons stay visible', () => {
  assert.equal(pickShareButtonColors({ primaryColor: '#ffffff', accentColor: '#7c3aed' }).bg, '#7c3aed');
});

test('events without a usable palette keep the existing green', () => {
  const c = pickShareButtonColors({});
  assert.equal(c.bg, SHARE_BUTTON_FALLBACK_BG);
  assert.equal(c.fg, '#ffffff');
  assert.equal(c.fromPalette, false);
  assert.equal(pickShareButtonColors({ primaryColor: '#fafafa', accentColor: '#eee', secondaryColor: 'nope' }).fromPalette, false);
});

test('text colour flips to dark on bright fills and stays white on dark fills', () => {
  assert.equal(readableTextColor('#facc15'), '#0f172a');
  assert.equal(readableTextColor('#22d3ee'), '#0f172a');
  assert.equal(readableTextColor('#1e3a8a'), '#ffffff');
  assert.equal(pickShareButtonColors({ primaryColor: '#facc15' }).fg, '#0f172a');
});

test('relativeLuminance handles short hex and rejects junk', () => {
  assert.equal(relativeLuminance('#fff'), 1);
  assert.equal(relativeLuminance('#000'), 0);
  assert.equal(relativeLuminance('zzz'), null);
  assert.equal(relativeLuminance(undefined), null);
});

test('after a download the countdown can tick even if the share link never arrived', () => {
  assert.equal(sharingCountdownShouldTick({ view: 'result', sharingScreenTimeout: 30, shareUrl: null }), false);
  assert.equal(sharingCountdownShouldTick({ view: 'result', sharingScreenTimeout: 30, shareUrl: null, downloaded: true }), true);
  assert.equal(sharingCountdownShouldTick({ view: 'result', sharingScreenTimeout: 0, shareUrl: null, downloaded: true }), false);
});

test('countdown pauses on the sharing screen while a phone or email is typed but not sent', () => {
  const ready = { view: 'result', sharingScreenTimeout: 30, shareUrl: 'https://example.com/p' };
  assert.equal(sharingCountdownShouldTick({ ...ready, contactTyped: true }), false);
  assert.equal(sharingCountdownShouldTick({ ...ready, contactTyped: false }), true);
  // The Sent screen is not held by leftover typed text.
  assert.equal(sharingCountdownShouldTick({ ...ready, view: 'delivery', contactTyped: true }), true);
});

test('countdown pauses while a guest photo is regenerating', () => {
  const ready = { view: 'result', sharingScreenTimeout: 30, shareUrl: 'https://example.com/p' };
  assert.equal(sharingCountdownShouldTick({ ...ready, regenerateInFlight: true }), false);
  assert.equal(sharingCountdownShouldTick({ ...ready, regenerateInFlight: false }), true);
});

test('countdown stays paused while a queued send or print is still waiting', () => {
  const ready = { view: 'result', sharingScreenTimeout: 30, shareUrl: 'https://example.com/p' };
  assert.equal(sharingCountdownShouldTick({ ...ready, smsQueued: true }), false);
  assert.equal(sharingCountdownShouldTick({ ...ready, emailSending: true }), false);
  assert.equal(sharingCountdownShouldTick({ ...ready, printQueued: true }), false);
  assert.equal(sharingCountdownShouldTick({
    ...ready,
    shareUrl: null,
    deferredPending: true,
    smsQueued: true,
    heldForApproval: true,
  }), true);
});

test('countdown ticks for a deferred unapproved photo that has no share link yet', () => {
  assert.equal(sharingCountdownShouldTick({ view: 'result', sharingScreenTimeout: 30, shareUrl: null }), false);
  assert.equal(sharingCountdownShouldTick({ view: 'result', sharingScreenTimeout: 30, shareUrl: null, deferredPending: true }), true);
  assert.equal(sharingCountdownShouldTick({ view: 'result', sharingScreenTimeout: 0, shareUrl: null, deferredPending: true }), false);
});

test('kiosk restarts the countdown after a download and offers Full Screen next to Exit Kiosk', () => {
  const kiosk = readFileSync(new URL('../components/KioskMode.tsx', import.meta.url), 'utf8');
  const dl = kiosk.indexOf('const handleDownload = async () => {');
  assert.ok(dl >= 0);
  const body = kiosk.slice(dl, kiosk.indexOf('\n  };', dl));
  assert.equal((body.match(/markDownloaded\(\);/g) || []).length, 4);
  assert.match(body, /setPhotoDownloaded\(true\);\s*bumpShareActivity\(\);/);
  assert.match(kiosk, /contactTyped: !heldQueuedSend && !!\(phoneNumber\.trim\(\) \|\| emailAddress\.trim\(\)\)/);
  assert.equal((kiosk.match(/\{renderKioskCornerControls\(/g) || []).length, 7);
  assert.match(kiosk, /manualFullscreenExitRef\.current\) \{/);
});

test('leaving full screen with the Full Screen button asks for the kiosk passcode when the event has one', () => {
  const kiosk = readFileSync(new URL('../components/KioskMode.tsx', import.meta.url), 'utf8');
  const toggle = kiosk.indexOf('const handleToggleFullscreen =');
  const toggleBody = kiosk.slice(toggle, kiosk.indexOf('\n  };', toggle));
  // Exit branch: prompt for the passcode only when one is set; entering full screen has no prompt.
  assert.match(toggleBody, /if \(hasPasscode\) \{\s*setPasscodeAction\('fullscreen'\);/);
  assert.ok(toggleBody.indexOf("setPasscodeAction('fullscreen')") < toggleBody.indexOf('manualFullscreenExitRef.current = false;'));
  const submit = kiosk.indexOf('const handlePasscodeSubmit =');
  const submitBody = kiosk.slice(submit, kiosk.indexOf('\n  };', submit));
  assert.match(submitBody, /passcodeAction === 'fullscreen'[\s\S]*manualFullscreenExitRef\.current = true;\s*exitFullscreen\(\);/);
});
