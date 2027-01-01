/**
 * Brandable Guest Experience — pure theme model, presets, WCAG contrast checking,
 * auto-fix, CSS variable mapping, and safe DB column helpers.
 *
 * Styles guest-facing kiosk screens only; never touches photo/card overlay compositing.
 * Zero visual regression: when an event has no custom guestTheme (null/undefined/disabled),
 * isCustomThemeActive() returns false and the kiosk renders its existing default UI.
 */

export type GuestLogoSize = 'sm' | 'md' | 'lg';
export type GuestLogoPosition = 'top-center' | 'top-left' | 'hidden';
export type GuestBackgroundType = 'solid' | 'gradient' | 'image' | 'video';
export type GuestFlowBackgroundMode = 'match-start' | 'solid' | 'gradient';
export type GuestButtonRadius = 'pill' | 'rounded' | 'sharp';
export type GuestButtonStyle = 'solid' | 'gradient' | 'outline';

export interface GuestFontOption {
  name: string;
  cssFamily: string;
  googleSpec?: string;
}

export const GUEST_THEME_FONTS: readonly GuestFontOption[] = [
  { name: 'Space Grotesk', cssFamily: "'Space Grotesk', sans-serif", googleSpec: 'Space+Grotesk:wght@500;700' },
  { name: 'Inter', cssFamily: "'Inter', sans-serif", googleSpec: 'Inter:wght@400;500;600;700' },
  { name: 'Poppins', cssFamily: "'Poppins', sans-serif", googleSpec: 'Poppins:wght@400;500;600;700' },
  { name: 'Montserrat', cssFamily: "'Montserrat', sans-serif", googleSpec: 'Montserrat:wght@400;600;700;800' },
  { name: 'DM Sans', cssFamily: "'DM Sans', sans-serif", googleSpec: 'DM+Sans:wght@400;500;700' },
  { name: 'Outfit', cssFamily: "'Outfit', sans-serif", googleSpec: 'Outfit:wght@400;600;700' },
  { name: 'Playfair Display', cssFamily: "'Playfair Display', serif", googleSpec: 'Playfair+Display:wght@600;700' },
  { name: 'Lora', cssFamily: "'Lora', serif", googleSpec: 'Lora:wght@400;600;700' },
  { name: 'Oswald', cssFamily: "'Oswald', sans-serif", googleSpec: 'Oswald:wght@500;700' },
  { name: 'Bebas Neue', cssFamily: "'Bebas Neue', sans-serif", googleSpec: 'Bebas+Neue' },
] as const;

export type GuestThemeFont = (typeof GUEST_THEME_FONTS)[number]['name'];

const VALID_FONT_NAMES = new Set<string>(GUEST_THEME_FONTS.map((f) => f.name));

export interface GuestTheme {
  enabled: boolean;
  presetId?: string;
  // Identity
  logoUrl: string;
  logoSize: GuestLogoSize;
  logoPosition: GuestLogoPosition;
  brandName: string;
  // Colors
  primaryColor: string;
  secondaryColor: string;
  accentColor: string;
  backgroundColor: string;
  backgroundGradient: string;
  surfaceColor: string;
  textColor: string;
  buttonTextColor: string;
  // Typography
  headingFont: GuestThemeFont;
  bodyFont: GuestThemeFont;
  // Backgrounds & Start Screen
  backgroundType: GuestBackgroundType;
  backgroundImageUrl: string;
  backgroundVideoUrl: string;
  backgroundVideoPosterUrl: string;
  scrimOpacity: number;
  flowBackgroundMode: GuestFlowBackgroundMode;
  // Button styling
  buttonRadius: GuestButtonRadius;
  buttonStyle: GuestButtonStyle;
  buttonShadow: boolean;
  // Guest-facing copy overrides (blank = localized default)
  welcomeTitle: string;
  welcomeSubtitle: string;
  startButtonLabel: string;
  modePickerTitle: string;
  sharingHeadline: string;
  // Per-screen visibility toggles
  showLogoOnStart: boolean;
  showLogoOnFlow: boolean;
  showTitleOnStart: boolean;
  showSubtitleOnStart: boolean;
  showLanguagePicker: boolean;
  showLastPhotoButton: boolean;
  /**
   * Kiosk control (not a visual style): when true, the Full Screen button is hidden on the kiosk.
   * Stored inside guest_theme so no new database column is needed. Kept even when the
   * custom theme itself is disabled (enabled: false).
   */
  hideFullscreenButton?: boolean;
  /**
   * Kiosk control (not a visual style): when true, the kiosk may show the Exit Full Screen
   * affordance (the toggle button while the kiosk is in fullscreen). Absent = hidden, which is
   * the checked-by-default admin option. Stored inside guest_theme like hideFullscreenButton.
   */
  showFullscreenExitButton?: boolean;
}

export interface GuestThemePreset {
  id: string;
  name: string;
  description: string;
  theme: GuestTheme;
}

export const DEFAULT_GUEST_THEME: GuestTheme = {
  enabled: true,
  presetId: 'classic-dark',
  logoUrl: '',
  logoSize: 'md',
  logoPosition: 'top-center',
  brandName: '',
  primaryColor: '#22c55e',
  secondaryColor: '#16a34a',
  accentColor: '#38bdf8',
  backgroundColor: '#09090b',
  backgroundGradient: 'linear-gradient(135deg, #09090b 0%, #18181b 55%, #0f172a 100%)',
  surfaceColor: '#18181b',
  textColor: '#f8fafc',
  buttonTextColor: '#052e16',
  headingFont: 'Space Grotesk',
  bodyFont: 'Inter',
  backgroundType: 'gradient',
  backgroundImageUrl: '',
  backgroundVideoUrl: '',
  backgroundVideoPosterUrl: '',
  scrimOpacity: 0.35,
  flowBackgroundMode: 'solid',
  buttonRadius: 'pill',
  buttonStyle: 'solid',
  buttonShadow: true,
  welcomeTitle: '',
  welcomeSubtitle: '',
  startButtonLabel: '',
  modePickerTitle: '',
  sharingHeadline: '',
  showLogoOnStart: true,
  showLogoOnFlow: true,
  showTitleOnStart: true,
  showSubtitleOnStart: true,
  showLanguagePicker: true,
  showLastPhotoButton: true,
};

export const GUEST_THEME_PRESETS: readonly GuestThemePreset[] = [
  {
    id: 'classic-dark',
    name: 'Classic Dark',
    description: 'High-contrast dark studio look with crisp green accents.',
    theme: { ...DEFAULT_GUEST_THEME },
  },
  {
    id: 'clean-light',
    name: 'Clean Light',
    description: 'Bright, airy gallery aesthetic with crisp dark typography.',
    theme: {
      ...DEFAULT_GUEST_THEME,
      presetId: 'clean-light',
      primaryColor: '#0f172a',
      secondaryColor: '#334155',
      accentColor: '#2563eb',
      backgroundColor: '#f8fafc',
      backgroundGradient: 'linear-gradient(135deg, #ffffff 0%, #f1f5f9 60%, #e2e8f0 100%)',
      surfaceColor: '#ffffff',
      textColor: '#0f172a',
      buttonTextColor: '#ffffff',
      headingFont: 'Outfit',
      bodyFont: 'Inter',
      backgroundType: 'gradient',
      flowBackgroundMode: 'solid',
      buttonRadius: 'rounded',
      buttonStyle: 'solid',
      buttonShadow: true,
    },
  },
  {
    id: 'corporate-slate',
    name: 'Corporate Slate',
    description: 'Polished conference and brand-activation slate palette.',
    theme: {
      ...DEFAULT_GUEST_THEME,
      presetId: 'corporate-slate',
      primaryColor: '#1d4ed8',
      secondaryColor: '#1e40af',
      accentColor: '#0284c7',
      backgroundColor: '#0f172a',
      backgroundGradient: 'linear-gradient(135deg, #0f172a 0%, #1e293b 60%, #0f172a 100%)',
      surfaceColor: '#1e293b',
      textColor: '#f8fafc',
      buttonTextColor: '#ffffff',
      headingFont: 'Montserrat',
      bodyFont: 'DM Sans',
      backgroundType: 'gradient',
      flowBackgroundMode: 'solid',
      buttonRadius: 'rounded',
      buttonStyle: 'solid',
      buttonShadow: true,
    },
  },
  {
    id: 'gold-gala',
    name: 'Gold Gala',
    description: 'Black-tie editorial serif paired with warm champagne gold.',
    theme: {
      ...DEFAULT_GUEST_THEME,
      presetId: 'gold-gala',
      primaryColor: '#d4af37',
      secondaryColor: '#b8860b',
      accentColor: '#f5d061',
      backgroundColor: '#0b0a09',
      backgroundGradient: 'linear-gradient(135deg, #0b0a09 0%, #1c1917 55%, #0b0a09 100%)',
      surfaceColor: '#1c1917',
      textColor: '#faf5eb',
      buttonTextColor: '#1c1917',
      headingFont: 'Playfair Display',
      bodyFont: 'Lora',
      backgroundType: 'gradient',
      flowBackgroundMode: 'solid',
      buttonRadius: 'sharp',
      buttonStyle: 'gradient',
      buttonShadow: true,
    },
  },
  {
    id: 'neon-party',
    name: 'Neon Party',
    description: 'Bold electric nightlife vibe with vibrant magenta and cyan.',
    theme: {
      ...DEFAULT_GUEST_THEME,
      presetId: 'neon-party',
      primaryColor: '#c026d3',
      secondaryColor: '#7c3aed',
      accentColor: '#22d3ee',
      backgroundColor: '#090418',
      backgroundGradient: 'linear-gradient(135deg, #090418 0%, #1e1038 50%, #0f172a 100%)',
      surfaceColor: '#1a1033',
      textColor: '#f5f3ff',
      buttonTextColor: '#ffffff',
      headingFont: 'Bebas Neue',
      bodyFont: 'Poppins',
      backgroundType: 'gradient',
      flowBackgroundMode: 'gradient',
      buttonRadius: 'pill',
      buttonStyle: 'gradient',
      buttonShadow: true,
    },
  },
];

export const GUEST_THEME_COLUMN = 'guest_theme';

const HEX_COLOR_RE = /^#([0-9a-fA-F]{3}|[0-9a-fA-F]{6})$/;

export const sanitizeHexColor = (value: unknown, fallback: string): string => {
  if (typeof value !== 'string') return fallback;
  const trimmed = value.trim();
  if (!HEX_COLOR_RE.test(trimmed)) return fallback;
  if (trimmed.length === 4) {
    const [, r, g, b] = trimmed;
    return `#${r}${r}${g}${g}${b}${b}`.toLowerCase();
  }
  return trimmed.toLowerCase();
};

const sanitizeUrl = (value: unknown): string => {
  if (typeof value !== 'string') return '';
  const trimmed = value.trim();
  if (!trimmed) return '';
  if (
    trimmed.startsWith('https://') ||
    trimmed.startsWith('http://') ||
    trimmed.startsWith('data:image/') ||
    trimmed.startsWith('/')
  ) {
    return trimmed;
  }
  return '';
};

/**
 * Guest copy text. Spaces are kept exactly as typed (internal and trailing) because the theme editor
 * normalizes on every keystroke; trimming here used to swallow the space right after a word, so
 * "Welcome to Dev Bundle Test" came out as "WelcometoDevBundleTest". Use trimGuestThemeCopy()
 * when the theme is saved.
 */
const sanitizeCopy = (value: unknown, maxLength = 140): string => {
  if (typeof value !== 'string') return '';
  return value.slice(0, maxLength);
};

export const GUEST_THEME_COPY_FIELDS = [
  'brandName',
  'welcomeTitle',
  'welcomeSubtitle',
  'startButtonLabel',
  'modePickerTitle',
  'sharingHeadline',
] as const;

/** Copy of the theme with leading/trailing spaces removed from the guest copy fields (for saving). */
export const trimGuestThemeCopy = (theme: GuestTheme): GuestTheme => {
  const out: Record<string, unknown> = { ...theme };
  for (const key of GUEST_THEME_COPY_FIELDS) {
    const v = out[key];
    if (typeof v === 'string') out[key] = v.trim();
  }
  return out as unknown as GuestTheme;
};

/**
 * Mode Picker tiles for the admin live preview, mirroring the kiosk Mode Select screen
 * (components/KioskMode.tsx): fixed order, only enabled tiles for Regular Photo / Trading Card,
 * and the "Video (coming soon)" tile unless Trading Card is on. Falls back to ['photo'] if empty.
 */
export const guestModePickerPreviewTiles = (
  enabledModes: readonly string[] | null | undefined
): { key: string; label: string; enabled: boolean }[] => {
  const enabled = enabledModes && enabledModes.length > 0 ? enabledModes : ['photo'];
  const hasCard = enabled.includes('card') || enabled.includes('trading_card');
  const cards = [
    { key: 'photo', label: 'AI Photo', enabled: enabled.includes('photo') },
    { key: 'regular_photo', label: 'Photo', enabled: enabled.includes('regular_photo') },
    { key: 'sticker', label: 'Sticker', enabled: enabled.includes('sticker') },
    { key: 'card', label: 'Trading Card', enabled: hasCard },
    { key: 'video', label: 'Video', enabled: false },
  ];
  return cards.filter((card) =>
    card.key === 'card' || card.key === 'regular_photo'
      ? card.enabled
      : !(card.key === 'video' && hasCard)
  );
};

const clamp = (value: number, min: number, max: number): number =>
  Math.min(max, Math.max(min, value));

export const normalizeGuestTheme = (raw: unknown): GuestTheme => {
  const input = (raw && typeof raw === 'object' ? raw : {}) as Partial<Record<keyof GuestTheme, unknown>>;

  const logoSize: GuestLogoSize =
    input.logoSize === 'sm' || input.logoSize === 'md' || input.logoSize === 'lg'
      ? input.logoSize
      : DEFAULT_GUEST_THEME.logoSize;

  const logoPosition: GuestLogoPosition =
    input.logoPosition === 'top-center' || input.logoPosition === 'top-left' || input.logoPosition === 'hidden'
      ? input.logoPosition
      : DEFAULT_GUEST_THEME.logoPosition;

  const backgroundType: GuestBackgroundType =
    input.backgroundType === 'solid' ||
    input.backgroundType === 'gradient' ||
    input.backgroundType === 'image' ||
    input.backgroundType === 'video'
      ? input.backgroundType
      : DEFAULT_GUEST_THEME.backgroundType;

  const flowBackgroundMode: GuestFlowBackgroundMode =
    input.flowBackgroundMode === 'match-start' ||
    input.flowBackgroundMode === 'solid' ||
    input.flowBackgroundMode === 'gradient'
      ? input.flowBackgroundMode
      : DEFAULT_GUEST_THEME.flowBackgroundMode;

  const buttonRadius: GuestButtonRadius =
    input.buttonRadius === 'pill' || input.buttonRadius === 'rounded' || input.buttonRadius === 'sharp'
      ? input.buttonRadius
      : DEFAULT_GUEST_THEME.buttonRadius;

  const buttonStyle: GuestButtonStyle =
    input.buttonStyle === 'solid' || input.buttonStyle === 'gradient' || input.buttonStyle === 'outline'
      ? input.buttonStyle
      : DEFAULT_GUEST_THEME.buttonStyle;

  const headingFont: GuestThemeFont =
    typeof input.headingFont === 'string' && VALID_FONT_NAMES.has(input.headingFont)
      ? (input.headingFont as GuestThemeFont)
      : DEFAULT_GUEST_THEME.headingFont;

  const bodyFont: GuestThemeFont =
    typeof input.bodyFont === 'string' && VALID_FONT_NAMES.has(input.bodyFont)
      ? (input.bodyFont as GuestThemeFont)
      : DEFAULT_GUEST_THEME.bodyFont;

  const rawScrim = typeof input.scrimOpacity === 'number' && Number.isFinite(input.scrimOpacity)
    ? input.scrimOpacity
    : DEFAULT_GUEST_THEME.scrimOpacity;

  const rawGradient = typeof input.backgroundGradient === 'string' ? input.backgroundGradient.trim() : '';
  const backgroundGradient =
    rawGradient && /^(linear-gradient|radial-gradient|conic-gradient)([^;{}]+)$/i.test(rawGradient)
      ? rawGradient
      : DEFAULT_GUEST_THEME.backgroundGradient;

  return {
    enabled: input.enabled === false ? false : true,
    presetId: typeof input.presetId === 'string' ? input.presetId.slice(0, 40) : undefined,
    logoUrl: sanitizeUrl(input.logoUrl),
    logoSize,
    logoPosition,
    brandName: sanitizeCopy(input.brandName, 80),
    primaryColor: sanitizeHexColor(input.primaryColor, DEFAULT_GUEST_THEME.primaryColor),
    secondaryColor: sanitizeHexColor(input.secondaryColor, DEFAULT_GUEST_THEME.secondaryColor),
    accentColor: sanitizeHexColor(input.accentColor, DEFAULT_GUEST_THEME.accentColor),
    backgroundColor: sanitizeHexColor(input.backgroundColor, DEFAULT_GUEST_THEME.backgroundColor),
    backgroundGradient,
    surfaceColor: sanitizeHexColor(input.surfaceColor, DEFAULT_GUEST_THEME.surfaceColor),
    textColor: sanitizeHexColor(input.textColor, DEFAULT_GUEST_THEME.textColor),
    buttonTextColor: sanitizeHexColor(input.buttonTextColor, DEFAULT_GUEST_THEME.buttonTextColor),
    headingFont,
    bodyFont,
    backgroundType,
    backgroundImageUrl: sanitizeUrl(input.backgroundImageUrl),
    backgroundVideoUrl: sanitizeUrl(input.backgroundVideoUrl),
    backgroundVideoPosterUrl: sanitizeUrl(input.backgroundVideoPosterUrl),
    scrimOpacity: Math.round(clamp(rawScrim, 0, 0.85) * 100) / 100,
    flowBackgroundMode,
    buttonRadius,
    buttonStyle,
    buttonShadow: typeof input.buttonShadow === 'boolean' ? input.buttonShadow : DEFAULT_GUEST_THEME.buttonShadow,
    welcomeTitle: sanitizeCopy(input.welcomeTitle, 100),
    welcomeSubtitle: sanitizeCopy(input.welcomeSubtitle, 160),
    startButtonLabel: sanitizeCopy(input.startButtonLabel, 60),
    modePickerTitle: sanitizeCopy(input.modePickerTitle, 100),
    sharingHeadline: sanitizeCopy(input.sharingHeadline, 100),
    showLogoOnStart: typeof input.showLogoOnStart === 'boolean' ? input.showLogoOnStart : DEFAULT_GUEST_THEME.showLogoOnStart,
    showLogoOnFlow: typeof input.showLogoOnFlow === 'boolean' ? input.showLogoOnFlow : DEFAULT_GUEST_THEME.showLogoOnFlow,
    showTitleOnStart: typeof input.showTitleOnStart === 'boolean' ? input.showTitleOnStart : DEFAULT_GUEST_THEME.showTitleOnStart,
    showSubtitleOnStart: typeof input.showSubtitleOnStart === 'boolean' ? input.showSubtitleOnStart : DEFAULT_GUEST_THEME.showSubtitleOnStart,
    showLanguagePicker: typeof input.showLanguagePicker === 'boolean' ? input.showLanguagePicker : DEFAULT_GUEST_THEME.showLanguagePicker,
    showLastPhotoButton: typeof input.showLastPhotoButton === 'boolean' ? input.showLastPhotoButton : DEFAULT_GUEST_THEME.showLastPhotoButton,
    // Only stored when turned on, so existing themes keep their exact saved shape.
    ...(input.hideFullscreenButton === true ? { hideFullscreenButton: true } : {}),
    ...(input.showFullscreenExitButton === true ? { showFullscreenExitButton: true } : {}),
  };
};

/** True when the event asks to hide the Full Screen button on the kiosk. */
export const readHideFullscreenButton = (theme: GuestTheme | null | undefined): boolean =>
  Boolean(theme && typeof theme === 'object' && theme.hideFullscreenButton === true);

/**
 * A disabled theme that was created only to hold kiosk-control flags (everything else default).
 * `removing` is the flag about to be cleared; the other flag, when set, keeps the carrier alive.
 */
const isFlagOnlyCarrier = (
  theme: GuestTheme,
  removing: 'hideFullscreenButton' | 'showFullscreenExitButton'
): boolean => {
  if (theme.enabled !== false) return false;
  const base = normalizeGuestTheme({ ...DEFAULT_GUEST_THEME, enabled: false }) as unknown as Record<string, unknown>;
  const other = removing === 'hideFullscreenButton' ? 'showFullscreenExitButton' : 'hideFullscreenButton';
  const current = normalizeGuestTheme({ ...theme, [removing]: false }) as unknown as Record<string, unknown>;
  return Object.keys(base).every((key) => base[key] === current[key]) && current[other] !== true;
};

/**
 * Set the hide-fullscreen-button flag without touching any other theme field.
 * When the event has no theme yet, stores a disabled theme (enabled: false) that only carries the flag,
 * so the kiosk keeps its default look. Turning the flag off on such a carrier clears it back to null.
 */
export const setHideFullscreenButton = (
  theme: GuestTheme | null | undefined,
  hide: boolean
): GuestTheme | null => {
  if (!theme || typeof theme !== 'object') {
    return hide ? { ...DEFAULT_GUEST_THEME, enabled: false, hideFullscreenButton: true } : null;
  }
  const next = normalizeGuestTheme({ ...theme, hideFullscreenButton: hide === true });
  if (!hide && isFlagOnlyCarrier(theme, 'hideFullscreenButton')) return null;
  return next;
};

/**
 * Keep the event's own hide-fullscreen flag when the guest theme editor replaces, presets,
 * copies, or clears (null) the theme.
 */
export const preserveHideFullscreenButton = (
  next: GuestTheme | null | undefined,
  previous: GuestTheme | null | undefined
): GuestTheme | null => setHideFullscreenButton(next ?? null, readHideFullscreenButton(previous));

/** True when the event asks to show the Exit Full Screen affordance while the kiosk is fullscreen. */
export const readShowFullscreenExitButton = (theme: GuestTheme | null | undefined): boolean =>
  Boolean(theme && typeof theme === 'object' && theme.showFullscreenExitButton === true);

/**
 * Set the show-exit-fullscreen flag without touching any other theme field.
 * Same disabled-carrier pattern as setHideFullscreenButton: with no theme yet, a true flag stores
 * a disabled carrier; clearing the flag on a flag-only carrier clears back to null.
 */
export const setShowFullscreenExitButton = (
  theme: GuestTheme | null | undefined,
  show: boolean
): GuestTheme | null => {
  if (!theme || typeof theme !== 'object') {
    return show ? { ...DEFAULT_GUEST_THEME, enabled: false, showFullscreenExitButton: true } : null;
  }
  const next = normalizeGuestTheme({ ...theme, showFullscreenExitButton: show === true });
  if (!show && isFlagOnlyCarrier(theme, 'showFullscreenExitButton')) return null;
  return next;
};

/**
 * Keep the event's own show-exit-fullscreen flag when the guest theme editor replaces, presets,
 * copies, or clears (null) the theme.
 */
export const preserveShowFullscreenExitButton = (
  next: GuestTheme | null | undefined,
  previous: GuestTheme | null | undefined
): GuestTheme | null => setShowFullscreenExitButton(next ?? null, readShowFullscreenExitButton(previous));

/**
 * Whether the kiosk shows the Full Screen button next to Exit Kiosk.
 * Windowed: hidden when automatic fullscreen is on or when the event hides the fullscreen button.
 * In fullscreen the same button is the Exit Full Screen affordance, so it is hidden by default
 * unless the event opts in with showFullscreenExitButton (and nothing else hides it).
 */
export const shouldShowKioskFullscreenButton = (opts: {
  isFullscreen: boolean;
  fullscreenEnabled?: boolean | null;
  guestTheme?: GuestTheme | null;
  alreadyImmersiveDisplay?: boolean | null;
}): boolean => {
  // Home Screen / installed fullscreen already fills the display. Don't offer a
  // Full Screen or Exit Full Screen toggle there — iPadOS would show its own X.
  if (opts.alreadyImmersiveDisplay === true) return false;
  if (opts.isFullscreen) {
    if (!readShowFullscreenExitButton(opts.guestTheme)) return false;
    return !(opts.fullscreenEnabled === true || readHideFullscreenButton(opts.guestTheme));
  }
  return !(opts.fullscreenEnabled === true || readHideFullscreenButton(opts.guestTheme));
};

/** Returns true only when an event has an active custom guestTheme configured. */
export const isCustomThemeActive = (theme: GuestTheme | null | undefined): theme is GuestTheme =>
  Boolean(theme && typeof theme === 'object' && theme.enabled !== false);

// ---- WCAG 2.1 Contrast Checker & Auto-Fix ----

export const WCAG_AA_THRESHOLD = 4.5;

export interface RgbColor {
  r: number;
  g: number;
  b: number;
}

export const parseHexColor = (hex: string): RgbColor | null => {
  const normalized = sanitizeHexColor(hex, '');
  if (!normalized || normalized.length !== 7) return null;
  const r = parseInt(normalized.slice(1, 3), 16);
  const g = parseInt(normalized.slice(3, 5), 16);
  const b = parseInt(normalized.slice(5, 7), 16);
  if ([r, g, b].some((v) => Number.isNaN(v))) return null;
  return { r, g, b };
};

const linearizeChannel = (channel: number): number => {
  const s = channel / 255;
  return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
};

export const getRelativeLuminance = (hex: string): number => {
  const rgb = parseHexColor(hex);
  if (!rgb) return 0;
  return (
    0.2126 * linearizeChannel(rgb.r) +
    0.7152 * linearizeChannel(rgb.g) +
    0.0722 * linearizeChannel(rgb.b)
  );
};

export const getContrastRatio = (fgHex: string, bgHex: string): number => {
  const l1 = getRelativeLuminance(fgHex);
  const l2 = getRelativeLuminance(bgHex);
  const lighter = Math.max(l1, l2);
  const darker = Math.min(l1, l2);
  const ratio = (lighter + 0.05) / (darker + 0.05);
  return Math.round(ratio * 100) / 100;
};

export type ContrastCheckKey = 'textOnBackground' | 'textOnSurface' | 'buttonTextOnPrimary';

export interface ContrastIssue {
  key: ContrastCheckKey;
  label: string;
  foreground: string;
  background: string;
  ratio: number;
  required: number;
}

export interface ContrastCheckResult {
  passes: boolean;
  issues: ContrastIssue[];
  ratios: Record<ContrastCheckKey, number>;
}

export const checkThemeContrast = (theme: GuestTheme): ContrastCheckResult => {
  const textOnBackground = getContrastRatio(theme.textColor, theme.backgroundColor);
  const textOnSurface = getContrastRatio(theme.textColor, theme.surfaceColor);
  const buttonTextOnPrimary = getContrastRatio(theme.buttonTextColor, theme.primaryColor);

  const issues: ContrastIssue[] = [];
  if (textOnBackground < WCAG_AA_THRESHOLD) {
    issues.push({
      key: 'textOnBackground',
      label: 'Text on background',
      foreground: theme.textColor,
      background: theme.backgroundColor,
      ratio: textOnBackground,
      required: WCAG_AA_THRESHOLD,
    });
  }
  if (textOnSurface < WCAG_AA_THRESHOLD) {
    issues.push({
      key: 'textOnSurface',
      label: 'Text on card surface',
      foreground: theme.textColor,
      background: theme.surfaceColor,
      ratio: textOnSurface,
      required: WCAG_AA_THRESHOLD,
    });
  }
  if (buttonTextOnPrimary < WCAG_AA_THRESHOLD) {
    issues.push({
      key: 'buttonTextOnPrimary',
      label: 'Button text on primary button',
      foreground: theme.buttonTextColor,
      background: theme.primaryColor,
      ratio: buttonTextOnPrimary,
      required: WCAG_AA_THRESHOLD,
    });
  }

  return {
    passes: issues.length === 0,
    issues,
    ratios: { textOnBackground, textOnSurface, buttonTextOnPrimary },
  };
};

const pickBestTextForBackground = (bgHex: string): string => {
  const darkCandidate = '#0f172a';
  const lightCandidate = '#f8fafc';
  const darkRatio = getContrastRatio(darkCandidate, bgHex);
  const lightRatio = getContrastRatio(lightCandidate, bgHex);
  if (Math.max(darkRatio, lightRatio) >= WCAG_AA_THRESHOLD) {
    return darkRatio >= lightRatio ? darkCandidate : lightCandidate;
  }
  const blackRatio = getContrastRatio('#000000', bgHex);
  const whiteRatio = getContrastRatio('#ffffff', bgHex);
  return blackRatio >= whiteRatio ? '#000000' : '#ffffff';
};

/**
 * 1-click auto-fix for WCAG AA (4.5:1) contrast:
 * - Picks high-contrast buttonTextColor for primaryColor
 * - Picks high-contrast textColor for backgroundColor
 * - If surfaceColor still conflicts with textColor, aligns surfaceColor to a clean
 *   dark or light surface that matches the background polarity and passes >= 4.5:1.
 */
export const autoFixThemeContrast = (theme: GuestTheme): GuestTheme => {
  const fixed: GuestTheme = { ...theme };

  if (getContrastRatio(fixed.buttonTextColor, fixed.primaryColor) < WCAG_AA_THRESHOLD) {
    fixed.buttonTextColor = pickBestTextForBackground(fixed.primaryColor);
  }

  if (getContrastRatio(fixed.textColor, fixed.backgroundColor) < WCAG_AA_THRESHOLD) {
    fixed.textColor = pickBestTextForBackground(fixed.backgroundColor);
  }

  if (getContrastRatio(fixed.textColor, fixed.surfaceColor) < WCAG_AA_THRESHOLD) {
    const textLum = getRelativeLuminance(fixed.textColor);
    // Light text needs a dark surface; dark text needs a light surface.
    fixed.surfaceColor = textLum > 0.5 ? '#18181b' : '#ffffff';
  }

  return fixed;
};

// ---- CSS Variables & Style Helpers ----

export const getFontCssFamily = (fontName: GuestThemeFont): string => {
  const match = GUEST_THEME_FONTS.find((f) => f.name === fontName);
  return match ? match.cssFamily : "'Inter', sans-serif";
};

export const getGuestThemeGoogleFontsUrl = (theme: GuestTheme): string | null => {
  const specs = new Set<string>();
  for (const name of [theme.headingFont, theme.bodyFont]) {
    const match = GUEST_THEME_FONTS.find((f) => f.name === name);
    if (match?.googleSpec) specs.add(match.googleSpec);
  }
  if (specs.size === 0) return null;
  const query = Array.from(specs).map((s) => `family=${s}`).join('&');
  return `https://fonts.googleapis.com/css2?${query}&display=swap`;
};

export const getButtonRadiusPx = (radius: GuestButtonRadius): string => {
  switch (radius) {
    case 'pill': return '9999px';
    case 'sharp': return '6px';
    case 'rounded':
    default: return '14px';
  }
};

export const getGuestLogoHeightClass = (size: GuestLogoSize): string => {
  switch (size) {
    case 'sm': return 'h-12 md:h-16';
    case 'lg': return 'h-28 md:h-40';
    case 'md':
    default: return 'h-20 md:h-28';
  }
};

export const guestThemeToCssVars = (theme: GuestTheme): Record<string, string> => ({
  '--gt-primary': theme.primaryColor,
  '--gt-secondary': theme.secondaryColor,
  '--gt-accent': theme.accentColor,
  '--gt-bg': theme.backgroundColor,
  '--gt-bg-gradient': theme.backgroundGradient,
  '--gt-surface': theme.surfaceColor,
  '--gt-text': theme.textColor,
  '--gt-btn-text': theme.buttonTextColor,
  '--gt-font-heading': getFontCssFamily(theme.headingFont),
  '--gt-font-body': getFontCssFamily(theme.bodyFont),
  '--gt-btn-radius': getButtonRadiusPx(theme.buttonRadius),
  '--gt-scrim-opacity': String(theme.scrimOpacity),
});

export const getGuestButtonStyle = (theme: GuestTheme): Record<string, string> => {
  const borderRadius = getButtonRadiusPx(theme.buttonRadius);
  const boxShadow = theme.buttonShadow ? '0 10px 25px -5px rgba(0, 0, 0, 0.35)' : 'none';

  if (theme.buttonStyle === 'outline') {
    return {
      background: 'transparent',
      color: theme.textColor,
      border: `2px solid ${theme.primaryColor}`,
      borderRadius,
      boxShadow,
      fontFamily: getFontCssFamily(theme.headingFont),
    };
  }

  if (theme.buttonStyle === 'gradient') {
    return {
      background: `linear-gradient(135deg, ${theme.primaryColor} 0%, ${theme.secondaryColor} 100%)`,
      color: theme.buttonTextColor,
      border: '2px solid transparent',
      borderRadius,
      boxShadow,
      fontFamily: getFontCssFamily(theme.headingFont),
    };
  }

  return {
    background: theme.primaryColor,
    color: theme.buttonTextColor,
    border: '2px solid transparent',
    borderRadius,
    boxShadow,
    fontFamily: getFontCssFamily(theme.headingFont),
  };
};

export const getGuestScreenBackgroundStyle = (
  theme: GuestTheme,
  isStartScreen: boolean
): Record<string, string> => {
  const base: Record<string, string> = {
    backgroundColor: theme.backgroundColor,
    color: theme.textColor,
    fontFamily: getFontCssFamily(theme.bodyFont),
  };

  if (isStartScreen) {
    if (theme.backgroundType === 'gradient') {
      base.backgroundImage = theme.backgroundGradient;
    }
    return base;
  }

  // Flow screens (mode picker, prompts, sharing, etc.)
  if (theme.flowBackgroundMode === 'gradient') {
    base.backgroundImage = theme.backgroundGradient;
  } else if (theme.flowBackgroundMode === 'match-start' && theme.backgroundType === 'gradient') {
    base.backgroundImage = theme.backgroundGradient;
  }
  return base;
};

// ---- DB Read/Write Helpers (safe before guest_theme column exists) ----

export const readGuestThemeFromRow = (row: Record<string, any> | null | undefined): GuestTheme | null => {
  if (!row || !row[GUEST_THEME_COLUMN] || typeof row[GUEST_THEME_COLUMN] !== 'object') {
    return null;
  }
  return normalizeGuestTheme(row[GUEST_THEME_COLUMN]);
};

export const guestThemeColumnPayload = (
  event: { guestTheme?: GuestTheme | null }
): Record<string, GuestTheme | null> => ({
  [GUEST_THEME_COLUMN]: event.guestTheme ? trimGuestThemeCopy(normalizeGuestTheme(event.guestTheme)) : null,
});
