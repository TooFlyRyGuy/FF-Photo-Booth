// Pure helpers for prompt variables ({name}-style placeholders) and Random Selection fields.
// Kept free of app imports so they can run under `node --test`.

export interface PromptVariableField {
  type?: string | null;
  placeholder: string;
  options?: string[] | null;
  aiGenerated?: boolean | null;
}

export interface RandomPick {
  placeholder: string;
  value: string;
  optionCount: number;
}

export const isRandomField = (field: { type?: string | null } | null | undefined): boolean =>
  field?.type === 'random';

/**
 * Fields the guest fills in on the kiosk. AI-generated fields are visible too — the guest
 * types (or taps "Expand with AI") and their answer is used as written. Random Selection
 * fields are resolved behind the scenes, so guests never see those.
 */
export const isGuestVisibleField = (
  field: { type?: string | null; aiGenerated?: boolean | null } | null | undefined
): boolean => !!field && !isRandomField(field) && field.type !== 'card_layout';

/** Trimmed, non-blank options (the author types one per line, so blank lines are ignored). */
export const cleanOptions = (options: readonly string[] | null | undefined): string[] =>
  (options || []).map(option => String(option ?? '').trim()).filter(option => option.length > 0);

/** Uniform pick. `rng` must return a number in [0, 1); defaults to Math.random. */
export const pickRandomOption = (
  options: readonly string[],
  rng: () => number = Math.random
): string | undefined => {
  if (options.length === 0) return undefined;
  const index = Math.min(options.length - 1, Math.max(0, Math.floor(rng() * options.length)));
  return options[index];
};

/**
 * Picks one option for every Random Selection field. Guest answers always win: a random
 * field is skipped when a guest-entered field shares its variable name, or an answer with
 * that name already exists. Random fields with no usable options are skipped so the
 * `{placeholder}` is left in the prompt as written. Repeated names: the first one wins.
 */
export const resolveRandomFields = (
  fields: readonly PromptVariableField[] | null | undefined,
  existing: Record<string, string> = {},
  rng: () => number = Math.random
): { values: Record<string, string>; picks: RandomPick[] } => {
  const values: Record<string, string> = {};
  const picks: RandomPick[] = [];
  const list = fields || [];

  const guestNames = new Set(
    list.filter(field => !isRandomField(field) && field.placeholder).map(field => field.placeholder)
  );

  for (const field of list) {
    if (!isRandomField(field)) continue;
    const name = field.placeholder;
    if (!name) continue;
    if (guestNames.has(name)) continue;
    if (Object.prototype.hasOwnProperty.call(values, name)) continue;
    const answer = existing[name];
    if (typeof answer === 'string' && answer.trim() !== '') continue;

    const options = cleanOptions(field.options);
    const value = pickRandomOption(options, rng);
    if (value === undefined) continue;

    values[name] = value;
    picks.push({ placeholder: name, value, optionCount: options.length });
  }

  return { values, picks };
};

const escapeRegExp = (text: string): string => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/**
 * Replaces `{name}` placeholders in one pass. Names are regex-escaped, values are inserted
 * literally (so `$5,000` or `$&` are safe), inserted text is never re-scanned, and
 * placeholders without a value are left as written.
 */
export const substitutePromptVariables = (
  promptText: string,
  values: Record<string, string>
): string => {
  const keys = Object.keys(values)
    .filter(key => key.length > 0)
    .sort((a, b) => b.length - a.length);
  if (keys.length === 0) return promptText;
  const pattern = new RegExp(`\\{(${keys.map(escapeRegExp).join('|')})\\}`, 'g');
  return promptText.replace(pattern, (_match, key: string) => String(values[key] ?? ''));
};

/** Variable names used by more than one field (case-sensitive, ignores blanks). */
export const duplicatePlaceholders = (
  fields: readonly { placeholder: string }[]
): Set<string> => {
  const seen = new Set<string>();
  const dupes = new Set<string>();
  for (const field of fields) {
    const name = field.placeholder;
    if (!name) continue;
    if (seen.has(name)) dupes.add(name);
    seen.add(name);
  }
  return dupes;
};
