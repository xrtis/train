// Deck file format (.md): a YAML header between "---" lines, then one "## heading" per card.
//
//   ---
//   title: Carolingiens
//   type: deck                    optional, the default (else "quiz", below)
//   heading: nom                  the card heading's name, used as a field name below (default "name")
//   icon: https://…/crown.png     optional, shown on home: emoji, inline SVG or link (default: the
//                                 deck's first picture, else its initial)
//   questions:                    one per quiz: show a field of "from", answer with one of "to" (lists:
//                                 the learner picks, or "Any": a random one per question)
//     - { from: [nom], to: [règne] }   type: select (default) = pick among choices
//     - { from: [nom], to: [règne, royaume, père] }
//     - { from: [English, français, 한국어], to: [English, français, 한국어] }   any two of them
//     - { from: [letter], to: [word], type: input }   type the answer
//     - { from: [flag], to: [country], type: [select, input] }   either; the first is the default
//     - { from: [has], to: [image] }   from a tags field: "Which one has <tag>?", pick the card
//   tags:                         optional wording for a tag (default: "has <tag>")
//     horns: had horns
//   tree: { node: nom, parent: père }   family tree: cards linked by "père" naming another card
//   timeline: { date: règne, label: nom, group: royaume }   group optional; dates: "800",
//                                 "768–814", "-221–-206" (BC) or "251.9–247 Ma"
//   (a field named by a language code, "fr", "ko", "pt-BR", holds text in that language: shown as
//   "Français", "한국어", read aloud on request; "heading: en" too)
//   fields:                       field types: text (default), number, period, category, tags, svg,
//     règne: period               image, link (a button opening it); "hidden" = not shown when browsing, never quizzed
//     has: tags
//     credit: hidden
//   ---
//
//   ## Triceratops                a card: the heading (its "heading:" field), unique in the deck
//   image: <svg …>…</svg>         then "key: value" lines: inline SVG (single line), link, emoji or text
//   has: horns, frill, feathers?  comma-separated tags; "?" = unsure, never used as a wrong choice
//
// "#" starts a comment in the header (YAML).
//
// A quiz file ("type: quiz") holds written questions instead of cards:
//
//   ---
//   title: World trivia
//   type: quiz
//   mode: [select, input]         pick or type (the learner picks; the first is the default)
//   ---
//
//   ## What is the capital of Australia?
//   - [ ] Sydney                  "- ": choices shuffled; "1. ": kept in this order
//   - [x] Canberra                [x] = right; several = "Choose N" (typed: find the missing one)
//   > Built as a compromise.      optional, shown after a wrong answer

import { parse as parseYaml } from "yaml";
import { FIELD_TYPES, invalidValue, isImageUrl, isSvg, type Field, type FieldType } from "./fields.ts";
import { languageName, languageOf } from "./lang.ts";
import { parsePeriod } from "./timeline.ts";

export { isImageUrl, isSvg } from "./fields.ts";

export type Card = Record<string, string>;

// Inside the app the card heading is field "id"; the deck file calls it by its heading name.

export type AnswerType = "select" | "input";

/** A quiz from the header: show one of `from`, answer with one of `to`, in one of the `types`
 * (the learner picks; the first of each is the default). */
export interface Quiz {
  from: string[];
  to: string[];
  types: AnswerType[];
}

/** One way of asking, once from, to and type are picked. */
export type Ask =
  | { kind: "recall"; ask: string; answer: string }
  | { kind: "type"; ask: string; answer: string }
  | { kind: "which"; show: string; tags: string }
  /** A quiz file's written question, picked among its choices or typed. */
  | { kind: "item"; typed: boolean };

/** The ask for a pick: from a tags field = "Which one has <tag>?"; else show `from`, answer `to`. */
export function askOf(deck: Deck, from: string, to: string, type: AnswerType): Ask {
  if (fieldType(deck, from) === "tags") return { kind: "which", show: to, tags: from };
  return { kind: type === "input" ? "type" : "recall", ask: from, answer: to };
}

/** Can a pair be typed? Not from tags, nor to a picture. */
export const typeable = (deck: Deck, from: string, to: string) =>
  fieldType(deck, from) !== "tags" && !["svg", "image", "tags"].includes(fieldType(deck, to));

/** The from → to pairs of a quiz (never a field to itself). */
export const quizPairs = (quiz: Quiz): [string, string][] => quiz.from.flatMap((f) => quiz.to.filter((t) => t !== f).map((t): [string, string] => [f, t]));

/** A written question of a quiz file: its choices, the right ones marked. */
export interface QuizItem {
  question: string;
  choices: { text: string; right: boolean }[];
  /** "1. [ ]" lines: the choices keep their written order (else shuffled). */
  ordered: boolean;
  /** "> …": shown after a wrong answer. */
  explain?: string;
}

export interface Deck {
  id: string;
  title: string;
  /** "cards": a deck of cards, quizzed from its header's questions; "quiz": written questions (items). */
  kind: "cards" | "quiz";
  /** A quiz file's questions (empty for cards). */
  items: QuizItem[];
  /** A quiz file's ways to answer, the first the default (empty for cards). */
  modes: AnswerType[];
  /** The card heading's name ("nom", "country"…); field "id" in the app. */
  heading: string;
  /** Home icon from the header: emoji, inline SVG or picture link. */
  icon?: string;
  quizzes: Quiz[];
  tagLabels: Record<string, string>;
  /** Family tree: each card's `parent` field names another card's `node` field. */
  tree?: { node: string; parent: string };
  /** Timeline: `period` holds "start–end" or a year; bars labelled by `label`, lanes by `group`. */
  timeline?: { period: string; label: string; group?: string };
  /** Declared field types ("fields:"), plus the timeline date field (period). */
  fields: Record<string, Field>;
  cards: Card[];
}

export class DeckError extends Error {}

/** A field's type: declared, else text. */
export const fieldType = (deck: Deck, field: string): FieldType => deck.fields[field]?.type ?? "text";
export const isHidden = (deck: Deck, field: string) => deck.fields[field]?.hidden ?? false;
/** The language of a field named by a language code ("fr", "ko"; the heading too: "heading: en"). */
export const fieldLang = (deck: Deck, field: string) => languageOf(field === "id" ? deck.heading : field);
/** A field's name as shown to the learner: the card heading "id" goes by the deck's heading name;
 * a language by its own name ("fr" → "Français"). */
export const fieldName = (deck: Deck, field: string) => {
  const lang = fieldLang(deck, field);
  return lang ? languageName(lang) : field === "id" ? deck.heading : field;
};

/** "star, cross?" → { yes: ["star"], maybe: ["cross"] } */
export function parseTags(value: string | undefined): { yes: string[]; maybe: string[] } {
  const yes: string[] = [];
  const maybe: string[] = [];
  for (const raw of (value ?? "").split(",")) {
    const t = raw.trim();
    if (!t) continue;
    if (t.endsWith("?")) maybe.push(t.slice(0, -1).trim());
    else yes.push(t);
  }
  return { yes, maybe };
}

export const tagLabel = (deck: Deck, tag: string) => deck.tagLabels[tag] ?? `has ${tag}`;

function parseLine(line: string, where: string): [string, string] {
  const i = line.indexOf(":");
  if (i <= 0) throw new DeckError(`${where}: expected "key: value", got "${line.slice(0, 60)}"`);
  return [line.slice(0, i).trim(), line.slice(i + 1).trim()];
}

const HEADER_KEYS = ["title", "heading", "icon", "questions", "tags", "tree", "timeline", "fields", "type", "mode"];
const QUIZ_KEYS = ["title", "icon", "type", "mode"];
const FRONT = /^---[ \t]*\r?\n([\s\S]*?)\r?\n?^---[ \t]*(?:\r?\n|$)/m;

/**
 * YAML parsers keep the last of two equal keys; here that would silently drop a quiz written
 * "questions:" twice. Checks block-style keys, level by level; each "- " list item is a new mapping.
 */
function repeatedKey(yaml: string): string | undefined {
  const levels: { indent: number; keys: Set<string> }[] = [];
  const pop = (indent: number) => {
    while (levels.length && levels.at(-1)!.indent > indent) levels.pop();
  };
  for (const line of yaml.split(/\r?\n/)) {
    // "- key: value" starts a new mapping (a list item); its keys sit right after the dash
    const item = line.match(/^(\s*)-\s+/);
    if (item) {
      pop(item[1]!.length);
      levels.push({ indent: item[0].length, keys: new Set() });
    }
    const m = line.slice(item?.[0].length ?? 0).match(/^(\s*)([^\s#{[-][^:#]*?):(?:\s|$)/);
    if (!m) continue;
    const indent = (item?.[0].length ?? 0) + m[1]!.length;
    pop(indent);
    if (levels.at(-1)?.indent !== indent) levels.push({ indent, keys: new Set() });
    const keys = levels.at(-1)!.keys;
    if (keys.has(m[2]!)) return m[2];
    keys.add(m[2]!);
  }
}

/** The YAML header as plain values: text, lists of text, or maps of text. */
function readHeader(id: string, yaml: string) {
  const twice = repeatedKey(yaml);
  if (twice) throw new DeckError(`${id}: "${twice}" appears twice in the header (several questions go in one list)`);
  let raw: unknown;
  try {
    raw = parseYaml(yaml) ?? {};
  } catch (e) {
    throw new DeckError(`${id}: header is not valid YAML: ${(e as Error).message}`);
  }
  if (typeof raw !== "object" || Array.isArray(raw)) throw new DeckError(`${id}: header must be "key: value" lines`);
  const h = raw as Record<string, unknown>;
  for (const key of Object.keys(h)) if (!HEADER_KEYS.includes(key)) throw new DeckError(`${id}: unknown header key "${key}"`);
  const text = (key: string, v: unknown): string => {
    if (typeof v === "string" || typeof v === "number") return String(v).trim();
    throw new DeckError(`${id}: ${key} must be text`);
  };
  /** { key: text, … } with the `required` keys and maybe some `optional` ones. */
  const object = (key: string, v: unknown, required: string[], optional: string[] = []): Record<string, string> => {
    const shape = `{ ${[...required.map((k) => `${k}: …`), ...optional.map((k) => `${k}?: …`)].join(", ")} }`;
    if (typeof v !== "object" || v === null || Array.isArray(v)) throw new DeckError(`${id}: ${key} must be ${shape}, got ${JSON.stringify(v)}`);
    const o = v as Record<string, unknown>;
    for (const k of Object.keys(o)) if (![...required, ...optional].includes(k)) throw new DeckError(`${id}: ${key}: unknown key "${k}", expected ${shape}`);
    for (const k of required) if (o[k] == null) throw new DeckError(`${id}: ${key} is missing "${k}", expected ${shape}`);
    return Object.fromEntries(Object.entries(o).filter(([, x]) => x != null).map(([k, x]) => [k, text(`${key} ${k}`, x)]));
  };
  return {
    keys: Object.keys(h),
    text: (key: string) => (h[key] == null ? undefined : text(key, h[key])),
    /** Text or a list of texts. */
    list: (key: string): string[] | undefined => {
      const v = h[key];
      if (v == null) return undefined;
      const list = Array.isArray(v) ? v : [v];
      if (!list.length) throw new DeckError(`${id}: ${key} is an empty list`);
      return list.map((x) => text(key, x));
    },
    object: (key: string, required: string[], optional: string[] = []) => (h[key] == null ? undefined : object(key, h[key], required, optional)),
    /** A list of objects. */
    objects: (key: string, required: string[], optional: string[] = []) => {
      const v = h[key];
      if (v == null) return [];
      if (!Array.isArray(v)) throw new DeckError(`${id}: ${key} must be a list ("- { … }" lines)`);
      return v.map((x) => object(key, x, required, optional));
    },
    /** A list of { key: text or list of texts }, with the `required` keys and maybe some `optional` ones;
     * the `listOnly` keys must be lists. */
    lists: (key: string, required: string[], optional: string[] = [], listOnly: string[] = []): Record<string, string[]>[] => {
      const v = h[key];
      if (v == null) return [];
      if (!Array.isArray(v)) throw new DeckError(`${id}: ${key} must be a list ("- { … }" lines)`);
      const shape = `{ ${[...required.map((k) => `${k}: …`), ...optional.map((k) => `${k}?: …`)].join(", ")} }`;
      return v.map((x) => {
        if (typeof x !== "object" || x === null || Array.isArray(x)) throw new DeckError(`${id}: ${key} must be ${shape}, got ${JSON.stringify(x)}`);
        const o = x as Record<string, unknown>;
        for (const k of Object.keys(o)) if (![...required, ...optional].includes(k)) throw new DeckError(`${id}: ${key}: unknown key "${k}", expected ${shape}`);
        for (const k of required) if (o[k] == null) throw new DeckError(`${id}: ${key} is missing "${k}", expected ${shape}`);
        const out: Record<string, string[]> = {};
        for (const [k, val] of Object.entries(o)) {
          if (val == null) continue;
          if (listOnly.includes(k) && !Array.isArray(val)) throw new DeckError(`${id}: ${key} ${k} must be a list: [${String(val)}]`);
          const list = Array.isArray(val) ? val : [val];
          if (!list.length) throw new DeckError(`${id}: ${key} ${k} is an empty list`);
          out[k] = list.map((t) => text(`${key} ${k}`, t));
        }
        return out;
      });
    },
    map: (key: string): [string, string][] => {
      const v = h[key];
      if (v == null) return [];
      if (typeof v !== "object" || Array.isArray(v)) throw new DeckError(`${id}: ${key} must be "name: value" lines`);
      return Object.entries(v).map(([k, x]) => [k, text(`${key} ${k}`, x)]);
    },
  };
}

export function parseDeck(id: string, text: string): Deck {
  const front = text.match(FRONT);
  if (!front || front.index !== 0) throw new DeckError(`${id}: must start with a YAML header between "---" lines`);
  const header = readHeader(id, front[1]!);
  const kind = header.text("type");
  if (kind !== undefined && kind !== "quiz" && kind !== "deck") throw new DeckError(`${id}: type must be deck (the default) or quiz, not "${kind}"`);
  if (kind === "quiz") return parseQuiz(id, header, text, front[0]);
  if (header.keys.includes("mode")) throw new DeckError(`${id}: mode is for quiz files ("type: quiz"); a deck's questions take a type`);

  const title = header.text("title") ?? id;
  const heading = header.text("heading") ?? "name";
  // a field named in the header: the heading by its name is field "id" inside the app
  const ref = (name: string, where: string) => {
    if (name === heading) return "id";
    if (name === "id") throw new DeckError(`${id}: ${where}: write the heading's name, "${heading}", not "id"`);
    return name;
  };
  const icon = header.text("icon");
  const tagLabels: Record<string, string> = Object.fromEntries(header.map("tags"));
  const t = header.object("tree", ["node", "parent"]);
  const tree: Deck["tree"] = t && { node: ref(t.node!, "tree"), parent: ref(t.parent!, "tree") };
  const l = header.object("timeline", ["date", "label"], ["group"]);
  const timeline: Deck["timeline"] = l && { period: ref(l.date!, "timeline"), label: ref(l.label!, "timeline"), group: l.group && ref(l.group, "timeline") };
  const fields: Record<string, Field> = {};
  for (const [field, value] of header.map("fields")) {
    const name = ref(field, "fields");
    const words = value.split(/\s+/).filter(Boolean);
    const hidden = words.includes("hidden");
    const types = words.filter((w) => w !== "hidden");
    const type = (types[0] ?? "text") as FieldType;
    if (types.length > 1 || !FIELD_TYPES.includes(type) || (!types.length && !hidden))
      throw new DeckError(`${id}: field ${field} must be "<type> [hidden]" or "hidden", type one of ${FIELD_TYPES.join(", ")}`);
    fields[name] = { type, hidden };
  }
  // questions: lists of fields to show and to answer with, and ways to answer; the learner picks
  const typeOf = (name: string) => fields[name]?.type ?? "text";
  const quizzes = header.lists("questions", ["from", "to"], ["type"], ["from", "to"]).map((q): Quiz => {
    const what = `question ${q.from!.join(", ")} → ${q.to!.join(", ")}`;
    const from = q.from!.map((f) => ref(f, what));
    const to = q.to!.map((f) => ref(f, what));
    const types = q.type ?? ["select"];
    for (const type of types) if (type !== "select" && type !== "input") throw new DeckError(`${id}: ${what}: type must be select or input, not "${type}"`);
    const quiz: Quiz = { from, to, types: [...new Set(types)] as AnswerType[] };
    const pairs = quizPairs(quiz);
    if (!pairs.length) throw new DeckError(`${id}: ${what}: needs a "to" field other than "from"`);
    if (quiz.types.length === 1 && quiz.types[0] === "input")
      for (const [f, to] of pairs)
        if (typeOf(f) === "tags" || ["svg", "image", "tags"].includes(typeOf(to)))
          throw new DeckError(`${id}: ${what}: ${typeOf(f) === "tags" ? "a question from tags" : `a ${typeOf(to)} answer`} can't be typed`);
    return quiz;
  });
  if (quizzes.length === 0) throw new DeckError(`${id}: header needs at least one item in "questions:"`);
  // the timeline date field is a period; a declaration must agree
  if (timeline) {
    const declared = fields[timeline.period]?.type;
    if (declared && declared !== "period") throw new DeckError(`${id}: field "${timeline.period}" is the timeline date so must be period, not ${declared}`);
    fields[timeline.period] ??= { type: "period", hidden: false };
  }
  for (const q of quizzes)
    for (const f of [...q.from, ...q.to]) {
      if (fields[f]?.hidden) throw new DeckError(`${id}: hidden field "${f}" can't be quizzed`);
      if (fields[f]?.type === "link") throw new DeckError(`${id}: link field "${f}" can't be quizzed`);
    }

  // cards: "## heading" (the id), then "key: value" lines
  const cards: Card[] = [];
  let current: Card | null = null;
  const firstLine = front[0].split("\n").length - (front[0].endsWith("\n") ? 1 : 0);
  text.slice(front[0].length).split(/\r?\n/).forEach((raw, i) => {
    const where = `${id} line ${firstLine + i + 1}`;
    const line = raw.trim();
    if (!line) return;
    if (line.startsWith("## ")) {
      const cardId = line.slice(3).trim();
      if (cards.some((c) => c.id === cardId)) throw new DeckError(`${where}: two cards are called "${cardId}"`);
      cards.push((current = { id: cardId }));
      return;
    }
    if (!current) throw new DeckError(`${where}: expected a "## " card heading, got "${line.slice(0, 60)}"`);
    const [key, value] = parseLine(line, where);
    if (key === "id" || key === heading) throw new DeckError(`${where}: "${key}" is the card heading ("## …"), not a field line`);
    if (key in current) throw new DeckError(`${where}: duplicate field "${key}"`);
    current[key] = value;
  });

  // every card has the fields quizzes show or answer with, except tags (a card may have none)
  const required = quizzes.flatMap((q) => [...q.from, ...q.to]).filter((f) => typeOf(f) !== "tags");
  if (tree) required.push(tree.node);
  if (timeline) required.push(timeline.period, timeline.label);
  for (const c of cards) {
    for (const f of required) if (!c[f]) throw new DeckError(`${id}: card "${c.id}" is missing field "${f}"`);
    for (const [f, { type }] of Object.entries(fields)) {
      const v = c[f];
      const problem = v === undefined ? null : invalidValue(type, v);
      if (problem) throw new DeckError(`${id}: card "${c.id}": ${f} "${v!.slice(0, 40)}" ${problem}`);
    }
  }
  // one unit per period field: calendar years and millions of years ago can't share an axis
  for (const [f, { type }] of Object.entries(fields)) {
    if (type !== "period") continue;
    const units = new Set(cards.filter((c) => c[f] !== undefined).map((c) => parsePeriod(c[f])!.unit ?? "years"));
    if (units.size > 1) throw new DeckError(`${id}: ${f} mixes years and "Ma" dates`);
  }
  return { id, title, kind: "cards", items: [], modes: [], heading, icon, quizzes, tagLabels, tree, timeline, fields, cards };
}

// "- [x] text", "* [ ] text", "1. [x] text", "2) [ ] text"
const CHOICE = /^(?:([-*+])|\d+[.)])\s+\[([ xX])\]\s*(.*)$/;

/** A quiz file ("type: quiz"): one written question per "## ", its choices, maybe an explanation. */
function parseQuiz(id: string, header: ReturnType<typeof readHeader>, text: string, front: string): Deck {
  for (const key of header.keys) if (!QUIZ_KEYS.includes(key)) throw new DeckError(`${id}: "${key}" is for decks of cards, not quiz files`);
  const modes = [...new Set(header.list("mode") ?? ["select"])];
  for (const m of modes) if (m !== "select" && m !== "input") throw new DeckError(`${id}: mode must be select or input, not "${m}"`);

  const items: (QuizItem & { line: number })[] = [];
  const firstLine = front.split("\n").length - (front.endsWith("\n") ? 1 : 0);
  text.slice(front.length).split(/\r?\n/).forEach((raw, i) => {
    const line = raw.trim();
    const where = `${id} line ${firstLine + i + 1}`;
    if (!line) return;
    if (line.startsWith("## ")) {
      items.push({ question: line.slice(3).trim(), choices: [], ordered: false, line: firstLine + i + 1 });
      return;
    }
    const item = items.at(-1);
    if (!item) throw new DeckError(`${where}: expected a "## " question, got "${line.slice(0, 60)}"`);
    if (line.startsWith(">")) {
      item.explain = [item.explain, line.slice(1).trim()].filter(Boolean).join(" ");
      return;
    }
    const m = line.match(CHOICE);
    if (!m) throw new DeckError(`${where}: expected a choice ("- [ ] …", "- [x] …") or "> …", got "${line.slice(0, 60)}"`);
    const ordered = !m[1];
    if (item.choices.length && ordered !== item.ordered) throw new DeckError(`${where}: mixes "- " and "1. " choices (numbered keeps their order)`);
    item.ordered = ordered;
    const choice = m[3]!.trim();
    if (!choice) throw new DeckError(`${where}: empty choice`);
    if (item.choices.some((c) => c.text === choice)) throw new DeckError(`${where}: "${choice}" is twice in the choices`);
    item.choices.push({ text: choice, right: m[2] !== " " });
  });
  if (!items.length) throw new DeckError(`${id}: a quiz needs at least one "## " question`);
  for (const { question, choices, line } of items) {
    const where = `${id} line ${line} "${question.slice(0, 40)}"`;
    if (!question) throw new DeckError(`${where}: the question is empty`);
    if (!choices.some((c) => c.right)) throw new DeckError(`${where}: no right choice ("- [x] …")`);
    if (!choices.some((c) => !c.right)) throw new DeckError(`${where}: needs a wrong choice too ("- [ ] …")`);
    if (modes.includes("input"))
      for (const c of choices) if (c.right && (isSvg(c.text) || isImageUrl(c.text))) throw new DeckError(`${where}: a picture answer can't be typed (mode: input)`);
  }
  return {
    id,
    title: header.text("title") ?? id,
    kind: "quiz",
    items: items.map(({ line: _, ...item }) => item),
    modes: modes as AnswerType[],
    heading: "name",
    icon: header.text("icon"),
    quizzes: [],
    tagLabels: {},
    fields: {},
    cards: [],
  };
}

/** A deck file: its path under the decks folder ("history/carolingiens.md") and its text. */
export interface DeckFile {
  path: string;
  text: string;
}

/** Decks read from files, plus the errors of those that couldn't be read. */
export interface DeckSet {
  decks: Deck[];
  /** One message per broken deck, starting with its id. */
  errors: string[];
}

/**
 * Parse deck files (id = path without ".md"), sorted by title.
 * A broken deck is left out and reported, so one bad file doesn't hide the others.
 */
export function parseDecks(files: DeckFile[]): DeckSet {
  const decks: Deck[] = [];
  const errors: string[] = [];
  for (const f of files) {
    const id = f.path.replace(/\.md$/, "");
    try {
      decks.push(parseDeck(id, f.text));
    } catch (e) {
      errors.push(e instanceof DeckError ? e.message : `${id}: ${(e as Error).message}`);
    }
  }
  return { decks: decks.sort((a, b) => a.title.localeCompare(b.title)), errors };
}

