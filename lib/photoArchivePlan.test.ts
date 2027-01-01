import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { photoArchiveUploadPlan } from './photoArchivePlan.ts';

const kiosk = readFileSync(new URL('../components/KioskMode.tsx', import.meta.url), 'utf8');

const uploads = (shouldSkipClean: boolean, compositeDiffers: boolean) => {
  const plan = photoArchiveUploadPlan({ shouldSkipClean, compositeDiffers });
  return (plan.uploadClean ? 1 : 0) + (plan.uploadFinal ? 1 : 0);
};

test('skip clean + no separate overlay uploads the final photo once (trading cards, no-overlay prompts)', () => {
  const plan = photoArchiveUploadPlan({ shouldSkipClean: true, compositeDiffers: false });
  assert.equal(plan.uploadClean, false);
  assert.equal(plan.uploadFinal, true);
  assert.equal(plan.finalSharesCleanObject, true);
  assert.equal(uploads(true, false), 1);
});

test('skip clean + overlay skips the clean copy and uploads the final photo once', () => {
  const plan = photoArchiveUploadPlan({ shouldSkipClean: true, compositeDiffers: true });
  assert.equal(plan.uploadClean, false);
  assert.equal(plan.uploadFinal, true);
  assert.equal(plan.finalSharesCleanObject, false);
  assert.equal(uploads(true, true), 1);
});

test('keep clean + no separate overlay uploads the clean copy once and reuses it for the final copy', () => {
  const plan = photoArchiveUploadPlan({ shouldSkipClean: false, compositeDiffers: false });
  assert.equal(plan.uploadClean, true);
  assert.equal(plan.uploadFinal, false);
  assert.equal(plan.finalSharesCleanObject, true);
  assert.equal(uploads(false, false), 1);
});

test('keep clean + overlay uploads both the clean and final copies', () => {
  const plan = photoArchiveUploadPlan({ shouldSkipClean: false, compositeDiffers: true });
  assert.equal(plan.uploadClean, true);
  assert.equal(plan.uploadFinal, true);
  assert.equal(uploads(false, true), 2);
});

test('every combination uploads the final photo at least once', () => {
  for (const shouldSkipClean of [false, true]) {
    for (const compositeDiffers of [false, true]) {
      const plan = photoArchiveUploadPlan({ shouldSkipClean, compositeDiffers });
      const finalStored = plan.uploadFinal || (plan.uploadClean && plan.finalSharesCleanObject);
      assert.equal(finalStored, true, `skip=${shouldSkipClean} differs=${compositeDiffers}`);
    }
  }
});

test('AI and Regular Photo save paths both use the shared upload plan', () => {
  assert.match(kiosk, /import \{ photoArchiveUploadPlan \} from '\.\.\/lib\/photoArchivePlan';/);
  assert.equal((kiosk.match(/photoArchiveUploadPlan\(\{ shouldSkipClean, compositeDiffers \}\)/g) || []).length, 2);
  assert.equal((kiosk.match(/if \(archivePlan\.uploadClean(?: && !regularSaveProgress\.bucketPath)?\) \{/g) || []).length, 2);
  assert.equal((kiosk.match(/if \(archivePlan\.uploadFinal(?: && !regularSaveProgress\.overlayPath)?\) \{/g) || []).length, 2);
  assert.equal((kiosk.match(/if \(archivePlan\.finalSharesCleanObject\) \{/g) || []).length, 2);
  assert.equal(kiosk.includes('if (compositeDiffers) {\n'), false);
});
