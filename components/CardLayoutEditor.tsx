import React, { useEffect, useMemo, useRef, useState } from 'react';
import { CreditCard, RotateCcw, Upload, X, Download } from 'lucide-react';
import type { PromptCustomField } from '../types';
import {
  CARD_BLEED, CARD_CANVAS_H, CARD_CANVAS_W, CARD_SAFE_RECT, DEFAULT_CARD_BACK_PROMPT, DEFAULT_CARD_PROMPT_TEXT,
  MAX_BOTTOM_BAND_PERCENT, MAX_SAFE_MARGIN_PERCENT, MIN_SAFE_MARGIN_PERCENT,
  getCardLayout, setCardLayout, withoutCardLayout,
  type CardLayoutConfig,
} from '../lib/cardLayout';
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

/** Prompt-level settings for Trading card mode: the back prompt, the safe-area margin, overlay PNGs and a sheet preview. */
const CardLayoutEditor: React.FC<CardLayoutEditorProps> = ({ fields, onFieldsChange, promptText, onPromptTextChange, promptId }) => {
  const layout = useMemo(() => getCardLayout(fields), [fields]);
  const [uploading, setUploading] = useState<'front' | 'back' | null>(null);
  const [sheetUrl, setSheetUrl] = useState('');
  const [testSheetUrl, setTestSheetUrl] = useState('');
  const [previewUrl, setPreviewUrl] = useState('');
  const [previewError, setPreviewError] = useState('');
  const renderId = useRef(0);

  const update = (changes: Partial<CardLayoutConfig>) => {
    onFieldsChange(setCardLayout(fields, { ...layout, ...changes }));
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
            <button type="button" onClick={() => update(which === 'front' ? { frontOverlayUrl: null } : { backTemplateUrl: null })} className="inline-flex items-center gap-1 text-xs text-red-700 hover:underline">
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
      className="w-20 px-2 py-1 text-sm border-2 border-slate-300 rounded-md focus:outline-none focus:border-green-700"
    />
  );

  return (
    <div className="space-y-4 p-4 border-2 border-amber-300 bg-amber-50/40 rounded-xl">
      <div className="flex items-center gap-2">
        <CreditCard size={18} className="text-amber-700" />
        <h3 className="text-base font-bold text-slate-900">Trading card layout</h3>
      </div>
      <p className="text-xs text-slate-600">
        Each card is <strong>two AI images</strong>: the front (the prompt text above) and the back (the back prompt below). The AI writes all the text on both sides, using the guest's answers.
        Each guest card uses <strong>two generations' worth of credits</strong>. Both are made at the same time. If either fails, nothing is shown or printed. The booth puts your overlay PNGs on top
        and prints front + back on one 5×7 that the printer cuts into two 3.5×5 cards.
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
          The guest's photo is sent with the back prompt too, and the image model keeps that person's face, so ask for a small headshot rather than a big portrait.
          Variables you can use in the front and back prompts: {variables.map(v => <code key={v} className="mr-1">{'{' + v + '}'}</code>)}
          <code className="mr-1">{'{safe_margin}'}</code><code>{'{bottom_band_note}'}</code>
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

      <div className="flex flex-wrap items-center gap-6">
        <label className="flex items-center gap-2 text-sm text-slate-800">
          Safe-area margin
          {numberInput(layout.safeMarginPercent, MIN_SAFE_MARGIN_PERCENT, MAX_SAFE_MARGIN_PERCENT, (n) => update({ safeMarginPercent: n }))}
          %
        </label>
        <label className="flex items-center gap-2 text-sm text-slate-800">
          Front bottom band kept clear
          {numberInput(layout.frontBottomBandPercent, 0, MAX_BOTTOM_BAND_PERCENT, (n) => update({ frontBottomBandPercent: n }))}
          %
        </label>
      </div>
      <p className="text-[11px] text-slate-500 -mt-2">
        The AI is told to keep all text and important content this far from every edge ({'{safe_margin}'}), because your overlay frame covers the edges. The bottom band adds extra empty space at the bottom of the front for a nameplate frame (0 = none).
        If a prompt does not use {'{safe_margin}'}, a safe-area sentence is added automatically. The 2:3 AI image is trimmed to the 7:10 card, losing about 2.7% at the top and bottom, so the default 10% keeps text clear of the trim and the 0.25 in cut margin.
      </p>

      <p className="text-xs text-slate-600">
        Design both overlay PNGs at <strong>{CARD_CANVAS_W} × {CARD_CANVAS_H} px</strong> (3.5×5 in at 300 dpi plus {CARD_BLEED} px bleed on every side) with a transparent window, because the AI image sits underneath.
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
              <p className="text-[11px] text-slate-500 mt-1">5×7 print sheet. Red = printer cut line, blue = paper edge / card trim, green = safe area. Guides never print on guest cards.</p>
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
