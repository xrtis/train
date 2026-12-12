import { describe, expect, test } from "bun:test";
import { DeckError, fieldName, fieldType, isHidden, isImageUrl, parseDeck, parseDecks, parseTags, isSvg } from "./deck.ts";
import { sortedBy, valuesInOrder } from "./fields.ts";
import { buildRound, isCorrect } from "./quiz.ts";
import { buildTree, type TreeNode } from "./tree.ts";
import { ancestors, folderOf, listFolder } from "./folders.ts";
import { layoutTimeline, parsePeriod, ticks } from "./timeline.ts";

const SAMPLE = `---
# a comment
title: Test
questions: [{ from: id, to: b }]
---

## 1
b: one

## 2
b: two
extra: ignored by quiz

## 3
b: three
`;

describe("parseDeck", () => {
  test("parses the YAML header and the cards; the heading is the card's id", () => {
    const d = parseDeck("t", SAMPLE);
    expect(d.title).toBe("Test");
    expect(d.quizzes).toEqual([{ kind: "recall", ask: "id", answer: "b" }]);
    expect(d.cards).toHaveLength(3);
    expect(d.cards[1]).toEqual({ id: "2", b: "two", extra: "ignored by quiz" });
  });

  test("icon: optional, shown on home", () => {
    expect(parseDeck("t", SAMPLE).icon).toBeUndefined();
    expect(parseDeck("t", SAMPLE.replace("title: Test", "title: Test\nicon: https://x/crown.png")).icon).toBe("https://x/crown.png");
  });

  test("questions: from, to, type select (default) or input, flow or block style; heading names the id", () => {
    expect(fieldName(parseDeck("t", SAMPLE), "id")).toBe("name");
    const d = parseDeck(
      "t",
      "---\nheading: nom\nquestions:\n  - { from: id, to: b }\n  - { from: b, to: id, type: select }\n  - from: id\n    to: c\n    type: input\n---\n## A\nb: 1\nc: 2",
    );
    expect(d.quizzes).toEqual([
      { kind: "recall", ask: "id", answer: "b" },
      { kind: "recall", ask: "b", answer: "id" },
      { kind: "type", ask: "id", answer: "c" },
    ]);
    expect([fieldName(d, "id"), fieldName(d, "b")]).toEqual(["nom", "b"]);
  });

  test("keeps colons inside values and headings", () => {
    const d = parseDeck("t", "---\nquestions: [{ from: id, to: b }]\n---\n## Pocahontas : Une légende indienne\nb: 10:30");
    expect(d.cards[0]).toEqual({ id: "Pocahontas : Une légende indienne", b: "10:30" });
  });

  test.each([
    ["no header", "## A\nb: 1"],
    ["unclosed header", "---\nquestions: [{ from: id, to: b }]\n## A\nb: 1"],
    ["invalid YAML", "---\nquestions: [{ from: id, to: b }\n---\n## A\nb: 1"],
    ["the old quiz: key", "---\nquiz: [[id, b]]\n---\n## A\nb: 1"],
    ["a question as text", "---\nquestions: [id -> b]\n---\n## A\nb: 1"],
    ["one question, not a list", "---\nquestions: { from: id, to: b }\n---\n## A\nb: 1"],
    ["a question without to", "---\nquestions: [{ from: id }]\n---\n## A\nb: 1"],
    ["a question with an unknown key", "---\nquestions: [{ from: id, to: b, ask: x }]\n---\n## A\nb: 1"],
    ["a question type other than select/input", "---\nquestions: [{ from: id, to: b, type: typed }]\n---\n## A\nb: 1"],
    ["tree as a list", "---\nquestions: [{ from: id, to: b }]\ntree: [id, b]\n---\n## A\nb: 1"],
    ["timeline without label", "---\nquestions: [{ from: id, to: b }]\ntimeline: { date: b }\n---\n## A\nb: 1"],
    ["unknown header key", "---\nquestions: [{ from: id, to: b }]\nquizz: b -> id\n---\n## A\nb: 1"],
    ["no quiz", "---\ntitle: x\n---\n## A\nb: 1"],
    ["missing field", "---\nquestions: [{ from: id, to: b }]\n---\n## A"],
    ["duplicate field", "---\nquestions: [{ from: id, to: b }]\n---\n## A\nb: 1\nb: 2"],
    ["id as a field line", "---\nquestions: [{ from: id, to: b }]\n---\n## A\nid: B\nb: 1"],
    ["two cards with one heading", "---\nquestions: [{ from: id, to: b }]\n---\n## A\nb: 1\n\n## A\nb: 2"],
    ["text before the first card", "---\nquestions: [{ from: id, to: b }]\n---\nb: 1\n## A\nb: 2"],
    ["not key/value", "---\nquestions: [{ from: id, to: b }]\n---\n## A\nhello"],
  ])("rejects %s", (_, text) => {
    expect(() => parseDeck("t", text)).toThrow(DeckError);
  });

  test("errors name the card and the file line", () => {
    expect(() => parseDeck("t", "---\nquestions: [{ from: id, to: b }]\n---\n\n## A\nb: 1\n\n## B")).toThrow('card "B" is missing field "b"');
    expect(() => parseDeck("t", "---\nquestions: [{ from: id, to: b }]\n---\n\n## A\nhello")).toThrow("t line 6:");
  });
});

describe("buildRound", () => {
  const deck = parseDeck("t", SAMPLE);
  const quiz = deck.quizzes[0]!;

  test("one question per card, answer always among distinct choices", () => {
    const round = buildRound(deck, quiz, { nChoices: 3 });
    expect(round.map((q) => q.prompt).sort()).toEqual(["1", "2", "3"]);
    for (const q of round) {
      expect(q.choices).toContain(q.answer);
      expect(new Set(q.choices).size).toBe(3);
    }
  });

  test("size and card subset; wrong choices still come from the whole deck", () => {
    expect(buildRound(deck, quiz, { size: 2 })).toHaveLength(2);
    const round = buildRound(deck, quiz, { cards: [0] });
    expect(round).toHaveLength(1);
    expect(round[0]!.choices).toHaveLength(3);
  });

  test("choice count follows nChoices, capped by the distinct values available", () => {
    expect(buildRound(deck, quiz, { nChoices: 2 })[0]!.choices).toHaveLength(2);
    expect(buildRound(deck, quiz, { nChoices: 10 })[0]!.choices).toHaveLength(3); // only 3 cards
  });
});

const WHICH = `---
questions:
  - { from: has, to: id }
tags:
  star: has a star
fields:
  has: tags
---
## A
has: star, moon

## B
has: star?

## C

## D
has: moon
`;

describe("which questions", () => {
  const deck = parseDeck("w", WHICH);
  const quiz = deck.quizzes[0]!;

  test("a question from a tags field asks which card has a tag; tags: words the tags", () => {
    expect(quiz).toEqual({ kind: "which", show: "id", tags: "has" });
    expect(deck.tagLabels).toEqual({ star: "has a star" });
  });

  test("parseTags splits sure and unsure tags", () => {
    expect(parseTags("star, cross? ,moon")).toEqual({ yes: ["star", "moon"], maybe: ["cross"] });
    expect(parseTags(undefined)).toEqual({ yes: [], maybe: [] });
  });

  test("only cards with a sure tag are asked; unsure cards are never wrong choices", () => {
    for (let n = 0; n < 50; n++) {
      const round = buildRound(deck, quiz);
      expect(round.map((q) => q.answer).sort()).toEqual(["A", "D"]);
      for (const q of round) {
        if (q.prompt === "has a star") expect(q.choices.sort()).toEqual(["A", "C", "D"]); // B is "star?"
        if (q.prompt === "has moon") expect(q.choices.filter((c) => c !== q.answer).sort()).toEqual(["B", "C"]);
      }
    }
  });
});

test("inline svg values", () => {
  const d = parseDeck("s", '---\nquestions: [{ from: image, to: id }]\n---\n## X\nimage: <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 2 2"><circle cx="1" cy="1" r="1"/></svg>');
  expect(isSvg(d.cards[0]!.image!)).toBe(true);
});

describe("typed answers", () => {
  const deck = parseDeck("t", `---
questions: [{ from: id, to: word, type: input }]
---
## A
word: Alfa

## X
word: X-ray
`);

  test("parses type lines; questions have no choices", () => {
    expect(deck.quizzes).toEqual([{ kind: "type", ask: "id", answer: "word" }]);
    const round = buildRound(deck, deck.quizzes[0]!);
    expect(round).toHaveLength(2);
    for (const q of round) expect(q.choices).toEqual([]);
  });

  test("accepts the answer, ignoring case, spaces, punctuation and accents", () => {
    const [a] = buildRound(deck, deck.quizzes[0]!, { cards: [0] });
    const [x] = buildRound(deck, deck.quizzes[0]!, { cards: [1] });
    for (const typed of ["Alfa", " alfa ", "ALFA", "álfa"]) expect(isCorrect(a!, typed)).toBe(true);
    for (const typed of ["alf", "alpha", "bravo", ""]) expect(isCorrect(a!, typed)).toBe(false);
    const amp = { ...a!, answer: "Trinidad & Tobago" };
    for (const typed of ["Trinidad and Tobago", "trinidad&tobago", "Trinidad & Tobago"]) expect(isCorrect(amp, typed)).toBe(true);
    expect(isCorrect(amp, "Trinidad Tobago")).toBe(false);
    for (const typed of ["xray", "X ray", "x-ray"]) expect(isCorrect(x!, typed)).toBe(true);
  });
});

describe("family tree", () => {
  const names = (ns: TreeNode[]): unknown[] => ns.map((n) => (n.children.length ? [n.name, names(n.children)] : n.name));

  test("links cards by parent field; outside ancestors become roots; deck order kept", () => {
    const deck = parseDeck("t", `---
questions: [{ from: id, to: père }]
tree: { node: id, parent: père }
---
## B
père: A

## D
père: B

## C
père: B

## E
père: Z
`);
    expect(deck.tree).toEqual({ node: "id", parent: "père" });
    const roots = buildTree(deck);
    expect(names(roots)).toEqual([["A", [["B", ["D", "C"]]]], ["Z", ["E"]]]);
    expect(roots[0]!.card).toBeUndefined(); // A is not a card
    expect(roots[0]!.children[0]!.card).toBe(0);
  });

  test("a parent loop does not hang and still lists everyone", () => {
    const deck = parseDeck("t", `---
questions: [{ from: id, to: père }]
tree: { node: id, parent: père }
---
## A
père: B

## B
père: A
`);
    expect(names(buildTree(deck)).sort()).toEqual(["A", "B"]);
  });
});

describe("timeline", () => {
  test("parsePeriod: periods, single years, BC, junk", () => {
    expect(parsePeriod("768–814")).toEqual({ start: 768, end: 814 });
    expect(parsePeriod("768 - 814")).toEqual({ start: 768, end: 814 });
    expect(parsePeriod("800")).toEqual({ start: 800, end: 800 });
    expect(parsePeriod("-221–-206")).toEqual({ start: -221, end: -206 });
    for (const bad of ["", "c. 800", "814–768", "Late Cretaceous", undefined]) expect(parsePeriod(bad)).toBeNull();
  });

  const deck = parseDeck("t", `---
questions: [{ from: id, to: règne }]
timeline: { date: règne, label: id, group: royaume }
---
## A
règne: 800–850
royaume: X

## B
règne: 840–860
royaume: X

## C
règne: 850–870
royaume: X

## D
règne: 900
royaume: Y
`);

  test("lanes by group in order of appearance; one row per card, by start date", () => {
    const t = layoutTimeline(deck)!;
    expect([t.start, t.end]).toEqual([800, 900]);
    expect(t.lanes.map((l) => [l.name, l.bars.map((b) => b.label)])).toEqual([["X", ["A", "B", "C"]], ["Y", ["D"]]]);
  });

  test("rejects a card whose date is not a period", () => {
    expect(() => parseDeck("t", "---\nquestions: [{ from: id, to: b }]\ntimeline: { date: b, label: id }\n---\n## x\nb: around 800\n")).toThrow(DeckError);
  });

  test("ticks: round steps across the span", () => {
    expect(ticks({ start: 718, end: 987 })).toEqual([750, 800, 850, 900, 950]);
    expect(ticks({ start: -250, end: 250 }, 5)).toEqual([-200, -100, 0, 100, 200]);
  });
});

describe("folders", () => {
  const ids = ["flags", "history/carolingiens", "history/france/capetiens", "codes/morse", "codes/nato"].map((id) => ({ id }));

  test("top level: sub-folders (with deck counts at any depth) then own decks", () => {
    const { folders, decks } = listFolder(ids, "");
    expect(folders).toEqual([
      { path: "codes", name: "codes", decks: 2 },
      { path: "history", name: "history", decks: 2 },
    ]);
    expect(decks.map((d) => d.id)).toEqual(["flags"]);
  });

  test("nested folder", () => {
    const { folders, decks } = listFolder(ids, "history");
    expect(folders).toEqual([{ path: "history/france", name: "france", decks: 1 }]);
    expect(decks.map((d) => d.id)).toEqual(["history/carolingiens"]);
    expect(listFolder(ids, "histo").decks).toEqual([]); // a prefix of a name is not a folder
  });

  test("paths", () => {
    expect(folderOf("history/france/capetiens")).toBe("history/france");
    expect(folderOf("flags")).toBe("");
    expect(ancestors("history/france/x")).toEqual(["history", "history/france"]);
    expect(ancestors("")).toEqual([]);
  });
});

describe("field types", () => {
  const deck = (fields: string, cards: string) => parseDeck("t", `---\nquestions: [{ from: id, to: year }]\nfields: {${fields}}\n---\n${cards}`);
  const CARDS = "## B\nyear: 1900\nzone: north\n\n## A\nyear: 1800\nzone: south\n\n## c\nyear: 1850\nzone: north";

  test("declared types and hidden; undeclared fields are text", () => {
    const d = deck("year: number, zone: category, ref: hidden", CARDS);
    expect(fieldType(d, "year")).toBe("number");
    expect(fieldType(d, "zone")).toBe("category");
    expect(fieldType(d, "id")).toBe("text");
    expect(fieldType(d, "ref")).toBe("text");
    expect(isHidden(d, "ref")).toBe(true);
  });

  test("the timeline date is a period; a contradicting declaration is an error; tags questions can't be typed", () => {
    const d = parseDeck("t", "---\nquestions: [{ from: id, to: has }]\ntimeline: { date: when, label: id }\n---\n## A\nhas: x\nwhen: 800");
    expect(fieldType(d, "has")).toBe("text"); // not declared tags: an ordinary question
    expect(d.quizzes[0]!.kind).toBe("recall");
    expect(fieldType(d, "when")).toBe("period");
    expect(() => parseDeck("t", "---\nquestions: [{ from: id, to: when }]\ntimeline: { date: when, label: id }\nfields: {when: number}\n---\n## A\nwhen: 800")).toThrow(/must be period/);
    expect(() => parseDeck("t", "---\nquestions: [{ from: has, to: id, type: input }]\nfields: {has: tags}\n---\n## A\nhas: x")).toThrow(/can't be typed/);
  });

  test("bad declarations and values are rejected when the deck loads", () => {
    expect(() => deck("year: date", CARDS)).toThrow(/type one of/);
    expect(() => deck("year: ''", CARDS)).toThrow(/type one of/);
    expect(() => parseDeck("t", "---\nquestions: [{ from: id, to: year }]\nfields:\n  year: number\n  year: text\n---\n## A\nyear: 1")).toThrow(/"year" appears twice/);
    expect(() => parseDeck("t", "---\nquestions: [{ from: id, to: year }]\nquestions: [{ from: year, to: id }]\n---\n## A\nyear: 1")).toThrow(/"questions" appears twice/);
    // keys repeat across block-style list items, that's fine
    expect(parseDeck("t", "---\nquestions:\n  - from: id\n    to: year\n  - from: year\n    to: id\n---\n## A\nyear: 1").quizzes).toHaveLength(2);
    expect(() => parseDeck("t", "---\nquestions:\n  - from: id\n    to: year\n    to: id\n---\n## A\nyear: 1")).toThrow(/"to" appears twice/);
    // the same name in two different maps is fine
    expect(parseDeck("t", "---\nquestions: [{ from: has, to: id }]\ntags:\n  x: has an x\nfields:\n  has: tags\n  x: number\n---\n## A\nhas: x\nx: 1").fields.x!.type).toBe("number");
    expect(() => deck("year: hidden", CARDS)).toThrow(/can't be quizzed/);
    expect(() => deck("zone: number", CARDS)).toThrow(/card "B": zone "north" is not a number/);
    expect(() => deck("year: period", "## A\nyear: around 800")).toThrow(/not a year/);
    expect(() => deck("pic: svg", "## A\nyear: 1\npic: cat.png")).toThrow(/not a single-line <svg>/);
    expect(() => deck("pic: image", "## A\nyear: 1\npic: cat.png")).toThrow(/not an https:\/\/ link/);
    expect(() => deck("pic: image", "## A\nyear: 1\npic: http://upload.wikimedia.org/a/cat.png")).toThrow(/not an https:\/\/ link/);
    expect(deck("pic: image", "## A\nyear: 1\npic: https://upload.wikimedia.org/a/cat.JPG").cards[0]!.pic).toBe("https://upload.wikimedia.org/a/cat.JPG");
  });

  test("sorting: numbers, periods by start, categories in deck order, text alphabetical; missing last", () => {
    const cards: Record<string, string>[] = [
      { name: "b", n: "10", p: "800–850", z: "north" },
      { name: "A", n: "9", p: "768–814", z: "south" },
      { name: "c", p: "800–820", z: "north" },
    ];
    expect(sortedBy(cards, "n", "number")).toEqual([1, 0, 2]);
    expect(sortedBy(cards, "p", "period")).toEqual([1, 2, 0]);
    expect(sortedBy(cards, "z", "category")).toEqual([0, 2, 1]);
    expect(sortedBy(cards, "name", "text")).toEqual([1, 0, 2]);
    expect(valuesInOrder(cards, "z")).toEqual(["north", "south"]);
  });
});

describe("Ma dates (millions of years ago)", () => {
  test("parse oldest first into negative numbers, decimals allowed", async () => {
    const { parsePeriod, formatYear } = await import("./timeline.ts");
    expect(parsePeriod("251.9–247 Ma")).toEqual({ start: -251.9, end: -247, unit: "Ma" });
    expect(parsePeriod("66 Ma")).toEqual({ start: -66, end: -66, unit: "Ma" });
    expect(parsePeriod("247–251.9 Ma")).toBeNull(); // younger first
    expect(parsePeriod("768.5–814")).toBeNull(); // calendar years are whole
    expect(formatYear(-251.9, "Ma")).toBe("251.9 Ma");
    expect(formatYear(-221)).toBe("221 BC");
  });

  test("periods as text", async () => {
    const { formatSpan } = await import("./timeline.ts");
    expect(formatSpan({ start: 768, end: 814 })).toBe("768–814");
    expect(formatSpan({ start: 800, end: 800 })).toBe("800");
    expect(formatSpan({ start: -221, end: -206 })).toBe("221–206 BC");
    expect(formatSpan({ start: -1, end: 14 })).toBe("1 BC–14");
    expect(formatSpan({ start: -251.9, end: -247, unit: "Ma" })).toBe("251.9–247 Ma");
  });

  test("a period field can't mix years and Ma", () => {
    expect(() => parseDeck("t", "---\nquestions: [{ from: id, to: when }]\ntimeline: { date: when, label: id }\n---\n## A\nwhen: 66 Ma\n\n## B\nwhen: 800")).toThrow(/mixes years and "Ma"/);
  });
});

describe("parseDecks (browser and server)", () => {
  test("a broken deck is reported, the others load; ids are paths without .md", () => {
    const ok = "---\ntitle: Zed\nquestions: [{ from: id, to: b }]\n---\n## A\nb: 1";
    const { decks, errors } = parseDecks([
      { path: "x/ok.md", text: ok },
      { path: "x/bad.md", text: "no header" },
      { path: "a.md", text: ok.replace("Zed", "Alpha") },
    ]);
    expect(decks.map((d) => d.id)).toEqual(["a", "x/ok"]); // sorted by title
    expect(errors).toHaveLength(1);
    expect(errors[0]).toStartWith("x/bad");
  });
});
