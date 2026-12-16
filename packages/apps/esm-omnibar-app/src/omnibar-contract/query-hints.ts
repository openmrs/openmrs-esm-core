const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const identifierCharacters = /^[\p{L}\p{N}._/-]+$/u;
const prefixedIdentifier = /^(?:mrn|patient|id)[._:/-]?\d/i;
const codedIdentifier = /^(?:[\p{L}]{1,3}\d{3,}|[\p{L}]{1,5}[._:/-]\d{3,})$/iu;
// Digits in hyphen-joined groups, such as 12345-6 from OpenMRS's Luhn check-digit validator. Dates
// and year-months (2024-05, 05-2024) written the same way are left out. A year-month needs a
// two-digit month, so a Luhn ID's single check digit never reads as one.
const hyphenatedDigits = /^\p{N}+(?:-\p{N}+)+$/u;
const hyphenatedDate =
  /^(?:\p{N}{4}-\p{N}{1,2}-\p{N}{1,2}|\p{N}{1,2}-\p{N}{1,2}-\p{N}{2,4}|\p{N}{4}-\p{N}{2}|\p{N}{2}-\p{N}{4})$/u;
const isHyphenatedNumber = (text: string) => hyphenatedDigits.test(text) && !hyphenatedDate.test(text);
const digitCount = (text: string) => text.match(/\p{N}/gu)?.length ?? 0;

/**
 * Cuts characters that match `trimmed` off the end of `text`, one code point at a time. A `[...]+$`
 * regex does the same, but backtracks quadratically on a long run of them that isn't at the end.
 */
function trimEnd(text: string, trimmed: RegExp): string {
  const characters = Array.from(text);
  while (characters.length && trimmed.test(characters[characters.length - 1])) {
    characters.pop();
  }
  return characters.join('');
}

function normalizeIdentifierToken(token: string): string {
  return trimEnd(token.replace(/^[^\p{L}\p{N}]+/u, ''), /[^\p{L}\p{N}._/-]/u);
}

/**
 * True when the query is, or contains, something shaped like a patient identifier: a UUID, an
 * all-digit query, six or more digits anywhere, with or without hyphens (12345-6), or a compact code
 * such as 100GEJ or MRN-1234. A concept code such as cd4 or hba1c, a year, a date or a short number
 * in a sentence doesn't count.
 *
 * The host computes this once per query and passes it to every provider as `hints`, so "ID-shaped
 * text gets only the patient" holds across apps. A provider whose meta sets `skipIdentifierQueries`
 * isn't mounted for such a query at all.
 */
export function looksLikeIdentifier(query: string): boolean {
  const withoutQuestionMark = trimEnd(query, /\?/).trim();
  if (
    uuidPattern.test(withoutQuestionMark) ||
    /^\p{N}+$/u.test(withoutQuestionMark) ||
    isHyphenatedNumber(withoutQuestionMark)
  ) {
    return true;
  }

  const tokens = withoutQuestionMark.split(/\s+/).map(normalizeIdentifierToken).filter(Boolean);
  return tokens.some(
    (token) =>
      /\p{N}/u.test(token) &&
      identifierCharacters.test(token) &&
      (/^\p{N}{6,}$/u.test(token) ||
        (isHyphenatedNumber(token) && digitCount(token) >= 6) ||
        (/^\p{N}/u.test(token) && /\p{L}/u.test(token)) ||
        prefixedIdentifier.test(token) ||
        codedIdentifier.test(token)),
  );
}

const QUESTION_WORDS = new Set([
  'what',
  'when',
  'which',
  'who',
  'how',
  'why',
  'is',
  'are',
  'does',
  'did',
  'has',
  'was',
  'were',
  'any',
  'list',
  'show',
  'latest',
  'last',
]);

/**
 * True when the query reads like a question for a model rather than a lookup: four characters or
 * more, not ID-shaped, and ending in a question mark, using a question word such as "what" or
 * "latest", or `minWords` words long (at least 2, 3 by default).
 *
 * The host computes this once per query, with its own `minWords`, and passes it to views as
 * `hints.looksLikeQuestion`. A view on a host that doesn't pass it calls this with the default.
 */
export function looksLikeQuestion(query: string, minWords = 3): boolean {
  const trimmed = query.trim();
  if (trimmed.length < 4 || looksLikeIdentifier(trimmed)) {
    return false;
  }

  if (trimmed.endsWith('?')) {
    return true;
  }

  const words = trimmed.split(/\s+/);
  const lexicalWords = trimmed.toLocaleLowerCase().match(/\p{L}+/gu) ?? [];
  return lexicalWords.some((word) => QUESTION_WORDS.has(word)) || words.length >= Math.max(2, minWords);
}
