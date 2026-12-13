import React, { useEffect, useMemo, useRef, useState } from 'react';
import { CreditCard, RotateCcw, Upload, X, Download } from 'lucide-react';
import type { PromptCustomField } from '../types';
import {
  CARD_BLEED, CARD_CANVAS_H, CARD_CANVAS_W, CARD_SAFE_RECT, DEFAULT_CARD_LAYOUT, SAMPLE_CARD_VALUES,
  getCardLayout, normalizeCardLayout, safeZoneIssues, setCardLayout, withoutCardLayout,
  type CardLayoutConfig,
} from '../lib/cardLayout';
import { browserCardEnv, buildTradingCard } from '../services/cardComposer';
import { uploadEventPromptOverlay } from '../services/backendService';

interface CardLayoutEditorProps {
  fields: PromptCustomField[];
  onFieldsChange: (fields: PromptCustomField[]) => void;
  promptId?: string;
}

type CanvasEl = HTMLCanvasElement;

/** Prompt-level settings for Trading Card mode: front overlay, back template, colours and text positions. */
const CardLayoutEditor: React.FC<CardLayoutEditorProps> = ({ fields, onFieldsChange, promptId }) => {
  const layout = useMemo(() => getCardLayout(fields), [fields]);
  const [slotsJson, setSlotsJson] = useState(() => JSON.stringify(layout.slots, null, 2));
  const [jsonError, setJsonError] = useState('');
  const [uploading, setUploading] = useState<'front' | 'back' | null>(null);
  const [sheetUrl, setSheetUrl] = useState('');
  const [testSheetUrl, setTestSheetUrl] = useState('');
  const [previewUrl, setPreviewUrl] = useState('');
  const [previewError, setPreviewError] = useState('');
  const renderId = useRef(0);

  useEffect(() => {
    setSlotsJson(JSON.stringify(layout.slots, null, 2));
    setJsonError('');
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [JSON.stringify(layout.slots)]);

  const update = (changes: Partial<CardLayoutConfig>) => {
    onFieldsChange(setCardLayout(fields, normalizeCardLayout({ ...layout, ...changes })));
  };

  const sampleValues = useMemo(() => {
    const values: Record<string, string> = { ...SAMPLE_CARD_VALUES };
    for (const field of withoutCardLayout<PromptCustomField>(fields)) {
      if (field.placeholder && !(field.placeholder in values)) values[field.placeholder] = field.label || field.placeholder;
    }
    return values;
  }, [fields]);

  // Live preview: the same renderer the kiosk uses, with sample text and guides.
  useEffect(() => {
    const id = ++renderId.current;
    const timer = setTimeout(async () => {
      try {
        const input = { layout, values: sampleValues, frontArt: null };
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
  }, [layout, sampleValues]);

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

  const applySlots = () => {
    try {
      const parsed = JSON.parse(slotsJson);
      if (!Array.isArray(parsed)) throw new Error('Text positions must be a JSON list ( [ ... ] ).');
      const next = normalizeCardLayout({ ...layout, slots: parsed });
      if (next.slots.length !== parsed.length) throw new Error('Some entries were not valid (each needs side "front" or "back", text, x, y, w, h).');
      onFieldsChange(setCardLayout(fields, next));
      setJsonError('');
    } catch (err) {
      setJsonError(err instanceof Error ? err.message : 'Invalid JSON');
    }
  };

  const issues = safeZoneIssues(layout);

  const uploadSlot = (which: 'front' | 'back') => {
    const url = which === 'front' ? layout.frontOverlayUrl : layout.backTemplateUrl;
    const title = which === 'front' ? 'Front overlay (frame PNG with a transparent window)' : 'Back template PNG';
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
          <p className="text-xs text-slate-500 mb-2">None yet. The built-in placeholder {which === 'front' ? 'frame' : 'back'} is used.</p>
        )}
        <label className="mt-2 inline-flex items-center gap-2 px-3 py-1.5 text-xs font-semibold rounded-md bg-slate-800 text-white cursor-pointer hover:bg-slate-700">
          <Upload size={14} /> {uploading === which ? 'Uploading…' : url ? 'Replace PNG' : 'Upload PNG'}
          <input type="file" accept="image/png,image/webp,image/jpeg" className="hidden" disabled={uploading !== null} onChange={(e) => handleUpload(e, which)} />
        </label>
      </div>
    );
  };

  const colorInput = (key: 'primaryColor' | 'accentColor' | 'borderColor' | 'backColor', label: string) => (
    <label className="flex items-center gap-2 text-xs text-slate-700">
      <input type="color" value={layout[key]} onChange={(e) => update({ [key]: e.target.value } as Partial<CardLayoutConfig>)} className="w-8 h-8 border border-slate-300 rounded" />
      {label}
    </label>
  );

  return (
    <div className="space-y-4 p-4 border-2 border-amber-300 bg-amber-50/40 rounded-xl">
      <div className="flex items-center gap-2">
        <CreditCard size={18} className="text-amber-700" />
        <h3 className="text-base font-bold text-slate-900">Trading card layout</h3>
      </div>
      <p className="text-xs text-slate-600">
        The AI makes the front art only. The booth draws your front overlay on top, renders the back from your back template,
        writes the guest's answers into the text boxes below, and prints front + back on one 5×7 that the printer cuts into two 3.5×5 cards.
        Design both PNGs at <strong>{CARD_CANVAS_W} × {CARD_CANVAS_H} px</strong> (3.5×5 in at 300 dpi plus {CARD_BLEED} px bleed on every side).
        Keep text and faces inside the green safe box: {CARD_BLEED + CARD_SAFE_RECT.x} px from the left and right of the PNG and {CARD_BLEED + CARD_SAFE_RECT.y} px from the top and bottom.
        A per-event prompt overlay (Events → prompt → Custom overlay) replaces the front overlay for that event.
      </p>

      <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
        {uploadSlot('front')}
        {uploadSlot('back')}
      </div>

      <div className="flex flex-wrap gap-4">
        {colorInput('primaryColor', 'Primary')}
        {colorInput('accentColor', 'Accent')}
        {colorInput('borderColor', 'Front border')}
        {colorInput('backColor', 'Back paper')}
        <span className="text-[11px] text-slate-500 self-center">(colours only affect the built-in placeholders)</span>
      </div>

      <div>
        <div className="flex items-center justify-between mb-1">
          <label className="text-sm font-semibold text-slate-800">Text positions (front nameplate and back)</label>
          <button type="button" onClick={() => onFieldsChange(setCardLayout(fields, { ...layout, slots: DEFAULT_CARD_LAYOUT.slots.map(s => ({ ...s })) }))} className="inline-flex items-center gap-1 text-xs text-slate-600 hover:text-slate-900">
            <RotateCcw size={12} /> Reset to defaults
          </button>
        </div>
        <p className="text-[11px] text-slate-500 mb-1">
          One entry per text box, in card pixels (1050 × 1500, top-left is 0,0, bleed not included). <code>text</code> can use the prompt's variables, e.g. <code>{'{team} • {position}'}</code>.
          Optional: align (left/center/right), valign (top/middle/bottom), color, strokeColor, fontWeight, maxFontSize, minFontSize, maxLines, uppercase. Text shrinks to fit its box.
        </p>
        <textarea value={slotsJson} onChange={(e) => setSlotsJson(e.target.value)} rows={10} spellCheck={false} className="w-full px-3 py-2 border-2 border-slate-300 rounded-lg font-mono text-xs focus:outline-none focus:border-green-700" />
        <div className="flex items-center gap-3 mt-1">
          <button type="button" onClick={applySlots} className="px-3 py-1.5 text-xs font-semibold rounded-md bg-green-700 text-white hover:bg-green-800">Apply text positions</button>
          {jsonError && <span className="text-xs text-red-700">{jsonError}</span>}
        </div>
        {issues.length > 0 && (
          <ul className="mt-2 text-xs text-amber-800 list-disc pl-5">
            {issues.map(issue => <li key={issue.slotId}><strong>{issue.slotId}</strong> ({issue.side}): {issue.message}. It may be cut off or sit on the cut line.</li>)}
          </ul>
        )}
      </div>

      <div>
        <p className="text-sm font-semibold text-slate-800 mb-1">Preview (sample guest, no AI art)</p>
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
