import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  BOOTH_STYLE_CLOSING,
  REFERENCE_ROLES,
  ROLE_AWARE_CLOSING,
  boothReferenceClosing,
  boothReferenceText,
  boothStyleReferenceText,
  normalizeReferenceRole,
  referenceRoleInstruction,
  studioReferenceLines,
} from './referenceRoles.ts';

// The wrapper exactly as gemini-generate-image wrote it before roles existed (v90).
// Kept only to document the old wording; since Dec 16 2026 the default is the neutral text below.
const OLD_CLOSING = ` Under no circumstances should the output contain any facial features, face shape, skin tone, or identity from the reference image(s). The reference is for lighting, color, and atmosphere ONLY.`;
function oldBoothReferenceBlock(refs: Array<{ url?: string; strength?: number }>): string {
  let out = '';
  for (let i = 0; i < refs.length; i++) {
    const strength = refs[i].strength ?? 30;
    const imageNum = i + 2;
    out += ` Image ${imageNum} (sent after the source) is a REFERENCE IMAGE. Apply the artistic style from Image ${imageNum} at ${strength}% intensity. Style means colors, lighting, and atmosphere only -- never facial features.`;
  }
  return out + OLD_CLOSING;
}
// Neutral default wording approved by Fun on Dec 16 2026 ("change it back on both and push to live").
const NEW_CLOSING = ` Never copy facial features, face shape, skin tone, or identity from any reference image; the guest's face comes only from the source photo.`;
function neutralBoothReferenceBlock(refs: Array<{ url?: string; strength?: number }>): string {
  let out = '';
  for (let i = 0; i < refs.length; i++) {
    const strength = refs[i].strength ?? 30;
    out += ` Image ${i + 2} (sent after the source) is REFERENCE IMAGE ${i + 1}. Use it exactly as the prompt text describes for REFERENCE IMAGE ${i + 1}. (Reference strength: ${strength}%.)`;
  }
  return out + NEW_CLOSING;
}
function newBoothReferenceBlock(refs: Array<any>): string {
  let out = '';
  for (let i = 0; i < refs.length; i++) out += boothReferenceText(refs[i], i);
  return out + boothReferenceClosing(refs);
}

test('default constants use the neutral wording (Dec 16 2026)', () => {
  assert.equal(BOOTH_STYLE_CLOSING, NEW_CLOSING);
  assert.equal(boothStyleReferenceText(2, 30), neutralBoothReferenceBlock([{ strength: 30 }]).slice(0, -NEW_CLOSING.length));
  assert.equal(boothStyleReferenceText(3, 45), ' Image 3 (sent after the source) is REFERENCE IMAGE 2. Use it exactly as the prompt text describes for REFERENCE IMAGE 2. (Reference strength: 45%.)');
});

test('missing, style, empty and unknown roles give the neutral text', () => {
  const cases = [
    [{ url: 'a', strength: 30 }],
    [{ url: 'a', strength: 30 }, { url: 'b', strength: 50 }],
    [{ url: 'a' }],
    [{ url: 'a', strength: 0, role: 'style' }, { url: 'b', strength: 94, role: 'STYLE' }],
    [{ url: 'a', role: '' }, { url: 'b', role: null }],
    [{ url: 'a', role: 'something-unknown' }],
  ];
  for (const refs of cases) assert.equal(newBoothReferenceBlock(refs), neutralBoothReferenceBlock(refs));
  assert.equal(boothReferenceClosing(undefined), NEW_CLOSING);
  assert.equal(boothReferenceClosing([]), NEW_CLOSING);
});

// Snapshot of every stored prompts.reference_images value (read-only SELECT, Dec 15 2026): [refs, legacy?, reference_strength].
const STORED: Array<[Array<{ url: string; strength?: number }> | null, boolean, number | null]> = [[null,true,50],[null,true,50],[null,true,50],[null,true,50],[null,true,50],[null,true,50],[[{"url":"https://ufbjphmsblgwzkofpgai.supabase.co/storage/v1/object/public/prompt-images/1792785294424-5cz1qend.jpg","strength":50}],false,50],[null,true,50],[null,true,50],[null,true,50],[null,true,50],[null,true,50],[null,true,50],[null,true,50],[[{"url":"https://ufbjphmsblgwzkofpgai.supabase.co/storage/v1/object/public/prompt-images/1793731984373-cmn3fykg.jpg","strength":50}],true,50],[null,true,50],[[{"url":"https://ufbjphmsblgwzkofpgai.supabase.co/storage/v1/object/public/prompt-images/1794956076965-d51l98bg.jpg","strength":30}],true,30],[null,true,50],[null,true,50],[null,true,50],[null,true,50],[[{"url":"https://ufbjphmsblgwzkofpgai.supabase.co/storage/v1/object/public/prompt-images/migrated/36470a4b-e6b3-4ee7-9c9f-cb3a5ebcfd81_reference.jpg","strength":50}],false,50],[[{"url":"https://ufbjphmsblgwzkofpgai.supabase.co/storage/v1/object/public/prompt-images/1792785357223-va8j9epf.jpg","strength":50}],false,50],[null,true,50],[[{"url":"https://ufbjphmsblgwzkofpgai.supabase.co/storage/v1/object/public/prompt-images/reference/9660559b-6377-4e26-9548-84f0a27cf506_1770009964442.jpg","strength":50}],false,50],[[{"url":"https://ufbjphmsblgwzkofpgai.supabase.co/storage/v1/object/public/prompt-images/migrated/3cf01af1-e4e1-4bcb-bd44-a6195a7f8a9c_reference.jpg","strength":50}],false,50],[null,true,50],[null,true,50],[null,true,50],[null,true,50],[[{"url":"https://ufbjphmsblgwzkofpgai.supabase.co/storage/v1/object/public/prompt-images/1792535721972-sdw0jj2o.jpg","strength":50}],true,50],[[{"url":"https://ufbjphmsblgwzkofpgai.supabase.co/storage/v1/object/public/prompt-images/1796744784157-nu8n7tbk.jpg","strength":50},{"url":"https://ufbjphmsblgwzkofpgai.supabase.co/storage/v1/object/public/prompt-images/1796744784488-bckfksuq.jpg","strength":50}],true,50],[null,true,50],[null,true,50],[[{"url":"https://ufbjphmsblgwzkofpgai.supabase.co/storage/v1/object/public/prompt-images/1791034897508-nrqocx57.jpg","strength":29}],false,29],[null,true,50],[null,true,50],[[{"url":"https://ufbjphmsblgwzkofpgai.supabase.co/storage/v1/object/public/prompt-images/1794956076965-d51l98bg.jpg","strength":30}],true,30],[[{"url":"https://ufbjphmsblgwzkofpgai.supabase.co/storage/v1/object/public/prompt-images/1794956076965-d51l98bg.jpg","strength":30}],true,30],[[{"url":"https://ufbjphmsblgwzkofpgai.supabase.co/storage/v1/object/public/prompt-images/migrated/6ecc4122-9f33-4044-a40a-ac6aa4585603_reference.jpg","strength":50}],false,50],[[{"url":"https://ufbjphmsblgwzkofpgai.supabase.co/storage/v1/object/public/prompt-images/1795032578073-7hd770z2.jpg","strength":30}],false,30],[null,true,50],[[{"url":"https://ufbjphmsblgwzkofpgai.supabase.co/storage/v1/object/public/prompt-images/274f2dd5-9843-4518-872d-88c2e0f225f5/reference_1793733551152.jpg","strength":30}],false,30],[null,true,50],[[{"url":"https://ufbjphmsblgwzkofpgai.supabase.co/storage/v1/object/public/prompt-images/migrated/7f834bea-0426-417f-b000-b0a9c4c4170f_reference.jpg","strength":50}],false,50],[[{"url":"https://ufbjphmsblgwzkofpgai.supabase.co/storage/v1/object/public/prompt-images/1795032456022-pqlevtk8.jpg","strength":30}],true,30],[[{"url":"https://ufbjphmsblgwzkofpgai.supabase.co/storage/v1/object/public/prompt-images/1794956076965-d51l98bg.jpg","strength":30}],true,30],[null,true,50],[null,true,50],[null,true,50],[null,true,50],[null,true,50],[null,true,50],[null,true,50],[null,true,50],[[{"url":"https://ufbjphmsblgwzkofpgai.supabase.co/storage/v1/object/public/prompt-images/1794956076965-d51l98bg.jpg","strength":30},{"url":"https://ufbjphmsblgwzkofpgai.supabase.co/storage/v1/object/public/prompt-images/1796749863555-8bvvkmty.jpg","strength":30}],true,30],[null,true,50],[null,true,50],[null,true,50],[null,true,50],[null,true,50],[null,true,50],[null,true,50],[null,true,50],[[{"url":"https://ufbjphmsblgwzkofpgai.supabase.co/storage/v1/object/public/prompt-images/1796015468226-7drhdhtz.jpg","strength":94}],true,50],[null,true,50],[[{"url":"https://ufbjphmsblgwzkofpgai.supabase.co/storage/v1/object/public/prompt-images/1795032256165-rj7wvd8t.jpg","strength":30}],true,30],[[{"url":"https://ufbjphmsblgwzkofpgai.supabase.co/storage/v1/object/public/prompt-images/1795032514261-61dj1zl5.jpg","strength":30}],true,30],[null,true,50],[null,true,50],[null,true,50],[null,true,50],[null,true,50],[null,true,50],[null,true,50],[null,true,50],[null,true,50],[null,true,50],[[{"url":"https://ufbjphmsblgwzkofpgai.supabase.co/storage/v1/object/public/prompt-images/1795032359784-8yulrz80.jpg","strength":30}],false,30],[null,true,50],[[{"url":"https://ufbjphmsblgwzkofpgai.supabase.co/storage/v1/object/public/prompt-images/7f5b1fe9-09be-436d-9926-50f32447a7a1-reference-1778018067923.png","strength":50}],false,50],[null,true,50],[null,true,50],[null,true,50],[null,true,50],[null,true,50],[null,true,50],[null,true,50],[[{"url":"https://ufbjphmsblgwzkofpgai.supabase.co/storage/v1/object/public/prompt-images/1794956076965-d51l98bg.jpg","strength":30}],true,30],[null,true,50],[[{"url":"https://ufbjphmsblgwzkofpgai.supabase.co/storage/v1/object/public/prompt-images/migrated/d39d2869-a54b-4c67-94e0-9e3a8953e678_reference.jpg","strength":50}],false,50],[null,true,50],[null,true,50],[null,true,50],[null,true,50],[null,true,50],[null,true,50],[[{"url":"https://ufbjphmsblgwzkofpgai.supabase.co/storage/v1/object/public/prompt-images/1794956076965-d51l98bg.jpg","strength":30}],true,30],[null,true,50],[[{"url":"https://ufbjphmsblgwzkofpgai.supabase.co/storage/v1/object/public/prompt-images/migrated/a2ac999b-a1d8-450d-9ceb-46b30866f197_reference.jpg","strength":50}],true,50],[[{"url":"https://ufbjphmsblgwzkofpgai.supabase.co/storage/v1/object/public/prompt-images/1795032412001-oav1tg2p.jpg","strength":30}],true,30],[[{"url":"https://ufbjphmsblgwzkofpgai.supabase.co/storage/v1/object/public/prompt-images/migrated/f8d38c00-a85e-4e28-bc7a-0f664abeab92_reference.jpg","strength":50}],false,50]];

test('every stored prompts.reference_images value renders the neutral text', () => {
  let arrays = 0;
  let legacy = 0;
  for (const [refs, isLegacy, strength] of STORED) {
    if (Array.isArray(refs) && refs.length > 0) {
      assert.equal(newBoothReferenceBlock(refs), neutralBoothReferenceBlock(refs));
      assert.doesNotMatch(newBoothReferenceBlock(refs), /atmosphere only|atmosphere ONLY|artistic style/);
      arrays++;
    } else if (isLegacy) {
      // Legacy single reference_image_url path: fixed 30% text, now the neutral wording (index.ts calls boothStyleReferenceText).
      assert.equal(boothStyleReferenceText(2, 30) + boothReferenceClosing(undefined), neutralBoothReferenceBlock([{ strength: 30 }]));
      legacy++;
    }
  }
  assert.equal(arrays, 30);
  assert.equal(legacy, 72);
  console.log(`stored reference sets checked: ${arrays} reference_images arrays + ${legacy} legacy single references`);
});

test('role text names the image and the reference number, and keeps a face ban', () => {
  for (const { key } of REFERENCE_ROLES) {
    if (key === 'style') continue;
    const text = boothReferenceText({ url: 'x', strength: 30, role: key, roleLabel: 'Mascot' }, 1);
    assert.ok(text.startsWith(' Image 3 (sent after the source) is REFERENCE IMAGE 2. '), key);
    assert.match(text, /face/i, key);
    assert.doesNotMatch(text, /atmosphere only|atmosphere ONLY/, key);
  }
});

test('character and logo roles say what to copy', () => {
  assert.match(referenceRoleInstruction({ role: 'character' }, 2, 1), /costume/);
  assert.match(referenceRoleInstruction({ role: 'character' }, 2, 1), /NOT a face reference/);
  assert.match(referenceRoleInstruction({ role: 'logo' }, 3, 2), /Reproduce the logo or brand mark shown in Image 3 exactly/);
});

test('custom role injects label and note; notes are appended for other roles', () => {
  const c = boothReferenceText({ role: 'custom', roleLabel: 'Mascot  outfit', roleNote: 'Only the jersey' }, 0);
  assert.match(c, /CUSTOM REFERENCE \(Mascot outfit\)/);
  assert.match(c, /Note: Only the jersey/);
  const l = boothReferenceText({ role: 'logo', roleNote: 'Chest emblem only' }, 0);
  assert.match(l, /Note: Chest emblem only/);
  // A note on a style reference is ignored, so style stays identical.
  assert.equal(boothReferenceText({ role: 'style', roleNote: 'ignored', strength: 30 }, 0), boothStyleReferenceText(2, 30));
});

test('mixed roles: style entries keep old text, closing switches only when a role is set', () => {
  const refs = [{ url: 'a', strength: 30 }, { url: 'b', strength: 40, role: 'logo' }];
  assert.equal(boothReferenceText(refs[0], 0), boothStyleReferenceText(2, 30));
  assert.equal(boothReferenceClosing(refs), ROLE_AWARE_CLOSING);
  assert.match(ROLE_AWARE_CLOSING, /Under no circumstances should the output contain any facial features/);
});

test('normalizeReferenceRole', () => {
  assert.equal(normalizeReferenceRole(undefined), 'style');
  assert.equal(normalizeReferenceRole(' Logo '), 'logo');
  assert.equal(normalizeReferenceRole('bogus'), 'style');
});

test('Prompt Studio lines: null when all style, per-reference lines otherwise', () => {
  assert.equal(studioReferenceLines([{ strength: 30 } as any]), null);
  const s = studioReferenceLines([{ role: 'character' } as any, { role: 'logo' } as any]);
  assert.ok(s);
  assert.match(s!.usageLine, /Image 2 \(REFERENCE IMAGE 1\) is a CHARACTER/);
  assert.match(s!.usageLine, /Image 3 \(REFERENCE IMAGE 2\) is a LOGO/);
});

test('index.ts uses the role helpers', () => {
  const src = readFileSync(new URL('./index.ts', import.meta.url), 'utf8');
  assert.match(src, /boothReferenceText\(ref, i\)/);
  assert.match(src, /boothReferenceClosing\(referenceImages\)/);
  // Legacy single-reference paths use the shared default text, not an inline style-only string.
  assert.equal((src.match(/boothStyleReferenceText\(2, 30\)/g) || []).length, 3);
  assert.doesNotMatch(src, /Style means colors, lighting, and atmosphere only/);
});
