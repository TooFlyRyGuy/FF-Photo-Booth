import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import {
  CARD_SHEET_4X6_FILE_PREFIX,
  CARD_SHEET_FILE_PREFIX,
  DEFAULT_PRINT_SETTINGS,
  STATION_QUIET_MS,
  billableCopies,
  cardSheet4x6FileName,
  cardSheetFileName,
  choosePrintImageSource,
  cutForPaperSize,
  eventPrintColumns,
  formatLastSeen,
  friendlyPrintError,
  isMissingPrintSchema,
  parsePrintEventLimit,
  parsePrintMaxCopies,
  printEnqueueDecision,
  readEventPrintSettings,
  shouldAutoPrint,
  showGuestPrintButton,
  stationPresence,
} from './printStation.ts';

test('missing print fields mean printing is off', () => {
  const settings = readEventPrintSettings({});
  assert.equal(settings.printEnabled, false);
  assert.equal(settings.printPaperSize, '4x6');
  assert.equal(settings.printDelivery, 'button');
  assert.equal(settings.printMaxCopies, 1);
  assert.equal(settings.printEventLimit, null);
  assert.equal(showGuestPrintButton(settings), false);
  assert.equal(shouldAutoPrint(settings), false);
});

test('snake_case event columns map onto the booth settings', () => {
  const settings = readEventPrintSettings({
    print_enabled: true,
    print_paper_size: '2x6',
    print_delivery: 'auto',
    print_max_copies: 3,
    print_event_limit: 40,
  });
  assert.equal(settings.printEnabled, true);
  assert.equal(settings.printPaperSize, '2x6');
  assert.equal(settings.printCut, '2inch');
  assert.equal(settings.printDelivery, 'auto');
  assert.equal(settings.printMaxCopies, 3);
  assert.equal(settings.printEventLimit, 40);
  assert.equal(showGuestPrintButton(settings), false);
  assert.equal(shouldAutoPrint(settings), true);
});

test('the guest Print button shows only when printing is on and delivery is the button', () => {
  assert.equal(showGuestPrintButton({ printEnabled: true, printDelivery: 'button' }), true);
  assert.equal(showGuestPrintButton({ printEnabled: true, printDelivery: 'auto' }), false);
  assert.equal(showGuestPrintButton({ printEnabled: false, printDelivery: 'button' }), false);
});

test('2x6 is a strip and every other size is uncut', () => {
  assert.equal(cutForPaperSize('2x6'), '2inch');
  assert.equal(cutForPaperSize('4x6'), 'none');
  assert.equal(cutForPaperSize('5x7'), 'none');
  assert.equal(cutForPaperSize('not-a-size'), 'none');
  const columns = eventPrintColumns(readEventPrintSettings({ printEnabled: true, printPaperSize: '2x6' }));
  assert.equal(columns.print_cut, '2inch');
  assert.equal(columns.print_paper_size, '2x6');
});

test('copy and event limits ignore failed and cancelled jobs', () => {
  const used = billableCopies([
    { status: 'done', copies: 2 },
    { status: 'queued', copies: 1 },
    { status: 'failed', copies: 4 },
    { status: 'cancelled', copies: 5 },
  ]);
  assert.equal(used, 3);
});

test('enqueue decision respects the guest cap and the event cap', () => {
  assert.deepEqual(printEnqueueDecision({
    printEnabled: false,
    maxCopies: 2,
    eventLimit: null,
    requested: 1,
    imageCopiesUsed: 0,
    eventCopiesUsed: 0,
  }), { ok: false, reason: 'off' });

  assert.deepEqual(printEnqueueDecision({
    printEnabled: true,
    maxCopies: 2,
    eventLimit: null,
    requested: 1,
    imageCopiesUsed: 2,
    eventCopiesUsed: 0,
  }), { ok: false, reason: 'guest' });

  assert.deepEqual(printEnqueueDecision({
    printEnabled: true,
    maxCopies: 4,
    eventLimit: 10,
    requested: 2,
    imageCopiesUsed: 0,
    eventCopiesUsed: 9,
  }), { ok: false, reason: 'event' });

  assert.deepEqual(printEnqueueDecision({
    printEnabled: true,
    maxCopies: 4,
    eventLimit: null,
    requested: 2,
    imageCopiesUsed: 1,
    eventCopiesUsed: 0,
  }), { ok: true, copies: 2 });
});

test('print limit inputs: empty event limit is unlimited, copies stay in 1..20', () => {
  assert.equal(parsePrintEventLimit(''), null);
  assert.equal(parsePrintEventLimit('0'), null);
  assert.equal(parsePrintEventLimit('12'), 12);
  assert.equal(parsePrintMaxCopies(''), 1);
  assert.equal(parsePrintMaxCopies('0'), 1);
  assert.equal(parsePrintMaxCopies('25'), 20);
});

test('a composited photo is uploaded only when printing is on and it is not already https', () => {
  assert.equal(choosePrintImageSource({
    printEnabled: false,
    overlayApplied: true,
    existingHttpsUrl: null,
    cleanHttpsUrl: 'https://cdn.example/clean.jpg',
  }), 'skip');
  assert.equal(choosePrintImageSource({
    printEnabled: true,
    overlayApplied: true,
    existingHttpsUrl: 'https://cdn.example/overlay.jpg',
    cleanHttpsUrl: 'https://cdn.example/clean.jpg',
  }), 'existing');
  assert.equal(choosePrintImageSource({
    printEnabled: true,
    overlayApplied: false,
    existingHttpsUrl: null,
    cleanHttpsUrl: 'https://cdn.example/clean.jpg',
  }), 'clean');
  assert.equal(choosePrintImageSource({
    printEnabled: true,
    overlayApplied: true,
    existingHttpsUrl: null,
    cleanHttpsUrl: 'https://cdn.example/clean.jpg',
  }), 'upload');
});

test('a station is offline when the heartbeat is older than two minutes', () => {
  const now = Date.parse('2026-11-25T12:00:00Z');
  const recent = new Date(now - 30_000).toISOString();
  const stale = new Date(now - STATION_QUIET_MS - 1000).toISOString();
  assert.equal(stationPresence({ status: 'online', paused: false, lastSeenAt: recent }, now).label, 'Online');
  assert.equal(stationPresence({ status: 'online', paused: false, lastSeenAt: stale }, now).online, false);
  assert.equal(stationPresence({ status: 'unpaired', paused: false, lastSeenAt: null }, now).label, 'Unpaired');
  assert.equal(stationPresence({ status: 'printing', paused: true, lastSeenAt: recent }, now).label, 'Paused');
  assert.equal(formatLastSeen(null, now), 'No heartbeat yet');
  assert.equal(formatLastSeen(recent, now), 'Just now');
});

test('missing print schema errors are recognized and print errors stay readable', () => {
  assert.equal(isMissingPrintSchema({ code: 'PGRST205', message: 'print_stations' }), true);
  assert.equal(isMissingPrintSchema({ message: 'Could not find the function public.enqueue_print_job' }), true);
  assert.equal(isMissingPrintSchema({ message: 'permission denied' }), false);
  assert.equal(friendlyPrintError('guest copy limit reached'), 'This photo has already used its print copies.');
  assert.equal(friendlyPrintError('event print limit reached'), 'This event has reached its print limit.');
});

const between = (src: string, start: string, end: string) => {
  const i = src.indexOf(start);
  assert.ok(i >= 0, `missing ${start}`);
  const j = src.indexOf(end, i + start.length);
  return src.slice(i, j < 0 ? undefined : j);
};

test('printing controls live in Sharing Settings, behind Enable printing', () => {
  const admin = readFileSync(new URL('../components/AdminDashboard.tsx', import.meta.url), 'utf8');
  const sharing = between(admin, 'Sharing Settings', 'SmugMug Gallery Management');
  assert.ok(sharing.includes('Enable printing'));
  assert.ok(sharing.includes('editingEvent.printEnabled === true'));
  assert.ok(sharing.includes('Print size'));
  assert.ok(sharing.includes('Guest taps a Print button'));
  assert.ok(sharing.includes('Print automatically when the photo is ready'));
  assert.ok(sharing.includes('Max copies per guest'));
  assert.ok(sharing.includes('Event print limit'));
});

test('after SMS, Send to Another sits under Sent and above the print controls', () => {
  const kiosk = readFileSync(new URL('../components/KioskMode.tsx', import.meta.url), 'utf8');
  // Print now lives in the share icon row (tap opens the print sheet), on both layouts.
  assert.match(kiosk, /if \(view === 'result' \|\| view === 'delivery'\) \{\s+if \(printAvailable\) shareIcons\.push\(printIcon\);/);
  const desktopDelivery = between(kiosk, ") : view === 'delivery' ? (", "kiosk.getYourPhoto");
  const touchStart = kiosk.indexOf('// TOUCH LAYOUT');
  assert.ok(touchStart >= 0, 'touch layout exists');
  const touch = kiosk.slice(touchStart, kiosk.indexOf('// DESKTOP LAYOUT', touchStart));
  for (const [name, section] of [['desktop', desktopDelivery], ['touch', touch]] as const) {
    const sent = section.indexOf("t('kiosk.sent')");
    const sendAnother = section.indexOf("t('kiosk.sendToAnother')");
    const icons = section.indexOf('{renderIconRow()}');
    assert.ok(sent >= 0 && sendAnother > sent, `${name}: Send to Another stays under the Sent confirmation`);
    assert.ok(icons > sendAnother, `${name}: print (icon row) stays below Send to Another`);
  }
});

test('the kiosk print button is gated on printing and calls enqueue_print_job', () => {
  const kiosk = readFileSync(new URL('../components/KioskMode.tsx', import.meta.url), 'utf8');
  const controls = between(kiosk, 'const renderPrintControls', 'const renderView');
  assert.ok(controls.includes('if (!settings.printEnabled) return null'));
  assert.ok(controls.includes('showGuestPrintButton(settings)'));
  assert.ok(controls.includes("t('kiosk.sentToPrinter')"));
  assert.ok(kiosk.includes('enqueuePrintJob('));
  assert.ok(kiosk.includes('shouldAutoPrint(printSettings)'));
  assert.ok(kiosk.includes('printSettings.printEnabled ? printableUrl : null'));
});

test('the print SQL is additive and keeps the station contract', () => {
  const sql = readFileSync(new URL('../docs/print-station/print_station_schema.sql', import.meta.url), 'utf8');
  assert.doesNotMatch(sql, /drop\s+table/i);
  assert.doesNotMatch(sql, /drop\s+column/i);
  assert.doesNotMatch(sql, /drop\s+policy[^;]*anon_update_events/i);
  assert.doesNotMatch(sql, /create\s+policy\s+anon_update_events/i);
  assert.match(sql, /print_enabled boolean not null default false/);
  assert.match(sql, /enqueue_print_job/);
  assert.match(sql, /create_station_pairing/);
  assert.match(sql, /claim_print_job/);
  assert.match(sql, /guest copy limit reached/);
  assert.match(sql, /event print limit reached/);
  assert.match(sql, /retry_print_job/);
  assert.match(sql, /cancel_print_job/);
  assert.match(sql, /grant execute on function public\.enqueue_print_job\(uuid, text, uuid, text, text, integer, uuid\) to anon, authenticated/);
});

test('a trading card sheet is always uploaded fresh, even when a composited URL already exists', () => {
  const base = { printEnabled: true, overlayApplied: true, existingHttpsUrl: 'https://x/a.jpg', cleanHttpsUrl: 'https://x/b.jpg' };
  assert.equal(choosePrintImageSource(base), 'existing');
  assert.equal(choosePrintImageSource({ ...base, cardSheet: true }), 'upload');
  assert.equal(choosePrintImageSource({ ...base, overlayApplied: false, existingHttpsUrl: null, cardSheet: true }), 'upload');
  assert.equal(choosePrintImageSource({ ...base, printEnabled: false, cardSheet: true }), 'skip');
});

test('card sheets are named card-sheet-* so the Print Assistant cuts them into two 3.5x5 cards', () => {
  assert.equal(CARD_SHEET_FILE_PREFIX, 'card-sheet');
  assert.equal(cardSheetFileName('jpg', 1766000000000, 'ab12cd'), 'card-sheet-1766000000000-ab12cd.jpg');
  assert.equal(cardSheetFileName('png', 5, 'zz'), 'card-sheet-5-zz.png');
  assert.equal(CARD_SHEET_4X6_FILE_PREFIX, 'card-sheet-4x6');
  assert.equal(cardSheet4x6FileName('jpg', 1766000000000, 'ab12cd'), 'card-sheet-4x6-1766000000000-ab12cd.jpg');
  assert.equal(cardSheet4x6FileName('png', 5, 'zz'), 'card-sheet-4x6-5-zz.png');
});

test('card sheet media reads, writes and defaults with the other print settings', () => {
  assert.equal(DEFAULT_PRINT_SETTINGS.cardSheetMedia, '5x7');
  assert.equal(readEventPrintSettings(null).cardSheetMedia, '5x7');
  assert.equal(readEventPrintSettings({}).cardSheetMedia, '5x7');
  assert.equal(readEventPrintSettings({ card_sheet_media: '4x6' }).cardSheetMedia, '4x6');
  assert.equal(readEventPrintSettings({ cardSheetMedia: '4x6' }).cardSheetMedia, '4x6');
  assert.equal(readEventPrintSettings({ card_sheet_media: 'bogus' }).cardSheetMedia, '5x7');
  assert.equal(eventPrintColumns({ ...DEFAULT_PRINT_SETTINGS, cardSheetMedia: '4x6' }).card_sheet_media, '4x6');
  assert.equal(eventPrintColumns(DEFAULT_PRINT_SETTINGS).card_sheet_media, '5x7');
});

test('the kiosk passes the event card media through render, upload and the print job', () => {
  const kiosk = readFileSync(new URL('../components/KioskMode.tsx', import.meta.url), 'utf8');
  assert.match(kiosk, /cardSheet: !!cardPrintSheet/);
  assert.match(kiosk, /cardSheetMedia: printSettings\.cardSheetMedia/);
  assert.match(kiosk, /media: readEventPrintSettings\(event\)\.cardSheetMedia/);
  const service = readFileSync(new URL('../services/printStationService.ts', import.meta.url), 'utf8');
  assert.match(service, /cardSheetFileName\(/);
  assert.match(service, /cardSheet4x6FileName\(/);
  // The job's size still comes from the event's saved print_paper_size; 4x6 means no cut.
  assert.equal(cutForPaperSize('4x6'), 'none');
  assert.equal(cutForPaperSize('5x7'), 'none');
});

test('Clear & reprint shows only on jobs the reprint guard stopped, and calls clear then retry', () => {
  const service = readFileSync(new URL('../services/printStationService.ts', import.meta.url), 'utf8');
  const ui = readFileSync(new URL('../components/PrintStations.tsx', import.meta.url), 'utf8');
  // Same prefix the Print Assistant saves (PrintJobWorker.UnconfirmedMessage).
  assert.match(service, /REPRINT_GUARD_UNCONFIRMED_PREFIX = 'Reprint guard: an earlier attempt'/);
  assert.match(service, /job\.status === 'failed' && typeof job\.error === 'string' && job\.error\.startsWith\(REPRINT_GUARD_UNCONFIRMED_PREFIX\)/);
  const clearAt = service.indexOf("rpc('clear_unconfirmed_printed_sheets'");
  const retryAt = service.indexOf('await retryPrintJob(jobId);', clearAt);
  assert.ok(clearAt > 0 && retryAt > clearAt, 'clear runs before the retry');
  assert.match(service, /ReprintGuardUnavailableError\('Clear & reprint is not available yet/);
  assert.match(ui, /\{isReprintGuardHold\(job\) && \(/);
  assert.match(ui, /job\.status === 'failed' && !isReprintGuardHold\(job\) && \(/);
  assert.match(ui, /Check the printer output tray first/);
  assert.match(ui, /window\.confirm\(/);
});
