import React, { useEffect, useMemo, useRef, useState } from 'react';
import { CreditCard, RotateCcw, Upload, X, Download } from 'lucide-react';
import type { PromptCustomField } from '../types';
import {
  CARD_BLEED, CARD_CANVAS_H, CARD_CANVAS_W, CARD_H, CARD_SAFE_RECT, CARD_W, DEFAULT_CARD_BACK_PROMPT, DEFAULT_CARD_PROMPT_TEXT,
  MAX_SAFE_MARGIN_PERCENT, MIN_SAFE_MARGIN_PERCENT,
  getCardLayout, setCardLayout, withoutCardLayout,
  type CardLayoutConfig, type CardSide, type MarginSource, type SideMargins, appendedSafeArea,
} from '../lib/cardLayout';
import { defaultSideMargins, type DetectedSafeMargins } from '../lib/cardSafeArea';
import { detectOverlayMargins } from '../services/cardOverlayMargins';
import { browserCardEnv, buildTradingCard, drawSampleArt } from '../services/cardComposer';
import { uploadEventPromptOverlay } from '../services/backendService';

interface CardLayoutEditorProps {
  fields: PromptCustomField[];
  onFieldsChange: (fields: PromptCustomField[]) => void;
  promptText: string;
  onPromptTextChange: (text: string) => void;
  promptId?: string;
}

type CanvasEl = HTMLCanvasElement;

const SOURCE_LABEL: Record<MarginSource, string> = {
  default: 'default (no overlay measured)',
  legacy: 'from an older layout',
  detected: 'measured from the overlay',
  manual: 'set by hand',
};

/** Prompt-level settings for Trading card mode: the back prompt, per-side safe-area margins (auto-detected from the overlay PNGs), overlay PNGs and a sheet preview. */
const CardLayoutEditor: React.FC<CardLayoutEditorProps> = ({ fields, onFieldsChange, promptText, onPromptTextChange, promptId }) => {
  const layout = useMemo(() => getCardLayout(fields), [fields]);
  const [uploading, setUploading] = useState<'front' | 'back' | null>(null);
  const [sheetUrl, setSheetUrl] = useState('');
  const [testSheetUrl, setTestSheetUrl] = useState('');
  const [previewUrl, setPreviewUrl] = useState('');
  const [previewError, setPreviewError] = useState('');
  const renderId = useRef(0);
  const [detecting, setDetecting] = useState<CardSide | null>(null);
  const [detectNote, setDetectNote] = useState<Record<CardSide, string>>({ front: '', back: '' });
  // Async work (uploads, detection) must build on the latest fields, not the ones from when it started.
  const fieldsRef = useRef(fields);
  fieldsRef.current = fields;
  const autoDetected = useRef(new Set<string>());

  const update = (changes: Partial<CardLayoutConfig>) => {
    const next = setCardLayout(fieldsRef.current, { ...getCardLayout(fieldsRef.current), ...changes });
    fieldsRef.current = next;
    onFieldsChange(next);
  };

  const overlayUrlFor = (side: CardSide, l: CardLayoutConfig = getCardLayout(fieldsRef.current)) => (side === 'front' ? l.frontOverlayUrl : l.backTemplateUrl);

  const detectedLine = (m: SideMargins) => 'Detected: top ' + m.top + '%, right ' + m.right + '%, bottom ' + m.bottom + '%, left ' + m.left + '%.';

  const noteFor = (result: DetectedSafeMargins): string => {
    if (result.status === 'empty') return 'Detected: the overlay has no visible artwork, so the 10% default is used.';
    if (result.status === 'opaque') return 'Detected: the overlay has no transparent window to measure, so the 10% default is used.';
    return detectedLine(result.margins);
  };

  /** Measure the overlay and store the four margins for that side. If the PNG cannot be read the margins stay as they are. */
  const detectFor = async (side: CardSide, url: string) => {
    setDetecting(side);
    try {
      const result = await detectOverlayMargins(url);
      const current = getCardLayout(fieldsRef.current);
      if (overlayUrlFor(side, current) !== url) return; // overlay changed while measuring
      update(side === 'front'
        ? { frontMargins: result.margins, frontMarginsSource: result.status === 'detected' ? 'detected' : 'default' }
        : { backMargins: result.margins, backMarginsSource: result.status === 'detected' ? 'detected' : 'default' });
      setDetectNote(n => ({ ...n, [side]: noteFor(result) }));
    } catch (err) {
      console.error('Overlay margin detection failed:', err);
      const why = err instanceof Error && err.message && !/Failed to load image/.test(err.message) ? err.message : 'The overlay image could not be loaded.';
      setDetectNote(n => ({ ...n, [side]: 'Re-detect failed: ' + why + ' The margins were not changed; set them by hand if needed.' }));
    } finally {
      setDetecting(null);
    }
  };

  // An overlay that loads without measured margins (older layouts, or margins never detected) is measured once.
  useEffect(() => {
    for (const side of ['front', 'back'] as CardSide[]) {
      const url = overlayUrlFor(side);
      const source = side === 'front' ? layout.frontMarginsSource : layout.backMarginsSource;
      const key = side + '|' + url;
      if (url && (source === 'default' || source === 'legacy') && !autoDetected.current.has(key)) {
        autoDetected.current.add(key);
        void detectFor(side, url);
      }
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [layout.frontOverlayUrl, layout.backTemplateUrl, layout.frontMarginsSource, layout.backMarginsSource]);

  const setMargin = (side: CardSide, edge: keyof SideMargins, value: number) => {
    const current = side === 'front' ? layout.frontMargins : layout.backMargins;
    update(side === 'front'
      ? { frontMargins: { ...current, [edge]: value }, frontMarginsSource: 'manual' }
      : { backMargins: { ...current, [edge]: value }, backMarginsSource: 'manual' });
  };

  const variables = useMemo(
    () => withoutCardLayout<PromptCustomField>(fields).map(f => f.placeholder).filter(Boolean),
    [fields],
  );

  // Live preview: the same framing code the kiosk uses, with wordless placeholder art and guides.
  useEffect(() => {
    const id = ++renderId.current;
    const timer = setTimeout(async () => {
      try {
        const input = { layout, frontArt: drawSampleArt(browserCardEnv, 'front'), backArt: drawSampleArt(browserCardEnv, 'back') };
        const [withGuides, clean] = await Promise.all([
          buildTradingCard(browserCardEnv, { ...input, guides: true }),
          buildTradingCard(browserCardEnv, input),
        ]);
        if (id !== renderId.current) return;
        setSheetUrl((withGuides.sheet as CanvasEl).toDataURL('image/jpeg', 0.85));
        setPreviewUrl((clean.preview as CanvasEl).toDataURL('image/jpeg', 0.85));
        setTestSheetUrl((clean.sheet as CanvasEl).toDataURL('image/jpeg', 0.95));
        setPreviewError('');
      } catch (err) {
        if (id === renderId.current) setPreviewError(err instanceof Error ? err.message : 'Preview failed');
      }
    }, 300);
    return () => clearTimeout(timer);
  }, [layout]);

  const handleUpload = async (e: React.ChangeEvent<HTMLInputElement>, which: 'front' | 'back') => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setUploading(which);
    try {
      const url = await uploadEventPromptOverlay(file, promptId || 'new', which === 'front' ? 'card-front' : 'card-back');
      update(which === 'front' ? { frontOverlayUrl: url } : { backTemplateUrl: url });
      autoDetected.current.add(which + '|' + url);
      void detectFor(which, url); // a new overlay: measure it right away
    } catch (err) {
      console.error('Card template upload failed:', err);
      alert('Upload failed. Please try again.');
    } finally {
      setUploading(null);
    }
  };

  const uploadSlot = (which: 'front' | 'back') => {
    const url = which === 'front' ? layout.frontOverlayUrl : layout.backTemplateUrl;
    const title = which === 'front' ? 'Front overlay (frame PNG with a transparent window)' : 'Back template (frame PNG with a transparent window)';
    return (
      <div className="p-3 border-2 border-slate-200 rounded-lg bg-white">
        <p className="text-sm font-semibold text-slate-800 mb-2">{title}</p>
        {url ? (
          <div className="flex items-center gap-3">
            <img src={url} alt={title} className="h-24 w-auto border border-slate-200 rounded bg-[repeating-conic-gradient(#e2e8f0_0_25%,#fff_0_50%)] bg-[length:16px_16px]" />
            <button type="button" onClick={() => {
              update(which === 'front'
                ? { frontOverlayUrl: null, frontMargins: defaultSideMargins(), frontMarginsSource: 'default' }
                : { backTemplateUrl: null, backMargins: defaultSideMargins(), backMarginsSource: 'default' });
              setDetectNote(n => ({ ...n, [which]: '' }));
            }} className="inline-flex items-center gap-1 text-xs text-red-700 hover:underline">
              <X size={14} /> Remove (use built-in placeholder)
            </button>
          </div>
        ) : (
          <p className="text-xs text-slate-500 mb-2">None yet. The built-in placeholder frame is used.</p>
        )}
        <label className="mt-2 inline-flex items-center gap-2 px-3 py-1.5 text-xs font-semibold rounded-md bg-slate-800 text-white cursor-pointer hover:bg-slate-700">
          <Upload size={14} /> {uploading === which ? 'Uploading…' : url ? 'Replace PNG' : 'Upload PNG'}
          <input type="file" accept="image/png,image/webp,image/jpeg" className="hidden" disabled={uploading !== null} onChange={(e) => handleUpload(e, which)} />
        </label>
      </div>
    );
  };

  const colorInput = (key: 'primaryColor' | 'accentColor' | 'borderColor', label: string) => (
    <label className="flex items-center gap-2 text-xs text-slate-700">
      <input type="color" value={layout[key]} onChange={(e) => update({ [key]: e.target.value } as Partial<CardLayoutConfig>)} className="w-8 h-8 border border-slate-300 rounded" />
      {label}
    </label>
  );

  const numberInput = (value: number, min: number, max: number, onChange: (n: number) => void) => (
    <input
      type="number"
      min={min}
      max={max}
      value={value}
      onChange={(e) => { const n = parseInt(e.target.value, 10); if (Number.isFinite(n)) onChange(Math.min(max, Math.max(min, n))); }}
      className="w-full px-2 py-1 text-sm border-2 border-slate-300 rounded-md focus:outline-none focus:border-green-700"
    />
  );

  const marginPanel = (side: CardSide) => {
    const margins = side === 'front' ? layout.frontMargins : layout.backMargins;
    const source = side === 'front' ? layout.frontMarginsSource : layout.backMarginsSource;
    const url = overlayUrlFor(side);
    const edges: { key: keyof SideMargins; label: string }[] = [
      { key: 'top', label: 'Top' }, { key: 'right', label: 'Right' }, { key: 'bottom', label: 'Bottom' }, { key: 'left', label: 'Left' },
    ];
    return (
      <div className="p-3 border-2 border-slate-200 rounded-lg bg-white">
        <div className="flex items-center justify-between mb-2">
          <p className="text-sm font-semibold text-slate-800">{side === 'front' ? 'Front' : 'Back'} safe-area margins</p>
          <button
            type="button"
            disabled={!url || detecting !== null}
            onClick={() => { const latest = overlayUrlFor(side); if (latest) void detectFor(side, latest); }}
            title={url ? 'Measure the overlay PNG again' : 'Upload an overlay PNG first'}
            className="inline-flex items-center gap-1 text-xs text-slate-700 hover:text-slate-900 disabled:opacity-40"
          >
            <RotateCcw size={12} /> {detecting === side ? 'Measuring…' : 'Re-detect from overlay'}
          </button>
        </div>
        <div className="grid grid-cols-4 gap-2">
          {edges.map(({ key, label }) => (
            <label key={key} className="text-[11px] text-slate-600">
              {label} %
              {numberInput(margins[key], MIN_SAFE_MARGIN_PERCENT, MAX_SAFE_MARGIN_PERCENT, (n) => setMargin(side, key, n))}
            </label>
          ))}
        </div>
        <p className="text-[11px] text-slate-500 mt-1">
          {SOURCE_LABEL[source]}{!url && source === 'default' ? '. Upload an overlay to measure it.' : ''}
          {detectNote[side] && <span className={'block ' + (/failed|Could not/.test(detectNote[side]) ? 'text-red-700' : 'text-green-800')}>{detectNote[side]}</span>}
        </p>
        <p className="text-[11px] text-slate-500 mt-2 italic">Added to the end of the {side} prompt: {appendedSafeArea(layout, side)}</p>
      </div>
    );
  };

  return (
    <div className="space-y-4 p-4 border-2 border-amber-300 bg-amber-50/40 rounded-xl">
      <div className="flex items-center gap-2">
        <CreditCard size={18} className="text-amber-700" />
        <h3 className="text-base font-bold text-slate-900">Trading card layout</h3>
      </div>
      <p className="text-xs text-slate-600">
        Each card is <strong>two AI images</strong>: the front (the prompt text above) and the back (the back prompt below). The AI writes all the text on both sides, using the guest's answers.
        Each guest card uses <strong>two generations' worth of credits</strong>. Both are made at the same time. If either fails, nothing is shown or printed. The booth puts your overlay PNGs on top
        and prints them on one 5×7: each 3.5×5 half holds one card with the front and back side by side (the bottom half is a second copy), so one print gives two cards. Staff cut each half down the middle with a paper trimmer and slide front and back back to back into a penny sleeve.
      </p>

      <div>
        <div className="flex items-center justify-between mb-1">
          <label className="text-sm font-semibold text-slate-800">Back prompt</label>
          <button type="button" onClick={() => update({ backPrompt: DEFAULT_CARD_BACK_PROMPT })} className="inline-flex items-center gap-1 text-xs text-slate-600 hover:text-slate-900">
            <RotateCcw size={12} /> Reset back prompt to default
          </button>
        </div>
        <textarea
          value={layout.backPrompt}
          onChange={(e) => update({ backPrompt: e.target.value })}
          rows={9}
          className="w-full px-3 py-2 border-2 border-slate-300 rounded-lg text-sm focus:outline-none focus:border-green-700"
        />
        <p className="text-[11px] text-slate-500 mt-1">
          The guest's photo and this prompt's style reference images (the same ones the front gets) are sent with the back prompt too. The image model keeps that person's face, so ask for a small headshot rather than a big portrait.
          Variables you can use in the front and back prompts: {variables.map(v => <code key={v} className="mr-1">{'{' + v + '}'}</code>)}
          You do not need any margin variable: the safe-area instruction for each side is added automatically as a separate paragraph at the end of the prompt when the card is made.
        </p>
        <button
          type="button"
          onClick={() => onPromptTextChange(DEFAULT_CARD_PROMPT_TEXT)}
          disabled={promptText === DEFAULT_CARD_PROMPT_TEXT}
          className="mt-1 inline-flex items-center gap-1 text-xs text-slate-600 hover:text-slate-900 disabled:opacity-40"
        >
          <RotateCcw size={12} /> Reset front prompt (the AI prompt text above) to the card default
        </button>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
        {marginPanel('front')}
        {marginPanel('back')}
      </div>
      <p className="text-[11px] text-slate-500 -mt-2">
        The booth looks at your overlay PNG and measures how far its solid artwork reaches in from each edge (plus a little padding), then tells the AI to keep all text and faces out of those strips.
        Margins are percent of the image height (top, bottom) or width (left, right). Measured margins never go below the print minimum (7% top and bottom, 10% left and right) because of the hand-trim line, the paper edge and the 2:3 art fitted inside the 2.5×3.5 card.
        Change any number by hand if you like (it then shows "set by hand"), or press Re-detect after editing the PNG.
        At generation the booth always adds the margins as their own paragraph at the end of the front and back prompts, so you never need to put them in the prompt text. Older margin placeholders such as {'{safe_margin}'} are removed automatically.
      </p>

      <p className="text-xs text-slate-600">
        Design both overlay PNGs at <strong>{CARD_CANVAS_W} × {CARD_CANVAS_H} px</strong> (a 2.5×3.5 in card at 300 dpi = {CARD_W} × {CARD_H} px, plus {CARD_BLEED} px bleed on every side) with a transparent window, because the AI image sits underneath.
        Keep frame details that matter inside the green safe box: {CARD_BLEED + CARD_SAFE_RECT.x} px from the left and right of the PNG and {CARD_BLEED + CARD_SAFE_RECT.y} px from the top and bottom.
        A per-event prompt overlay (Events → prompt → Custom overlay) replaces the front overlay for that event.
      </p>

      <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
        {uploadSlot('front')}
        {uploadSlot('back')}
      </div>

      <div className="flex flex-wrap gap-4">
        {colorInput('primaryColor', 'Front/back base')}
        {colorInput('accentColor', 'Frame line')}
        {colorInput('borderColor', 'Front border')}
        <span className="text-[11px] text-slate-500 self-center">(colours only affect the built-in placeholder frames)</span>
      </div>

      <div>
        <p className="text-sm font-semibold text-slate-800 mb-1">Preview (placeholder art, no text)</p>
        {previewError && <p className="text-xs text-red-700">{previewError}</p>}
        <div className="grid grid-cols-1 md:grid-cols-2 gap-3 items-start">
          {previewUrl && <img src={previewUrl} alt="Card preview" className="w-full border border-slate-200 rounded" />}
          {sheetUrl && (
            <div>
              <img src={sheetUrl} alt="5x7 print sheet with cut line" className="w-full max-w-xs border border-slate-200 rounded" />
              <p className="text-[11px] text-slate-500 mt-1">5×7 print sheet: two copies of the card, front | back. Red = printer cut line, orange = hand-trim line between front and back, blue = card trim, green = safe area. Guides never print on guest cards.</p>
              {testSheetUrl && (
                <a href={testSheetUrl} download="trading-card-test-sheet-5x7.jpg" className="mt-1 inline-flex items-center gap-1 text-xs text-green-800 hover:underline">
                  <Download size={12} /> Download test sheet (1548 × 2138) for a test print
                </a>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
};

export default CardLayoutEditor;
