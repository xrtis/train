// Slices: the part of a deck you're learning, shown in browse and asked in rounds: groups (values
// of the deck's category fields, "Âge d'or", and tags, "horns"), in an order (deck order or by a
// field), then N of them from a start (the first 10, then cards 11–20…), stepped by 5.
import { fieldName, fieldType, isHidden, parseTags, type Card, type Deck } from "./deck.ts";
import { sortable, sortedBy, valuesInOrder } from "./fields.ts";

export interface Slice {
  /** checked values per field; a card is in if, for each field with checks, its value is one of
   * them (category) or it surely has all of them (tags) */
  groups: Record<string, string[]>;
  /** their order: by this field (dates, numbers, categories in deck order…); none: deck order */
  sort?: string;
  /** then only n of those cards, in that order; none: all the rest */
  n?: number;
  /** from this one on: how many are skipped (a multiple of STEP); none: from the first */
  start?: number;
}

/** The −/+ step of the count and the start. */
export const STEP = 5;

export const ALL: Slice = { groups: {} };

/** A stored slice, including the older { mode: "all" | "first" | "groups" } shape. */
export function parseSlice(raw: unknown): Slice {
  const r = (raw ?? {}) as { groups?: unknown; sort?: unknown; n?: unknown; start?: unknown };
  const slice: Slice = { groups: r.groups && typeof r.groups === "object" ? (r.groups as Record<string, string[]>) : {} };
  if (typeof r.sort === "string" && r.sort) slice.sort = r.sort;
  if (typeof r.n === "number") slice.n = r.n;
  if (typeof r.start === "number" && r.start > 0) slice.start = r.start;
  return slice;
}

/** Fields cards can be ordered by: shown ones, that sort (not pictures or tags). */
export const sortFields = (deck: Deck) =>
  [...new Set(deck.cards.flatMap((c) => Object.keys(c)))].filter((f) => !isHidden(deck, f) && sortable(fieldType(deck, f)));

/** The order field when it still sorts (decks change), else none. */
const liveSort = (deck: Deck, slice: Slice) => (slice.sort && sortFields(deck).includes(slice.sort) ? slice.sort : undefined);

/** Every card's index, in the slice's order. */
export function orderedCards(deck: Deck, slice: Slice): number[] {
  const f = liveSort(deck, slice);
  return f ? sortedBy(deck.cards, f, fieldType(deck, f)) : deck.cards.map((_, i) => i);
}

/** Category fields, then tags fields: what groups are made of. */
export const groupFields = (deck: Deck) => [
  ...Object.keys(deck.fields).filter((f) => fieldType(deck, f) === "category"),
  ...Object.keys(deck.fields).filter((f) => fieldType(deck, f) === "tags"),
];

/** A card's values for a group field: its category, or its sure tags ("cross?" is unsure). */
const valuesOf = (deck: Deck, card: Card, field: string): string[] =>
  fieldType(deck, field) === "tags" ? parseTags(card[field]).yes : card[field] ? [card[field]] : [];

/** The stretch of `total` cards a slice keeps: [start, end). A start past the end (the groups left
 * fewer cards) falls back to the last step. */
export function stretch(total: number, slice: Slice): { start: number; end: number } {
  let start = slice.start ?? 0;
  if (start >= total) start = Math.max(0, Math.floor((total - 1) / STEP) * STEP);
  const end = slice.n === undefined ? total : Math.min(total, start + Math.max(1, slice.n));
  return { start, end };
}

/** Does the slice keep only part of `total` cards? */
const cuts = (total: number, slice: Slice) => {
  const { start, end } = stretch(total, slice);
  return start > 0 || end < total;
};

/** Each group of a field with its number of cards: categories in deck order, tags most common first. */
export function groupsOf(deck: Deck, field: string): [string, number][] {
  const tags = fieldType(deck, field) === "tags";
  const counts = new Map<string, number>(tags ? [] : valuesInOrder(deck.cards, field).map((v) => [v, 0]));
  for (const c of deck.cards) for (const v of valuesOf(deck, c, field)) counts.set(v, (counts.get(v) ?? 0) + 1);
  return tags ? [...counts].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])) : [...counts];
}

/** Checked groups still in the deck (decks change: a group can be renamed or gone). */
function liveGroups(deck: Deck, groups: Record<string, string[]>): [string, Set<string>][] {
  return groupFields(deck)
    .map((f) => {
      const have = new Set(deck.cards.flatMap((c) => valuesOf(deck, c, f)));
      return [f, new Set((groups[f] ?? []).filter((v) => have.has(v)))] as [string, Set<string>];
    })
    .filter(([, vs]) => vs.size > 0);
}

/** Cards in the checked groups; all cards when none are checked, or they select none (e.g. gone). */
function groupedCards(deck: Deck, groups: Record<string, string[]>): { cards: number[]; live: [string, Set<string>][] } {
  const all = deck.cards.map((_, i) => i);
  const live = liveGroups(deck, groups);
  const has = (i: number, f: string, vs: Set<string>) => {
    const values = valuesOf(deck, deck.cards[i]!, f);
    return fieldType(deck, f) === "tags" ? [...vs].every((v) => values.includes(v)) : values.some((v) => vs.has(v));
  };
  const picked = all.filter((i) => live.every(([f, vs]) => has(i, f, vs)));
  return live.length && picked.length ? { cards: picked, live } : { cards: all, live: [] };
}

/** How many cards the groups leave, before the stretch: what the count and start go up to. */
export const groupedCount = (deck: Deck, slice: Slice) => groupedCards(deck, slice.groups).cards.length;

/** Indexes of the cards in the slice: the checked groups, in its order, then n of them from the start. */
export function sliceCards(deck: Deck, slice: Slice): number[] {
  const grouped = new Set(groupedCards(deck, slice.groups).cards);
  const cards = orderedCards(deck, slice).filter((i) => grouped.has(i));
  const { start, end } = stretch(cards.length, slice);
  return cards.slice(start, end);
}

/** Options on, for a badge: 1 for the count/start when they cut, plus each checked group that applies; 0 is every card. */
export function sliceOptions(deck: Deck, slice: Slice): number {
  const { cards, live } = groupedCards(deck, slice.groups);
  return live.reduce((n, [, vs]) => n + vs.size, 0) + (cuts(cards.length, slice) ? 1 : 0) + (liveSort(deck, slice) ? 1 : 0);
}

/** The slice in a few words: "All 26 cards", "First 10 cards", "Cards 11–20", "Renaissance",
 * "First 10 by année · Âge d'or, Renaissance". */
export function describeSlice(deck: Deck, slice: Slice): string {
  const { cards, live } = groupedCards(deck, slice.groups);
  const values = live.flatMap(([, vs]) => [...vs]);
  const groups = values.length > 3 ? `${values.slice(0, 2).join(", ")} +${values.length - 2}` : values.join(", ");
  const sort = liveSort(deck, slice);
  const by = sort ? `by ${fieldName(deck, sort)}` : "";
  const { start, end } = stretch(cards.length, slice);
  const first = !cuts(cards.length, slice) ? "" : start === 0 ? `First ${end}` : end === start + 1 ? `Card ${end}` : `Cards ${start + 1}–${end}`;
  const head = first && by ? `${first} ${by}` : first || (by && `By ${fieldName(deck, sort!)}`);
  if (head && groups) return `${head} · ${groups}`;
  if (groups) return groups;
  if (first) return by ? head : start === 0 ? `${first} cards` : first;
  return head || `All ${deck.cards.length} cards`;
}
