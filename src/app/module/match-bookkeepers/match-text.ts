/**
 * Text comparison for the rule-based matching pre-filter (ADR-0003).
 *
 * Owner and bookkeeper answers come from different option lists
 * ("Restaurant / Hospitality" vs "Restaurant & food service", "Onsite preferred"
 * vs "On-site"), so values are compared as sets of meaningful tokens rather than
 * raw substrings. Substring matching made "Full-time" match "Part-time" through
 * the shared word "time".
 */

/** Words that carry no matching signal on their own. */
const STOPWORDS = new Set([
  'a',
  'an',
  'and',
  'or',
  'the',
  'of',
  'for',
  'with',
  'to',
  'in',
  'time',
  'based',
  'preferred',
  'preference',
  'support',
  'service',
  'services',
  'work',
  'management',
  'mgmt',
  'bookkeeping',
  'bookkeeper',
  'general',
  'other',
  'type',
  'need',
  'guidance',
  'not',
  'sure',
  'no',
  'track',
]);

/** Phrases folded to one token before splitting, so both spellings meet. */
const PHRASES: Array<[RegExp, string]> = [
  [/\baccounts? payable\b/g, ' ap '],
  [/\baccounts? receivable\b/g, ' ar '],
  [/\ba\s*\/\s*p\b/g, ' ap '],
  [/\ba\s*\/\s*r\b/g, ' ar '],
  [/\bremote\b/g, ' virtual '],
  [/\bnon profit\b/g, ' nonprofit '],
  [/\bon site\b/g, ' onsite '],
  [/\b(full|part) time\b/g, ' $1time '],
  [/\bproject based\b/g, ' projectbased '],
];

/** Lower-case, join hyphenated words ("on-site" → "onsite"), fold phrases. */
export function normalizeText(value: unknown): string {
  if (typeof value !== 'string') return '';
  let text = value.toLowerCase().replace(/(\w)-(\w)/g, '$1$2');
  for (const [pattern, replacement] of PHRASES) {
    text = text.replace(pattern, replacement);
  }
  return text
    .replace(/[^a-z0-9]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/** Meaningful tokens of a value, singularised ("organizations" → "organization"). */
export function meaningfulTokens(value: unknown): Set<string> {
  const tokens = new Set<string>();
  for (const word of normalizeText(value).split(' ')) {
    if (word.length < 2 || STOPWORDS.has(word)) continue;
    tokens.add(
      word.length > 4 && word.endsWith('s') ? word.slice(0, -1) : word,
    );
  }
  return tokens;
}

/** Flattens arrays and splits list strings stored as "a, b" or "a; b". */
export function listValues(values: unknown[]): string[] {
  return values
    .flatMap((value) => (Array.isArray(value) ? value : [value]))
    .flatMap((value) => (typeof value === 'string' ? value.split(/[;,]/) : []))
    .map((value) => value.trim())
    .filter(Boolean);
}

/** True when two answers share at least one meaningful token. */
export function valuesMatch(a: unknown, b: unknown): boolean {
  const left = meaningfulTokens(a);
  if (!left.size) return false;
  for (const token of meaningfulTokens(b)) {
    if (left.has(token)) return true;
  }
  return false;
}

/** True when any value on the left matches any value on the right. */
export function listsOverlap(left: unknown[], right: unknown[]): boolean {
  const rightValues = listValues(right);
  return listValues(left).some((a) =>
    rightValues.some((b) => valuesMatch(a, b)),
  );
}

/**
 * Owner preference ("Virtual preferred", "Onsite preferred", "No preference",
 * "Hybrid") against the bookkeeper's arrangement ("Remote", "Hybrid", "On-site").
 */
export function workArrangementMatches(
  wanted: unknown,
  offered: unknown,
): boolean {
  const requested = normalizeText(wanted);
  const available = normalizeText(offered);
  if (!requested || !available) return false;
  if (/\bno preference\b|\beither\b|\bany\b/.test(requested)) return true;
  if (requested.includes('hybrid')) return available.includes('hybrid');
  if (requested.includes('virtual')) return available.includes('virtual');
  if (requested.includes('onsite') || requested.includes('in person')) {
    return available.includes('onsite') || available.includes('hybrid');
  }
  return valuesMatch(requested, available);
}

/** Proficiency answers that mean the bookkeeper does not use the tool. */
const NOT_USED = new Set([
  '',
  'none',
  'no',
  'n a',
  'na',
  'not used',
  'never',
  'never used',
]);

export function usesSoftware(level: unknown): boolean {
  return !NOT_USED.has(normalizeText(level));
}

/** Owner's current system → bookkeeper proficiency fields that cover it. */
const SOFTWARE_FIELDS: Array<{ test: RegExp; fields: string[] }> = [
  { test: /\bquickbooks online\b|\bqbo\b/, fields: ['quiceBooksOnline'] },
  { test: /\bquickbooks desktop\b/, fields: ['quickBooksDesktop'] },
  { test: /\bquickbooks\b/, fields: ['quiceBooksOnline', 'quickBooksDesktop'] },
  { test: /\bxero\b/, fields: ['xero'] },
  { test: /\bfreshbooks\b/, fields: ['freshBooks'] },
  { test: /\bwave\b/, fields: ['waveAccounting'] },
  {
    test: /\bexcel\b|\bspreadsheets?\b|\bgoogle sheets\b/,
    fields: ['excelSheets'],
  },
  { test: /\bbill com\b|\bbill\b|\bmelio\b/, fields: ['billMemo'] },
  { test: /\bgusto\b|\badp\b/, fields: ['gusto'] },
];

export function softwareMatches(
  system: unknown,
  bookkeeper: Record<string, unknown>,
): boolean {
  const requested = normalizeText(system);
  if (!requested) return false;
  const rule = SOFTWARE_FIELDS.find(({ test }) => test.test(requested));
  return Boolean(rule?.fields.some((field) => usesSoftware(bookkeeper[field])));
}
