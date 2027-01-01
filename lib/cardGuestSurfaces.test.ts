// Guest surfaces for trading cards: the guest only ever sees and receives ONE card (front and back side by side).
// The two-copy 5x7 print sheet exists only for the print job (the card-sheet-* upload). These checks read the source
// so a later edit cannot quietly start showing or sharing the sheet.
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { test } from 'node:test';
import {
  CARD_COPIES_PER_SHEET, CARD_H, CARD_PREVIEW_GAP, CARD_PREVIEW_H, CARD_PREVIEW_MARGIN, CARD_PREVIEW_W, CARD_W, CUT_Y, SHEET_H, SHEET_W,
} from './cardLayout.ts';

const read = (path: string) => readFileSync(new URL(path, import.meta.url), 'utf8');
const kiosk = read('../components/KioskMode.tsx');
const gen = kiosk.slice(kiosk.indexOf('let cardPrintSheet'));
const between = (src: string, from: string, to: string) => {
  const a = src.indexOf(from);
  assert.ok(a >= 0, 'missing ' + from);
  const b = src.indexOf(to, a);
  assert.ok(b > a, 'missing ' + to);
  return src.slice(a, b);
};

test('the guest image is one card, front and back side by side, and is not the print sheet', () => {
  assert.equal(CARD_PREVIEW_W, CARD_PREVIEW_MARGIN * 2 + CARD_W * 2 + CARD_PREVIEW_GAP);
  assert.equal(CARD_PREVIEW_H, CARD_PREVIEW_MARGIN * 2 + CARD_H);
  assert.equal(CARD_PREVIEW_W * 2 > SHEET_W, true); // room for exactly two card sides across, not four
  assert.ok(CARD_PREVIEW_W - CARD_PREVIEW_MARGIN * 2 - CARD_PREVIEW_GAP === CARD_W * 2, 'two card sides');
  assert.ok(CARD_PREVIEW_H < CARD_H * 2 && CARD_PREVIEW_H < CUT_Y + CARD_PREVIEW_MARGIN * 2, 'one card tall, not two stacked copies');
  assert.notEqual(CARD_PREVIEW_W, SHEET_W);
  assert.notEqual(CARD_PREVIEW_H, SHEET_H);
  assert.equal(CARD_COPIES_PER_SHEET, 2); // the sheet has two cards, the guest image has one
});

test('the kiosk shows, saves, uploads and shares the single-card preview; the sheet only goes to the print job', () => {
  // the card render swaps the AI image for the preview BEFORE finalComposite / cleanImage are taken from it
  const preview = kiosk.indexOf('genImage = card.previewDataUrl');
  assert.ok(preview > 0, 'preview replaces the guest image');
  assert.ok(kiosk.indexOf('const cleanImage = genImage') > preview, 'clean (saved/shared) image is the preview');
  assert.ok(kiosk.indexOf('const finalComposite = genImage') > preview, 'result screen / gallery image is the preview');
  assert.match(kiosk, /setFinalImage\(finalComposite\)/);
  assert.equal(kiosk.split('card.sheetDataUrl').length - 1, 1, 'the sheet is read exactly once');
  assert.match(kiosk, /cardPrintSheet = card\.sheetDataUrl/);
  // every other mention of the sheet sits inside the print-URL call (or its declaration/assignment)
  const printCall = between(kiosk, 'resolvePrintableImageUrl({', '}), { isSuccess');
  let rest = kiosk.replace(printCall, '').replace('let cardPrintSheet: string | null = null;', '').replace('cardPrintSheet = card.sheetDataUrl;', '');
  rest = rest.split('\n').filter(line => !line.trim().startsWith('//')).join('\n');
  assert.equal(rest.includes('cardPrintSheet'), false, 'the sheet is used nowhere else in KioskMode');
  assert.match(printCall, /compositedImage: cardPrintSheet \?\? finalComposite/);
  assert.match(printCall, /cardSheet: !!cardPrintSheet/);
});

test('every guest surface is fed from the preview: result and download, bucket/gallery, private link, SmugMug, Dropbox, SMS and email', () => {
  const save = between(gen, 'const savePhotoInBackground', 'holdBackgroundPhotoSave(sendEpoch');
  assert.match(save, /uploadGeneratedPhoto\(\s*cleanImage,\s*event\.id/); // clean copy in the event gallery and the share link
  assert.match(save, /uploadGeneratedPhoto\(\s*finalComposite,\s*event\.id/); // private sharing link
  assert.match(gen, /compressForUpload\(finalComposite, 1920/); // SmugMug
  assert.match(gen, /imageBase64: finalComposite/); // Dropbox
  // SMS / email send the share link (which points at the preview), never the print URL
  assert.match(kiosk, /sendEmail\(emailAddress\.trim\(\), shareUrlRef\.current \|\| pageUrl, generatedImageIdRef\.current \|\| imageId, event\.id\)/);
  assert.match(kiosk, /const downloadUrl = finalImage \|\| generatedImageUrl;/);
  // the printable URL goes only to the photo record's print column and the auto-print job
  const printable = gen.split('printableUrl');
  assert.ok(printable.length > 1);
  const guestSetters = ['setShareUrl(printableUrl', 'setGeneratedImageUrl(printableUrl', 'setFinalImage(printableUrl', 'sendSms(', 'sendEmail('];
  for (const bad of guestSetters.slice(0, 3)) assert.equal(kiosk.includes(bad), false, bad);
  const smsOrEmail = kiosk.split('\n').filter(line => /(sendSms|sendEmail)\(/.test(line) && !line.includes('import'));
  for (const line of smsOrEmail) assert.equal(/printableUrl|cardPrintSheet|sheetDataUrl/.test(line), false, line);
});

test('only the print code and the admin test preview ever touch the sheet', () => {
  const users: string[] = [];
  for (const dir of ['../components', '../services', '../src']) {
    const walk = (url: URL) => {
      for (const entry of readdirSync(url, { withFileTypes: true })) {
        const child = new URL(entry.name + (entry.isDirectory() ? '/' : ''), url);
        if (entry.isDirectory()) { walk(child); continue; }
        if (!/\.(tsx?|ts)$/.test(entry.name) || /\.test\./.test(entry.name)) continue;
        const text = readFileSync(child, 'utf8');
        if (/sheetDataUrl|composeCardSheet|\.sheet\b/.test(text)) users.push(child.pathname.split('/').slice(-2).join('/'));
      }
    };
    try { walk(new URL(dir + '/', import.meta.url)); } catch { /* folder missing */ }
  }
  assert.deepEqual(users.sort(), ['components/CardLayoutEditor.tsx', 'components/KioskMode.tsx', 'services/cardComposer.ts']);
  // the admin editor labels its sheet as a test print and shows the single-card preview separately
  const editor = read('../components/CardLayoutEditor.tsx');
  assert.match(editor, /alt="Card preview"/);
  assert.match(editor, /Download test sheet/);
});
