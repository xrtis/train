import { parseTags, tagLabel, type Card, type Deck, type Quiz } from "./deck.ts";

export interface Question {
  /** What is shown: a field value (recall) or a tag wording like "has a star" (which). */
  prompt: string;
  /** Multiple-choice options; empty for typed questions. */
  choices: string[];
  answer: string;
  /** Card the question is about (index in deck.cards), used to retry missed cards. */
  card: number;
}

/** Lowercase, no accents, "&" read as "and", letters and digits only: "X-ray" → "xray". */
const normalize = (s: string) =>
  s.normalize("NFD").replace(/\p{Diacritic}/gu, "").toLowerCase().replaceAll("&", "and").replace(/[^\p{L}\p{N}]/gu, "");

/** Is a typed answer right? Tolerates case, spaces, punctuation, accents and "&" for "and". */
export const isCorrect = (q: Question, typed: string) => normalize(typed) === normalize(q.answer);

export interface RoundOptions {
  cards?: number[]; // subset of card indexes to ask about (default: all)
  pool?: number[]; // cards to take wrong choices from first (default: all), topped up from the whole deck
  size?: number; // max questions (default: all)
  nChoices?: number; // default 4
  rand?: () => number;
}

export function shuffle<T>(items: T[], rand = Math.random): T[] {
  const a = [...items];
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(rand() * (i + 1));
    [a[i], a[j]] = [a[j]!, a[i]!];
  }
  return a;
}

const pickOne = <T>(items: T[], rand: () => number) => items[Math.floor(rand() * items.length)]!;

export function buildRound(deck: Deck, quiz: Quiz, opts: RoundOptions = {}): Question[] {
  const { size, nChoices = 4, rand = Math.random } = opts;
  const indexes = opts.cards ?? deck.cards.map((_, i) => i);
  const make = { recall: recallQuestion, type: typeQuestion, which: whichQuestion }[quiz.kind];
  const pool = poolOf(deck, opts.pool);
  const questions: Question[] = [];
  for (const i of shuffle(indexes, rand)) {
    if (size && questions.length >= size) break;
    const q = make(deck, quiz as never, i, nChoices, rand, pool);
    if (q) questions.push(q);
  }
  return questions;
}

/** Cards to draw wrong choices from: the preferred ones (shuffled later), then the rest. */
type Pool = { first: Card[]; rest: Card[] };
function poolOf(deck: Deck, preferred?: number[]): Pool {
  if (!preferred) return { first: deck.cards, rest: [] };
  const inPool = new Set(preferred);
  return { first: preferred.map((i) => deck.cards[i]!), rest: deck.cards.filter((_, i) => !inPool.has(i)) };
}

/** n distinct values from the pool's preferred cards first, then from the rest, skipping `not`. */
function wrongValues(pool: Pool, value: (c: Card) => string | undefined, not: string, n: number, rand: () => number, keep = (_: Card) => true): string[] {
  const values = (cards: Card[]) => shuffle([...new Set(cards.filter(keep).map(value))], rand);
  return [...new Set([...values(pool.first), ...values(pool.rest)])].filter((v): v is string => !!v && v !== not).slice(0, n);
}

/** Show card[ask], pick card[answer]; wrong choices are other values of the same field. */
function recallQuestion(deck: Deck, quiz: Extract<Quiz, { kind: "recall" }>, i: number, n: number, rand: () => number, pool: Pool): Question {
  const card = deck.cards[i]!;
  const answer = card[quiz.answer]!;
  const wrong = wrongValues(pool, (c) => c[quiz.answer], answer, n - 1, rand);
  return { prompt: card[quiz.ask]!, answer, choices: shuffle([answer, ...wrong], rand), card: i };
}

/** Show card[ask], type card[answer]. */
function typeQuestion(deck: Deck, quiz: Extract<Quiz, { kind: "type" }>, i: number): Question {
  const card = deck.cards[i]!;
  return { prompt: card[quiz.ask]!, answer: card[quiz.answer]!, choices: [], card: i };
}

/** Pick one of the card's tags; wrong choices are cards that surely don't have it. */
function whichQuestion(deck: Deck, quiz: Extract<Quiz, { kind: "which" }>, i: number, n: number, rand: () => number, pool: Pool): Question | null {
  const card = deck.cards[i]!;
  const tags = parseTags(card[quiz.tags]).yes;
  if (!tags.length) return null;
  const tag = pickOne(tags, rand);
  const answer = card[quiz.show]!;
  const lacks = (c: Card) => {
    const t = parseTags(c[quiz.tags]);
    return !t.yes.includes(tag) && !t.maybe.includes(tag);
  };
  const wrong = wrongValues(pool, (c) => c[quiz.show], answer, n - 1, rand, lacks);
  if (!wrong.length) return null;
  return { prompt: tagLabel(deck, tag), answer, choices: shuffle([answer, ...wrong], rand), card: i };
}
