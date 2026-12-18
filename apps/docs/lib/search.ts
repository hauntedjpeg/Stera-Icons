// Ranked icon search for the docs site.
//
// Icon names, old names, tags and the category are split into words the same
// way the query is, so "arrow right", "arrowright", "Arrow-Right" and
// "ArrowRight" all mean the same thing. Each icon gets the score of its best
// match (see the tiers below), and the grid orders results by it.
//
// The icon set is small (under a thousand icons, a few thousand distinct
// words), so a search is a linear pass over a prebuilt index: every query word
// is first matched against the vocabulary once, then each icon only does map
// lookups. Pure TypeScript with no React, so it can be tested on its own.

export interface SearchDocument {
  // Kebab-case icon name
  name: string;
  // Old names that still resolve to this icon (from icon-aliases.json)
  aliases?: readonly string[];
  tags: readonly string[];
  // Primary category id
  category?: string;
}

// How a query word matched a vocabulary word, best first
const EXACT = 0;
const PREFIX = 1;
const INFIX = 2;
const TYPO = 3;
type MatchKind = typeof EXACT | typeof PREFIX | typeof INFIX | typeof TYPO;

// Score tiers. Gaps between them are wider than the bonuses and penalties
// applied inside a tier, so a better tier always wins
const SCORE = {
  nameExact: 1000, // "arrow right" -> arrow-right
  namePrefix: 800, // "arrow right" -> arrow-right-circle
  nameWordsInOrder: 600, // "arrow right" -> flow-split-arrow-right
  nameWords: 500, // "right arrow" -> arrow-right
  tagExact: 400, // "login" -> sign-in
  tagPrefix: 360,
  tagWords: 330,
  anyWords: 300, // words spread across the name and tags
  withCategory: 250, // a word only matched the category
  infix: 150, // a word matched inside a longer word
  typo: 50,
} as const;
const EXACT_WORDS_BONUS = 10;
// Below the name tiers, up to this much for query words that are whole words of the
// name, so "log in" ranks sign-in above other icons tagged "login"
const NAME_WORDS_BONUS = 9;
// A name word that only matched as a prefix is weaker evidence than a whole
// tag: "close" should rank x (tagged "close") above eye-closed
const NAME_PREFIX_PENALTY = 110;
const ALIAS_PENALTY = 20;

interface Phrase {
  // Stemmed words
  words: string[];
  // The phrase with separators removed, raw and stemmed ("arrowsright", "arrowright")
  compacts: string[];
  // Offsets in the compacts where a word ends, so a query that stops at one
  // ("book" in "bookopen") outranks one that stops mid-word ("bookmark")
  boundaries: Set<number>;
}

interface IndexedDocument {
  name: Phrase;
  aliases: Phrase[];
  tags: Phrase[];
  // Every word of the name, aliases and tags
  words: string[];
  category: string[];
}

export interface SearchIndex {
  documents: IndexedDocument[];
  // Every stemmed word in the index
  vocabulary: string[];
  vocabularySet: Set<string>;
  // Unstemmed word -> stemmed word, so a half-typed plural still prefix-matches
  rawVocabulary: Map<string, string>;
}

interface QueryWord {
  // Vocabulary word -> how this query word matched it
  matches: Map<string, MatchKind>;
}

interface ParsedQuery {
  words: QueryWord[];
  compacts: string[];
}

const COMBINING_MARKS = /[\u0300-\u036f]/g;

// Splits text into lowercase words: camelCase, PascalCase, accents,
// punctuation and whitespace all normalize away
export function splitWords(text: string): string[] {
  return text
    .normalize("NFKD")
    .replace(COMBINING_MARKS, "")
    .replace(/([a-z])([A-Z])/g, "$1 $2")
    .replace(/([A-Z]+)([A-Z][a-z])/g, "$1 $2")
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter(Boolean);
}

// A light plural fold so "arrows" finds arrow and "boxes" finds box. It is
// applied to the index and the query alike, so it only has to be consistent,
// not linguistically correct
export function stem(word: string): string {
  if (word.length <= 3 || /\d/.test(word)) return word;
  if (word.endsWith("ies")) return `${word.slice(0, -3)}y`;
  if (/(?:ch|sh|ss|x|z)es$/.test(word)) return word.slice(0, -2);
  if (word.endsWith("s") && !/(?:ss|us|is)$/.test(word)) return word.slice(0, -1);
  return word;
}

function compactsOf(raw: string[]): string[] {
  const plain = raw.join("");
  const stemmed = raw.map(stem).join("");
  return plain === stemmed ? [plain] : [plain, stemmed];
}

function toPhrase(text: string, rawVocabulary: Map<string, string>): Phrase {
  const raw = splitWords(text);
  const words = raw.map((word) => {
    const stemmed = stem(word);
    rawVocabulary.set(word, stemmed);
    return stemmed;
  });
  const boundaries = new Set<number>();
  for (const list of [raw, words]) {
    let offset = 0;
    for (const word of list) boundaries.add((offset += word.length));
  }
  return { words, compacts: compactsOf(raw), boundaries };
}

export function createSearchIndex(documents: readonly SearchDocument[]): SearchIndex {
  const rawVocabulary = new Map<string, string>();
  const vocabularySet = new Set<string>();

  const indexed = documents.map((document) => {
    const name = toPhrase(document.name, rawVocabulary);
    const aliases = (document.aliases ?? []).map((alias) => toPhrase(alias, rawVocabulary));
    const tags = document.tags.map((tag) => toPhrase(tag, rawVocabulary));
    const category = document.category ? toPhrase(document.category, rawVocabulary).words : [];
    const words = [
      ...new Set([name, ...aliases, ...tags].flatMap((phrase) => phrase.words)),
    ];
    for (const word of words) vocabularySet.add(word);
    for (const word of category) vocabularySet.add(word);
    return { name, aliases, tags, words, category };
  });

  return {
    documents: indexed,
    vocabulary: [...vocabularySet],
    vocabularySet,
    rawVocabulary,
  };
}

// Optimal string alignment distance (Levenshtein plus adjacent swaps), giving
// up once it exceeds max
function editDistance(a: string, b: string, max: number): number {
  if (Math.abs(a.length - b.length) > max) return max + 1;
  let prevPrev: number[] = [];
  let prev = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    const current = [i];
    let rowMin = i;
    for (let j = 1; j <= b.length; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      let value = Math.min(prev[j] + 1, current[j - 1] + 1, prev[j - 1] + cost);
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) {
        value = Math.min(value, prevPrev[j - 2] + 1);
      }
      current.push(value);
      rowMin = Math.min(rowMin, value);
    }
    if (rowMin > max) return max + 1;
    prevPrev = prev;
    prev = current;
  }
  return prev[b.length];
}

function maxTypos(word: string): number {
  if (word.length >= 8) return 2;
  if (word.length >= 4) return 1;
  return 0;
}

function hasDirectMatch(matches: Map<string, MatchKind>): boolean {
  for (const kind of matches.values()) {
    if (kind <= PREFIX) return true;
  }
  return false;
}

// Matches one query word against the whole vocabulary. Only the last query
// word may be a prefix, since it's the one still being typed; earlier words
// must be whole words. Typos are only tried when nothing matches directly, so
// a correct word never pulls in its near neighbours ("cart" vs "card")
function matchWord(index: SearchIndex, raw: string, allowPrefix: boolean): Map<string, MatchKind> {
  const word = stem(raw);
  const matches = new Map<string, MatchKind>();
  const set = (term: string, kind: MatchKind) => {
    const current = matches.get(term);
    if (current === undefined || kind < current) matches.set(term, kind);
  };

  for (const term of index.vocabulary) {
    if (term === word) set(term, EXACT);
    else if (allowPrefix && term.startsWith(word)) set(term, PREFIX);
    else if (word.length >= 3 && term.includes(word)) set(term, INFIX);
  }
  if (allowPrefix) {
    for (const [rawTerm, term] of index.rawVocabulary) {
      if (rawTerm.startsWith(raw)) set(term, rawTerm === raw ? EXACT : PREFIX);
    }
  }

  if (!hasDirectMatch(matches)) {
    const max = maxTypos(word);
    if (max > 0) {
      for (const term of index.vocabulary) {
        let distance = editDistance(word, term, max);
        // A half-typed word with a typo: compare with the start of the term.
        // Short words are left out, or "arow" would match crown and browser
        if (allowPrefix && word.length >= 5 && distance > max && term.length > word.length) {
          distance = Math.min(
            editDistance(word, term.slice(0, word.length), max),
            editDistance(word, term.slice(0, word.length + 1), max)
          );
        }
        if (distance <= max) set(term, TYPO);
      }
    }
  }

  return matches;
}

function isVocabularyWord(index: SearchIndex, raw: string): boolean {
  return index.vocabularySet.has(stem(raw)) || index.rawVocabulary.has(raw);
}

function isVocabularyPrefix(index: SearchIndex, raw: string): boolean {
  for (const rawTerm of index.rawVocabulary.keys()) {
    if (rawTerm.startsWith(raw)) return true;
  }
  return false;
}

// Splits a run-together word into vocabulary words ("arrowright" -> arrow,
// right) using the fewest pieces. The last piece may be a prefix when the word
// is still being typed ("arrowri")
function segment(index: SearchIndex, word: string, allowPrefix: boolean): string[] | null {
  const n = word.length;
  // best[i]: fewest pieces covering word[0, i), and where the last piece starts
  const best: ({ count: number; from: number } | null)[] = Array(n + 1).fill(null);
  best[0] = { count: 0, from: 0 };
  for (let end = 1; end <= n; end++) {
    for (let start = 0; start < end; start++) {
      const before = best[start];
      if (!before) continue;
      const piece = word.slice(start, end);
      const ok =
        (piece.length >= 2 && isVocabularyWord(index, piece)) ||
        (allowPrefix && end === n && isVocabularyPrefix(index, piece));
      if (!ok) continue;
      const count = before.count + 1;
      const current = best[end];
      if (!current || count < current.count) best[end] = { count, from: start };
    }
  }
  if (!best[n] || best[n].count < 2) return null;
  const pieces: string[] = [];
  for (let end = n; end > 0; end = best[end]!.from) {
    pieces.unshift(word.slice(best[end]!.from, end));
  }
  return pieces;
}

// Pasted component names: "SiArrowRight", "<SiArrowRightBoldDuotone />"
function stripComponentSyntax(query: string): string {
  const match = /^\s*<?\s*Si([A-Z][A-Za-z0-9]*?)(?:Regular|Bold|Fill)?(?:Duotone)?\s*\/?\s*>?\s*$/.exec(query);
  return match ? match[1] : query;
}

function parseQuery(index: SearchIndex, query: string): ParsedQuery | null {
  const raw = splitWords(stripComponentSyntax(query));
  if (raw.length === 0) return null;

  const words: QueryWord[] = [];
  raw.forEach((word, i) => {
    const isLast = i === raw.length - 1;
    const matches = matchWord(index, word, isLast);
    if (!hasDirectMatch(matches) && word.length >= 4) {
      const pieces = segment(index, word, isLast);
      if (pieces) {
        pieces.forEach((piece, j) => {
          words.push({ matches: matchWord(index, piece, isLast && j === pieces.length - 1) });
        });
        return;
      }
    }
    words.push({ matches });
  });

  return { words, compacts: compactsOf(raw) };
}

// Adjusts a word-based tier by the worst way any query word matched
function byWorstMatch(tier: number, worst: MatchKind, prefixPenalty = 0): number {
  if (worst === EXACT) return tier + EXACT_WORDS_BONUS;
  if (worst === PREFIX) return tier - prefixPenalty;
  if (worst === INFIX) return SCORE.infix + tier / 100;
  return SCORE.typo + tier / 100;
}

function bestKind(query: QueryWord, words: readonly string[], used?: Set<number>): [MatchKind, number] | null {
  let best: [MatchKind, number] | null = null;
  for (let i = 0; i < words.length; i++) {
    if (used?.has(i)) continue;
    const kind = query.matches.get(words[i]);
    if (kind !== undefined && (!best || kind < best[0])) best = [kind, i];
  }
  return best;
}

// Matches every query word to a distinct word of the phrase. Returns the
// worst match kind and whether the words appeared in query order
function matchPhrase(phrase: readonly string[], query: QueryWord[]): { worst: MatchKind; ordered: boolean } | null {
  // In order: each query word matches a phrase word after the previous one
  let position = 0;
  let worst: MatchKind = EXACT;
  let ordered = true;
  for (const word of query) {
    let found = -1;
    for (let i = position; i < phrase.length; i++) {
      const kind = word.matches.get(phrase[i]);
      if (kind !== undefined) {
        found = i;
        worst = Math.max(worst, kind) as MatchKind;
        break;
      }
    }
    if (found === -1) {
      ordered = false;
      break;
    }
    position = found + 1;
  }
  // A single word is trivially "in order", so the ordered tier needs two or more
  if (ordered) return { worst, ordered: query.length > 1 };

  // Any order
  const used = new Set<number>();
  worst = EXACT;
  for (const word of query) {
    const match = bestKind(word, phrase, used);
    if (!match) return null;
    used.add(match[1]);
    worst = Math.max(worst, match[0]) as MatchKind;
  }
  return { worst, ordered: false };
}

// Every query word matches some word of the document, not necessarily distinct
function matchAnywhere(words: readonly string[], query: QueryWord[]): MatchKind | null {
  let worst: MatchKind = EXACT;
  for (const word of query) {
    const match = bestKind(word, words);
    if (!match) return null;
    worst = Math.max(worst, match[0]) as MatchKind;
  }
  return worst;
}

function scoreCompact(phrase: Phrase, compacts: string[], exact: number, prefix: number): number {
  let score = 0;
  for (const compact of compacts) {
    for (const candidate of phrase.compacts) {
      if (candidate === compact) return exact;
      if (candidate.startsWith(compact)) {
        const atWordEnd = phrase.boundaries.has(compact.length);
        score = Math.max(score, prefix + (atWordEnd ? EXACT_WORDS_BONUS : 0));
      }
    }
  }
  return score;
}

function scoreDocument(document: IndexedDocument, query: ParsedQuery): number {
  let score = 0;

  const names: [Phrase, number][] = [
    [document.name, 0],
    ...document.aliases.map((alias): [Phrase, number] => [alias, ALIAS_PENALTY]),
  ];
  for (const [phrase, penalty] of names) {
    const compact = scoreCompact(phrase, query.compacts, SCORE.nameExact, SCORE.namePrefix);
    if (compact) score = Math.max(score, compact - penalty);
    const words = matchPhrase(phrase.words, query.words);
    if (words) {
      const tier = words.ordered ? SCORE.nameWordsInOrder : SCORE.nameWords;
      score = Math.max(score, byWorstMatch(tier, words.worst, NAME_PREFIX_PENALTY) - penalty);
    }
  }
  if (score >= SCORE.tagExact) return score;
  const bonus = nameWordsBonus(document, query);

  for (const tag of document.tags) {
    const compact = scoreCompact(tag, query.compacts, SCORE.tagExact, SCORE.tagPrefix);
    if (compact) score = Math.max(score, compact + bonus);
    const words = matchPhrase(tag.words, query.words);
    if (words) score = Math.max(score, byWorstMatch(SCORE.tagWords, words.worst) + bonus);
  }
  if (score >= SCORE.tagWords) return score;

  const anywhere = matchAnywhere(document.words, query.words);
  if (anywhere !== null) return Math.max(score, byWorstMatch(SCORE.anyWords, anywhere) + bonus);

  if (document.category.length > 0) {
    const withCategory = matchAnywhere([...document.words, ...document.category], query.words);
    if (withCategory !== null) {
      score = Math.max(score, byWorstMatch(SCORE.withCategory, withCategory) + bonus);
    }
  }
  return score;
}

function nameWordsBonus(document: IndexedDocument, query: ParsedQuery): number {
  let inName = 0;
  for (const word of query.words) {
    const match = bestKind(word, document.name.words);
    if (match && match[0] === EXACT) inName++;
  }
  return Math.round((NAME_WORDS_BONUS * inName) / query.words.length);
}

// Scores every document in index order: 0 means no match. Returns null for an
// empty query, which means "show everything"
export function scoreDocuments(index: SearchIndex, query: string): number[] | null {
  const parsed = parseQuery(index, query);
  if (!parsed) return null;
  return index.documents.map((document) => scoreDocument(document, parsed));
}

// Orders matching documents: higher score first, then the shorter, simpler
// name (arrow-right before arrow-right-circle), then the original order
export function compareByRelevance(index: SearchIndex, scores: readonly number[]) {
  return (a: number, b: number): number =>
    scores[b] - scores[a] ||
    index.documents[a].name.words.length - index.documents[b].name.words.length ||
    index.documents[a].name.compacts[0].length - index.documents[b].name.compacts[0].length ||
    a - b;
}

// Indices of every matching document, best first
export function search(index: SearchIndex, query: string): number[] {
  const scores = scoreDocuments(index, query);
  if (!scores) return index.documents.map((_, i) => i);
  return scores
    .map((_, i) => i)
    .filter((i) => scores[i] > 0)
    .sort(compareByRelevance(index, scores));
}
