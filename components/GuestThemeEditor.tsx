import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Copy,
  Monitor,
  Palette,
  RotateCcw,
  ShieldCheck,
  Smartphone,
  Sparkles,
  Tablet,
  Upload,
  Wand2,
} from 'lucide-react';
import { Event } from '../types';
import {
  DEFAULT_GUEST_THEME,
  GUEST_THEME_FONTS,
  GUEST_THEME_PRESETS,
  GuestBackgroundType,
  GuestButtonRadius,
  GuestButtonStyle,
  GuestFlowBackgroundMode,
  GuestLogoPosition,
  GuestLogoSize,
  GuestTheme,
  GuestThemeFont,
  autoFixThemeContrast,
  checkThemeContrast,
  getFontCssFamily,
  getGuestButtonStyle,
  getGuestScreenBackgroundStyle,
  getGuestThemeGoogleFontsUrl,
  isCustomThemeActive,
  normalizeGuestTheme,
  guestModePickerPreviewTiles,
} from '../lib/guestTheme';
import { getEventById } from '../services/backendService';
import { uploadEventAssetFile, uploadEventImageFile } from '../services/eventAssets';

interface GuestThemeEditorProps {
  eventId: string;
  eventName: string;
  value: GuestTheme | null | undefined;
  otherEvents: Pick<Event, 'id' | 'name' | 'date'>[];
  /** The event's enabled kiosk modes, so the Mode Picker preview matches the real kiosk. */
  enabledModes?: readonly string[] | null;
  onChange: (next: GuestTheme | null) => void;
}

type PreviewDevice = 'desktop' | 'ipad' | 'phone';
type PreviewScreen = 'start' | 'mode-picker' | 'sharing';

const DEVICE_FRAME_CLASSES: Record<PreviewDevice, string> = {
  desktop: 'w-full aspect-[16/10] max-w-[540px]',
  ipad: 'w-full aspect-[4/3] max-w-[440px]',
  phone: 'w-[240px] aspect-[9/16]',
};

export const GuestThemeEditor: React.FC<GuestThemeEditorProps> = ({
  eventId,
  eventName,
  value,
  otherEvents,
  enabledModes,
  onChange,
}) => {
  const isActive = isCustomThemeActive(value);
  const theme: GuestTheme = useMemo(
    () => (value ? normalizeGuestTheme(value) : DEFAULT_GUEST_THEME),
    [value]
  );

  const [previewDevice, setPreviewDevice] = useState<PreviewDevice>('ipad');
  const [previewScreen, setPreviewScreen] = useState<PreviewScreen>('start');
  const [showSafeArea, setShowSafeArea] = useState(false);
  const [copySourceId, setCopySourceId] = useState('');
  const [copyStatus, setCopyStatus] = useState<string | null>(null);
  const [uploadingField, setUploadingField] = useState<string | null>(null);
  const [uploadError, setUploadError] = useState<string | null>(null);

  const contrast = useMemo(() => checkThemeContrast(theme), [theme]);
  const previewModeTiles = useMemo(() => guestModePickerPreviewTiles(enabledModes), [enabledModes]);

  // Load selected Google Fonts for live preview
  useEffect(() => {
    if (!isActive) return;
    const url = getGuestThemeGoogleFontsUrl(theme);
    if (!url) return;
    const linkId = 'guest-theme-preview-fonts';
    let link = document.getElementById(linkId) as HTMLLinkElement | null;
    if (!link) {
      link = document.createElement('link');
      link.id = linkId;
      link.rel = 'stylesheet';
      document.head.appendChild(link);
    }
    if (link.href !== url) {
      link.href = url;
    }
  }, [isActive, theme.headingFont, theme.bodyFont]);

  const updateTheme = (patch: Partial<GuestTheme>) => {
    onChange(normalizeGuestTheme({ ...theme, ...patch, enabled: true }));
  };

  const handleEnableToggle = (enabled: boolean) => {
    if (!enabled) {
      onChange(null);
    } else {
      onChange(normalizeGuestTheme({ ...(value || DEFAULT_GUEST_THEME), enabled: true }));
    }
  };

  const handlePresetSelect = (presetId: string) => {
    const preset = GUEST_THEME_PRESETS.find((p) => p.id === presetId);
    if (!preset) return;
    onChange(
      normalizeGuestTheme({
        ...preset.theme,
        // Preserve event-specific identity & media assets when switching visual presets
        logoUrl: theme.logoUrl,
        brandName: theme.brandName,
        backgroundImageUrl: theme.backgroundImageUrl,
        backgroundVideoUrl: theme.backgroundVideoUrl,
        backgroundVideoPosterUrl: theme.backgroundVideoPosterUrl,
        welcomeTitle: theme.welcomeTitle,
        welcomeSubtitle: theme.welcomeSubtitle,
        startButtonLabel: theme.startButtonLabel,
        modePickerTitle: theme.modePickerTitle,
        sharingHeadline: theme.sharingHeadline,
        enabled: true,
      })
    );
  };

  const handleCopyFromEvent = async (sourceId: string) => {
    setCopySourceId(sourceId);
    setCopyStatus(null);
    if (!sourceId) return;
    try {
      const source = await getEventById(sourceId);
      if (!source) {
        setCopyStatus('Could not load selected event.');
        return;
      }
      if (source.guestTheme) {
        onChange(normalizeGuestTheme({ ...source.guestTheme, enabled: true }));
        setCopyStatus(`Copied guest theme from "${source.name}".`);
      } else {
        onChange(
          normalizeGuestTheme({
            ...DEFAULT_GUEST_THEME,
            logoUrl: source.logoUrl || '',
            brandName: source.name || '',
            primaryColor: source.primaryColor || DEFAULT_GUEST_THEME.primaryColor,
            secondaryColor: source.secondaryColor || DEFAULT_GUEST_THEME.secondaryColor,
            accentColor: source.accentColor || DEFAULT_GUEST_THEME.accentColor,
            backgroundImageUrl: source.backgroundImageUrl || '',
            backgroundType: source.backgroundImageUrl ? 'image' : 'gradient',
            enabled: true,
          })
        );
        setCopyStatus(`Imported branding colors & assets from "${source.name}".`);
      }
    } catch (err: any) {
      setCopyStatus(err?.message || 'Failed to copy theme from event.');
    }
  };

  const handleUploadAsset = async (
    file: File | undefined,
    field: 'logoUrl' | 'backgroundImageUrl' | 'backgroundVideoUrl' | 'backgroundVideoPosterUrl'
  ) => {
    if (!file) return;
    setUploadError(null);
    setUploadingField(field);
    try {
      const assetId = eventId || 'draft';
      if (field === 'backgroundVideoUrl') {
        const url = await uploadEventAssetFile(file, assetId, 'video', 'any');
        updateTheme({ backgroundVideoUrl: url, backgroundType: 'video' });
      } else {
        const storageField = field === 'logoUrl' ? 'logo' : 'background';
        const { value: uploadedUrl } = await uploadEventImageFile(file, assetId, storageField);
        if (field === 'backgroundImageUrl') {
          updateTheme({ backgroundImageUrl: uploadedUrl, backgroundType: 'image' });
        } else {
          updateTheme({ [field]: uploadedUrl });
        }
      }
    } catch (err: any) {
      setUploadError(err?.message || 'Upload failed.');
    } finally {
      setUploadingField(null);
    }
  };

  const renderPreview = () => {
    const isStart = previewScreen === 'start';
    const bgStyle = getGuestScreenBackgroundStyle(theme, isStart);
    const btnStyle = getGuestButtonStyle(theme);
    const headingStyle = { fontFamily: getFontCssFamily(theme.headingFont), color: theme.textColor };
    const showMediaBg =
      (isStart || theme.flowBackgroundMode === 'match-start') &&
      (theme.backgroundType === 'image' || theme.backgroundType === 'video');
    const logoHeight = theme.logoSize === 'sm' ? 'h-6' : theme.logoSize === 'lg' ? 'h-12' : 'h-9';
    const displayTitle = theme.welcomeTitle || 'Tap to Start';
    const displaySubtitle = theme.welcomeSubtitle || (theme.brandName || eventName || 'AI Photo Experience');
    const displayCta = theme.startButtonLabel || 'Start';
    const displayModeTitle = theme.modePickerTitle || 'Choose Your Mode';
    const displayShareHeadline = theme.sharingHeadline || 'Get Your Photo';

    const showLogoHere =
      Boolean(theme.logoUrl) &&
      theme.logoPosition !== 'hidden' &&
      (isStart ? theme.showLogoOnStart : theme.showLogoOnFlow);

    return (
      <div className="flex flex-col items-center">
        <div
          className={`relative overflow-hidden rounded-2xl border-2 border-slate-700 shadow-xl transition-all ${DEVICE_FRAME_CLASSES[previewDevice]}`}
          style={bgStyle}
        >
          {/* Image / Video background */}
          {showMediaBg && theme.backgroundType === 'image' && theme.backgroundImageUrl && (
            <img
              src={theme.backgroundImageUrl}
              alt="Theme background"
              className="absolute inset-0 w-full h-full object-cover"
            />
          )}
          {showMediaBg && theme.backgroundType === 'video' && theme.backgroundVideoUrl && (
            <video
              src={theme.backgroundVideoUrl}
              poster={theme.backgroundVideoPosterUrl || undefined}
              autoPlay
              loop
              muted
              playsInline
              className="absolute inset-0 w-full h-full object-cover"
            />
          )}
          {showMediaBg && (
            <div
              className="absolute inset-0 pointer-events-none"
              style={{ backgroundColor: `rgba(0, 0, 0, ${theme.scrimOpacity})` }}
            />
          )}

          {/* Safe-area overlay */}
          {showSafeArea && (
            <div className="absolute inset-0 z-30 pointer-events-none">
              <div className="absolute inset-3 border-2 border-dashed border-amber-400/90 rounded-lg" />
              <div className="absolute top-1 left-1/2 -translate-x-1/2 bg-amber-400 text-slate-950 text-[9px] font-bold px-2 py-0.5 rounded-full">
                SAFE AREA / NOTCH MARGIN
              </div>
              <div className="absolute top-2 right-2 w-6 h-6 border border-amber-400/80 rounded bg-amber-400/20" />
              <div className="absolute bottom-2 left-2 w-6 h-6 border border-amber-400/80 rounded bg-amber-400/20" />
            </div>
          )}

          {/* Logo */}
          {showLogoHere && (
            <div
              className={`absolute top-3 z-20 ${
                theme.logoPosition === 'top-left' ? 'left-3' : 'left-1/2 -translate-x-1/2'
              }`}
            >
              <img src={theme.logoUrl} alt={theme.brandName || eventName} className={`${logoHeight} object-contain`} />
            </div>
          )}

          {/* Screen body */}
          <div className="relative z-10 h-full w-full flex flex-col items-center justify-center p-4 text-center">
            {previewScreen === 'start' && (
              <div className="space-y-2.5 max-w-[85%]">
                {theme.showTitleOnStart && (
                  <h3 className="text-xl sm:text-2xl font-bold leading-tight" style={headingStyle}>
                    {displayTitle}
                  </h3>
                )}
                {theme.showSubtitleOnStart && (
                  <p className="text-xs opacity-85 tracking-wide" style={{ color: theme.textColor }}>
                    {displaySubtitle}
                  </p>
                )}
                <div className="pt-1">
                  <span
                    className="inline-block px-5 py-2 text-xs font-bold tracking-wide"
                    style={btnStyle}
                  >
                    {displayCta}
                  </span>
                </div>
              </div>
            )}

            {previewScreen === 'mode-picker' && (
              <div className="w-full space-y-3 pt-6">
                <h3 className="text-base font-bold" style={headingStyle}>
                  {displayModeTitle}
                </h3>
                <div className={`grid gap-2 ${previewDevice === 'phone' ? 'grid-cols-1' : 'grid-cols-3'}`}>
                  {previewModeTiles.map(({ key, label, enabled }) => (
                    <div
                      key={key}
                      className={`rounded-xl p-2.5 border text-center ${enabled ? '' : 'opacity-60'}`}
                      style={{
                        backgroundColor: theme.surfaceColor,
                        borderColor: theme.accentColor,
                        color: theme.textColor,
                      }}
                    >
                      <div className="text-sm font-bold" style={headingStyle}>{label}</div>
                      <div className="text-[10px] opacity-75 mt-0.5">Tap to begin</div>
                    </div>
                  ))}
                </div>
              </div>
            )}

            {previewScreen === 'sharing' && (
              <div className="w-full space-y-2.5 pt-6">
                <h3 className="text-base font-bold" style={headingStyle}>
                  {displayShareHeadline}
                </h3>
                <div className={`grid gap-2.5 items-center ${previewDevice === 'phone' ? 'grid-cols-1' : 'grid-cols-2'}`}>
                  <div
                    className="aspect-[3/4] max-h-28 mx-auto w-20 rounded-lg border flex items-center justify-center text-[10px] opacity-80"
                    style={{ backgroundColor: theme.surfaceColor, borderColor: theme.accentColor }}
                  >
                    Guest Photo
                  </div>
                  <div
                    className="rounded-xl p-2.5 space-y-1.5 border text-left"
                    style={{ backgroundColor: theme.surfaceColor, borderColor: `${theme.textColor}22` }}
                  >
                    <div className="text-[10px] font-semibold" style={{ color: theme.textColor }}>
                      Send via SMS or Email
                    </div>
                    <div
                      className="w-full py-1.5 px-2.5 text-center text-[10px] font-bold"
                      style={btnStyle}
                    >
                      Send Photo
                    </div>
                  </div>
                </div>
              </div>
            )}

            {/* Start screen bottom controls preview */}
            {previewScreen === 'start' && theme.showLanguagePicker && (
              <div
                className="absolute bottom-2.5 left-1/2 -translate-x-1/2 flex gap-1 px-2 py-0.5 rounded-full text-[9px] border"
                style={{
                  backgroundColor: theme.surfaceColor,
                  borderColor: `${theme.textColor}33`,
                  color: theme.textColor,
                }}
              >
                <span className="font-bold">EN</span>
                <span className="opacity-60">ES</span>
                <span className="opacity-60">FR</span>
              </div>
            )}
            {previewScreen === 'start' && theme.showLastPhotoButton && (
              <div
                className="absolute bottom-2.5 right-2.5 px-2 py-0.5 rounded-full text-[9px] border"
                style={{
                  backgroundColor: theme.surfaceColor,
                  borderColor: `${theme.textColor}33`,
                  color: theme.textColor,
                }}
              >
                Last Photo
              </div>
            )}
          </div>
        </div>
      </div>
    );
  };

  return (
    <div className="pt-6 border-t-2 border-slate-200 space-y-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h4 className="text-lg font-bold text-slate-900 flex items-center gap-2">
            <Palette className="w-5 h-5 text-green-700" />
            Guest Experience &amp; Branding
          </h4>
          <p className="text-xs text-slate-600 mt-0.5">
            Styles the guest kiosk screens only — separate from your photo/card overlays.
          </p>
        </div>

        <label className="inline-flex items-center gap-2.5 cursor-pointer bg-slate-100 hover:bg-slate-200 px-3.5 py-2 rounded-lg border border-slate-300">
          <input
            type="checkbox"
            checked={isActive}
            onChange={(e) => handleEnableToggle(e.target.checked)}
            className="w-4 h-4 rounded border-slate-400 text-green-700 focus:ring-green-700"
          />
          <span className="text-sm font-semibold text-slate-800">
            Enable Custom Guest Theme
          </span>
        </label>
      </div>

      {!isActive ? (
        <div className="rounded-xl border border-slate-200 bg-slate-50 px-4 py-3 text-xs text-slate-600">
          Using the default Fun Frame kiosk appearance (zero change for existing events). Turn on{' '}
          <strong>Enable Custom Guest Theme</strong> above to apply presets, custom fonts, video/image
          start screens, button styling, copy overrides, and live device previews.
        </div>
      ) : (
        <div className="grid grid-cols-1 xl:grid-cols-12 gap-6 items-start">
          {/* Left: Controls */}
          <div className="xl:col-span-7 space-y-5">
            {/* Presets + Copy from Event + Reset */}
            <div className="rounded-xl border border-slate-200 bg-slate-50 p-4 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-xs font-bold uppercase tracking-wider text-slate-600 flex items-center gap-1.5">
                  <Sparkles className="w-3.5 h-3.5 text-green-700" />
                  Presets
                </span>
                <button
                  type="button"
                  onClick={() => onChange({ ...DEFAULT_GUEST_THEME, enabled: true })}
                  className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-600 hover:text-slate-900 px-2.5 py-1 rounded-md border border-slate-300 bg-white"
                >
                  <RotateCcw className="w-3.5 h-3.5" />
                  Reset to Default
                </button>
              </div>

              <div className="grid grid-cols-2 sm:grid-cols-5 gap-2">
                {GUEST_THEME_PRESETS.map((preset) => {
                  const selected = theme.presetId === preset.id;
                  return (
                    <button
                      key={preset.id}
                      type="button"
                      onClick={() => handlePresetSelect(preset.id)}
                      className={`p-2 rounded-lg border-2 text-left transition-all ${
                        selected
                          ? 'border-green-600 bg-white shadow-sm'
                          : 'border-slate-200 bg-white hover:border-slate-400'
                      }`}
                      title={preset.description}
                    >
                      <div className="flex items-center gap-1 mb-1.5">
                        <span className="w-4 h-4 rounded-full border border-black/15" style={{ background: preset.theme.backgroundColor }} />
                        <span className="w-4 h-4 rounded-full border border-black/15" style={{ background: preset.theme.primaryColor }} />
                        <span className="w-4 h-4 rounded-full border border-black/15" style={{ background: preset.theme.accentColor }} />
                      </div>
                      <div className="text-[11px] font-semibold text-slate-800 leading-tight">{preset.name}</div>
                    </button>
                  );
                })}
              </div>

              {otherEvents.length > 0 && (
                <div className="pt-2 border-t border-slate-200 flex flex-wrap items-center gap-2">
                  <Copy className="w-3.5 h-3.5 text-slate-500" />
                  <span className="text-xs font-medium text-slate-700">Copy theme from another event:</span>
                  <select
                    value={copySourceId}
                    onChange={(e) => handleCopyFromEvent(e.target.value)}
                    className="flex-1 min-w-[180px] bg-white border border-slate-300 rounded-lg px-2.5 py-1.5 text-xs text-slate-900"
                  >
                    <option value="">Select an event...</option>
                    {otherEvents
                      .filter((ev) => ev.id !== eventId)
                      .map((ev) => (
                        <option key={ev.id} value={ev.id}>
                          {ev.name} {ev.date ? `(${ev.date})` : ''}
                        </option>
                      ))}
                  </select>
                  {copyStatus && <span className="text-xs text-green-700 font-medium">{copyStatus}</span>}
                </div>
              )}
            </div>

            {/* Identity & Logo */}
            <div className="rounded-xl border border-slate-200 bg-white p-4 space-y-3">
              <h5 className="text-xs font-bold uppercase tracking-wider text-slate-600">Identity &amp; Logo</h5>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Brand Name</label>
                  <input
                    type="text"
                    value={theme.brandName}
                    onChange={(e) => updateTheme({ brandName: e.target.value })}
                    placeholder={eventName || 'Event or brand name'}
                    className="w-full bg-slate-50 border border-slate-300 rounded-lg px-3 py-1.5 text-sm text-slate-900"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Logo URL or Upload</label>
                  <div className="flex gap-1.5">
                    <input
                      type="text"
                      value={theme.logoUrl.startsWith('data:') ? '' : theme.logoUrl}
                      onChange={(e) => updateTheme({ logoUrl: e.target.value })}
                      placeholder="https://..."
                      className="min-w-0 flex-1 bg-slate-50 border border-slate-300 rounded-lg px-2.5 py-1.5 text-xs text-slate-900"
                    />
                    <label className="shrink-0 whitespace-nowrap inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-slate-100 hover:bg-slate-200 border border-slate-300 text-xs font-medium text-slate-800 cursor-pointer">
                      <Upload className="w-3.5 h-3.5" />
                      {uploadingField === 'logoUrl' ? '...' : 'Upload'}
                      <input
                        type="file"
                        accept="image/*"
                        className="hidden"
                        onChange={(e) => handleUploadAsset(e.target.files?.[0], 'logoUrl')}
                      />
                    </label>
                  </div>
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Logo Size</label>
                  <select
                    value={theme.logoSize}
                    onChange={(e) => updateTheme({ logoSize: e.target.value as GuestLogoSize })}
                    className="w-full bg-slate-50 border border-slate-300 rounded-lg px-3 py-1.5 text-sm text-slate-900"
                  >
                    <option value="sm">Small</option>
                    <option value="md">Medium</option>
                    <option value="lg">Large</option>
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Logo Position</label>
                  <select
                    value={theme.logoPosition}
                    onChange={(e) => updateTheme({ logoPosition: e.target.value as GuestLogoPosition })}
                    className="w-full bg-slate-50 border border-slate-300 rounded-lg px-3 py-1.5 text-sm text-slate-900"
                  >
                    <option value="top-center">Top Center</option>
                    <option value="top-left">Top Left</option>
                    <option value="hidden">Hidden</option>
                  </select>
                </div>
              </div>
              {uploadError && <p className="text-xs text-red-600">{uploadError}</p>}
            </div>

            {/* Colors & Typography */}
            <div className="rounded-xl border border-slate-200 bg-white p-4 space-y-3">
              <h5 className="text-xs font-bold uppercase tracking-wider text-slate-600">Colors &amp; Typography</h5>
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                {([
                  ['primaryColor', 'Primary'],
                  ['secondaryColor', 'Secondary'],
                  ['accentColor', 'Accent'],
                  ['backgroundColor', 'Background'],
                  ['surfaceColor', 'Card Surface'],
                  ['textColor', 'Text'],
                  ['buttonTextColor', 'Button Text'],
                ] as const).map(([key, label]) => (
                  <div key={key}>
                    <label className="block text-xs font-medium text-slate-700 mb-1">{label}</label>
                    <div className="flex items-center gap-1.5">
                      <input
                        type="color"
                        value={theme[key]}
                        onChange={(e) => updateTheme({ [key]: e.target.value })}
                        className="w-8 h-8 rounded border border-slate-300 cursor-pointer bg-white"
                      />
                      <input
                        type="text"
                        value={theme[key]}
                        onChange={(e) => updateTheme({ [key]: e.target.value })}
                        className="w-full bg-slate-50 border border-slate-300 rounded px-2 py-1 text-xs font-mono text-slate-900"
                      />
                    </div>
                  </div>
                ))}
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-2 border-t border-slate-100">
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Heading Font</label>
                  <select
                    value={theme.headingFont}
                    onChange={(e) => updateTheme({ headingFont: e.target.value as GuestThemeFont })}
                    className="w-full bg-slate-50 border border-slate-300 rounded-lg px-3 py-1.5 text-sm text-slate-900"
                  >
                    {GUEST_THEME_FONTS.map((f) => (
                      <option key={f.name} value={f.name}>{f.name}</option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Body Font</label>
                  <select
                    value={theme.bodyFont}
                    onChange={(e) => updateTheme({ bodyFont: e.target.value as GuestThemeFont })}
                    className="w-full bg-slate-50 border border-slate-300 rounded-lg px-3 py-1.5 text-sm text-slate-900"
                  >
                    {GUEST_THEME_FONTS.map((f) => (
                      <option key={f.name} value={f.name}>{f.name}</option>
                    ))}
                  </select>
                </div>
              </div>
            </div>

            {/* Background & Start Screen */}
            <div className="rounded-xl border border-slate-200 bg-white p-4 space-y-3">
              <h5 className="text-xs font-bold uppercase tracking-wider text-slate-600">Background &amp; Start Screen</h5>
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                {([
                  ['solid', 'Solid'],
                  ['gradient', 'Gradient'],
                  ['image', 'Custom Image'],
                  ['video', 'Looping Video'],
                ] as const).map(([mode, label]) => (
                  <button
                    key={mode}
                    type="button"
                    onClick={() => updateTheme({ backgroundType: mode as GuestBackgroundType })}
                    className={`px-3 py-2 rounded-lg border text-xs font-semibold transition-all ${
                      theme.backgroundType === mode
                        ? 'border-green-600 bg-green-50 text-green-900'
                        : 'border-slate-200 bg-slate-50 text-slate-700 hover:border-slate-400'
                    }`}
                  >
                    {label}
                  </button>
                ))}
              </div>

              {theme.backgroundType === 'gradient' && (
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">CSS Gradient</label>
                  <input
                    type="text"
                    value={theme.backgroundGradient}
                    onChange={(e) => updateTheme({ backgroundGradient: e.target.value })}
                    className="w-full bg-slate-50 border border-slate-300 rounded-lg px-3 py-1.5 text-xs font-mono text-slate-900"
                  />
                </div>
              )}

              {theme.backgroundType === 'image' && (
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Background Image URL or Upload</label>
                  <div className="flex gap-1.5">
                    <input
                      type="text"
                      value={theme.backgroundImageUrl.startsWith('data:') ? '' : theme.backgroundImageUrl}
                      onChange={(e) => updateTheme({ backgroundImageUrl: e.target.value })}
                      placeholder="https://..."
                      className="min-w-0 flex-1 bg-slate-50 border border-slate-300 rounded-lg px-2.5 py-1.5 text-xs text-slate-900"
                    />
                    <label className="shrink-0 whitespace-nowrap inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-slate-100 hover:bg-slate-200 border border-slate-300 text-xs font-medium text-slate-800 cursor-pointer">
                      <Upload className="w-3.5 h-3.5" />
                      {uploadingField === 'backgroundImageUrl' ? '...' : 'Upload'}
                      <input
                        type="file"
                        accept="image/*"
                        className="hidden"
                        onChange={(e) => handleUploadAsset(e.target.files?.[0], 'backgroundImageUrl')}
                      />
                    </label>
                  </div>
                </div>
              )}

              {theme.backgroundType === 'video' && (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1">Start Video URL or Upload (MP4/WebM)</label>
                    <div className="flex gap-1.5">
                      <input
                        type="text"
                        value={theme.backgroundVideoUrl}
                        onChange={(e) => updateTheme({ backgroundVideoUrl: e.target.value })}
                        placeholder="https://.../loop.mp4"
                        className="min-w-0 flex-1 bg-slate-50 border border-slate-300 rounded-lg px-2.5 py-1.5 text-xs text-slate-900"
                      />
                      <label className="shrink-0 whitespace-nowrap inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-slate-100 hover:bg-slate-200 border border-slate-300 text-xs font-medium text-slate-800 cursor-pointer">
                        <Upload className="w-3.5 h-3.5" />
                        {uploadingField === 'backgroundVideoUrl' ? '...' : 'Upload'}
                        <input
                          type="file"
                          accept="video/mp4,video/webm,video/quicktime"
                          className="hidden"
                          onChange={(e) => handleUploadAsset(e.target.files?.[0], 'backgroundVideoUrl')}
                        />
                      </label>
                    </div>
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1">Video Poster Image (optional)</label>
                    <div className="flex gap-1.5">
                      <input
                        type="text"
                        value={theme.backgroundVideoPosterUrl.startsWith('data:') ? '' : theme.backgroundVideoPosterUrl}
                        onChange={(e) => updateTheme({ backgroundVideoPosterUrl: e.target.value })}
                        placeholder="https://..."
                        className="min-w-0 flex-1 bg-slate-50 border border-slate-300 rounded-lg px-2.5 py-1.5 text-xs text-slate-900"
                      />
                      <label className="shrink-0 whitespace-nowrap inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-slate-100 hover:bg-slate-200 border border-slate-300 text-xs font-medium text-slate-800 cursor-pointer">
                        <Upload className="w-3.5 h-3.5" />
                        {uploadingField === 'backgroundVideoPosterUrl' ? '...' : 'Upload'}
                        <input
                          type="file"
                          accept="image/*"
                          className="hidden"
                          onChange={(e) => handleUploadAsset(e.target.files?.[0], 'backgroundVideoPosterUrl')}
                        />
                      </label>
                    </div>
                  </div>
                </div>
              )}

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-1">
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Scrim / Darkening Overlay: {Math.round(theme.scrimOpacity * 100)}%
                  </label>
                  <input
                    type="range"
                    min={0}
                    max={0.85}
                    step={0.05}
                    value={theme.scrimOpacity}
                    onChange={(e) => updateTheme({ scrimOpacity: parseFloat(e.target.value) })}
                    className="w-full accent-green-700"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Inner Flow Screens Background</label>
                  <select
                    value={theme.flowBackgroundMode}
                    onChange={(e) => updateTheme({ flowBackgroundMode: e.target.value as GuestFlowBackgroundMode })}
                    className="w-full bg-slate-50 border border-slate-300 rounded-lg px-3 py-1.5 text-sm text-slate-900"
                  >
                    <option value="solid">Solid Color (cleanest for readability)</option>
                    <option value="gradient">Gradient</option>
                    <option value="match-start">Match Start Screen</option>
                  </select>
                </div>
              </div>
            </div>

            {/* Button Styling */}
            <div className="rounded-xl border border-slate-200 bg-white p-4 space-y-3">
              <h5 className="text-xs font-bold uppercase tracking-wider text-slate-600">Button Styling</h5>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 items-center">
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Corner Radius</label>
                  <select
                    value={theme.buttonRadius}
                    onChange={(e) => updateTheme({ buttonRadius: e.target.value as GuestButtonRadius })}
                    className="w-full bg-slate-50 border border-slate-300 rounded-lg px-3 py-1.5 text-sm text-slate-900"
                  >
                    <option value="pill">Pill</option>
                    <option value="rounded">Rounded</option>
                    <option value="sharp">Sharp</option>
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Fill Style</label>
                  <select
                    value={theme.buttonStyle}
                    onChange={(e) => updateTheme({ buttonStyle: e.target.value as GuestButtonStyle })}
                    className="w-full bg-slate-50 border border-slate-300 rounded-lg px-3 py-1.5 text-sm text-slate-900"
                  >
                    <option value="solid">Solid</option>
                    <option value="gradient">Gradient</option>
                    <option value="outline">Outline</option>
                  </select>
                </div>
                <label className="flex items-center gap-2 pt-4 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={theme.buttonShadow}
                    onChange={(e) => updateTheme({ buttonShadow: e.target.checked })}
                    className="w-4 h-4 rounded border-slate-300 text-green-700"
                  />
                  <span className="text-sm text-slate-800">Button shadow</span>
                </label>
              </div>
            </div>

            {/* Guest Copy Overrides */}
            <div className="rounded-xl border border-slate-200 bg-white p-4 space-y-3">
              <div>
                <h5 className="text-xs font-bold uppercase tracking-wider text-slate-600">Guest Copy Overrides</h5>
                <p className="text-[11px] text-slate-500">Leave blank to use the kiosk's localized default text.</p>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                {([
                  ['welcomeTitle', 'Welcome Title', 'Tap to Start'],
                  ['welcomeSubtitle', 'Welcome Subtitle', 'AI Photo Experience'],
                  ['startButtonLabel', 'Start Button Label', 'Start'],
                  ['modePickerTitle', 'Mode Picker Title', 'Choose Your Mode'],
                  ['sharingHeadline', 'Sharing Headline', 'Get Your Photo'],
                ] as const).map(([key, label, placeholder]) => (
                  <div key={key}>
                    <label className="block text-xs font-medium text-slate-700 mb-1">{label}</label>
                    <input
                      type="text"
                      value={theme[key]}
                      onChange={(e) => updateTheme({ [key]: e.target.value })}
                      placeholder={placeholder}
                      className="w-full bg-slate-50 border border-slate-300 rounded-lg px-3 py-1.5 text-sm text-slate-900"
                    />
                  </div>
                ))}
              </div>
            </div>

            {/* Per-Screen Visibility Toggles */}
            <div className="rounded-xl border border-slate-200 bg-white p-4 space-y-3">
              <h5 className="text-xs font-bold uppercase tracking-wider text-slate-600">Per-Screen Visibility</h5>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                {([
                  ['showLogoOnStart', 'Show logo on Start screen'],
                  ['showLogoOnFlow', 'Show logo on inner flow screens'],
                  ['showTitleOnStart', 'Show title on Start screen'],
                  ['showSubtitleOnStart', 'Show subtitle on Start screen'],
                  ['showLanguagePicker', 'Show language picker on Start'],
                  ['showLastPhotoButton', 'Show "Share Last Photo" button'],
                ] as const).map(([key, label]) => (
                  <label key={key} className="flex items-center gap-2.5 cursor-pointer text-sm text-slate-800">
                    <input
                      type="checkbox"
                      checked={theme[key]}
                      onChange={(e) => updateTheme({ [key]: e.target.checked })}
                      className="w-4 h-4 rounded border-slate-300 text-green-700"
                    />
                    <span>{label}</span>
                  </label>
                ))}
              </div>
            </div>
          </div>

          {/* Right: Live Interactive Preview + Contrast Checker */}
          <div className="xl:col-span-5 space-y-4 xl:sticky xl:top-4">
            <div className="rounded-xl border border-slate-200 bg-slate-50 p-4 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-xs font-bold uppercase tracking-wider text-slate-700">Live Kiosk Preview</span>
                <div className="flex items-center gap-1 bg-white border border-slate-200 rounded-lg p-0.5">
                  {([
                    ['desktop', 'Desktop', Monitor],
                    ['ipad', 'iPad', Tablet],
                    ['phone', 'Phone', Smartphone],
                  ] as const).map(([id, label, Icon]) => (
                    <button
                      key={id}
                      type="button"
                      onClick={() => setPreviewDevice(id)}
                      className={`inline-flex items-center gap-1 px-2 py-1 rounded-md text-xs font-medium transition-colors ${
                        previewDevice === id ? 'bg-slate-900 text-white' : 'text-slate-600 hover:text-slate-900'
                      }`}
                    >
                      <Icon className="w-3.5 h-3.5" />
                      {label}
                    </button>
                  ))}
                </div>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-1 bg-white border border-slate-200 rounded-lg p-0.5">
                  {([
                    ['start', 'Start'],
                    ['mode-picker', 'Mode Picker'],
                    ['sharing', 'Sharing'],
                  ] as const).map(([id, label]) => (
                    <button
                      key={id}
                      type="button"
                      onClick={() => setPreviewScreen(id)}
                      className={`px-2.5 py-1 rounded-md text-xs font-medium transition-colors ${
                        previewScreen === id ? 'bg-green-700 text-white' : 'text-slate-600 hover:text-slate-900'
                      }`}
                    >
                      {label}
                    </button>
                  ))}
                </div>

                <label className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-700 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={showSafeArea}
                    onChange={(e) => setShowSafeArea(e.target.checked)}
                    className="w-3.5 h-3.5 rounded border-slate-300 text-amber-600"
                  />
                  Safe area
                </label>
              </div>

              {renderPreview()}

              {/* Contrast Checker Banner */}
              {contrast.passes ? (
                <div className="rounded-lg border border-green-200 bg-green-50 px-3 py-2.5 flex items-center gap-2 text-xs text-green-900">
                  <CheckCircle2 className="w-4 h-4 text-green-700 flex-shrink-0" />
                  <div>
                    <span className="font-semibold">WCAG AA contrast passed</span> — Text/Bg{' '}
                    {contrast.ratios.textOnBackground}:1, Text/Surface {contrast.ratios.textOnSurface}:1,
                    Button {contrast.ratios.buttonTextOnPrimary}:1.
                  </div>
                </div>
              ) : (
                <div className="rounded-lg border border-amber-300 bg-amber-50 px-3 py-2.5 space-y-2 text-xs text-amber-950">
                  <div className="flex items-start justify-between gap-2">
                    <div className="flex items-start gap-2">
                      <AlertTriangle className="w-4 h-4 text-amber-600 flex-shrink-0 mt-0.5" />
                      <div>
                        <p className="font-semibold">Low contrast detected (needs &ge; 4.5:1)</p>
                        <ul className="list-disc pl-4 mt-1 space-y-0.5">
                          {contrast.issues.map((issue) => (
                            <li key={issue.key}>
                              {issue.label}: <strong>{issue.ratio}:1</strong>
                            </li>
                          ))}
                        </ul>
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => onChange(autoFixThemeContrast(theme))}
                      className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-amber-600 hover:bg-amber-700 text-white font-semibold text-xs flex-shrink-0"
                    >
                      <Wand2 className="w-3.5 h-3.5" />
                      Auto-fix
                    </button>
                  </div>
                </div>
              )}

              <div className="flex items-center gap-1.5 text-[11px] text-slate-500">
                <ShieldCheck className="w-3.5 h-3.5 text-slate-400" />
                Photo &amp; trading card overlays are untouched by kiosk branding.
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
