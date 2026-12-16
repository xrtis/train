import { describe, expect, test } from "bun:test";
import { askOf, parseDeck } from "./deck.ts";
import { buildRound } from "./quiz.ts";
import { ALL, describeSlice, groupedCount, groupFields, groupsOf, parseSlice, sliceCards, sliceOptions, sortFields, stretch } from "./slice.ts";

const FILMS = parseDeck(
  "films",
  `---
questions: [{ from: [name], to: [year] }]
fields:
  era: category
  studio: category
---
## Pinocchio
era: Golden
studio: Disney
year: 1940
## Bambi
era: Golden
studio: Disney
year: 1942
## Aladdin
era: Renaissance
studio: Disney
year: 1992
## Toy Story
era: Renaissance
studio: Pixar
year: 1995
## Mulan
era: Renaissance
studio: Disney
year: 1998
## Encanto
era: Revival
studio: Disney
year: 2021
`,
);

const DINOS = parseDeck(
  "dinos",
  `---
questions: [{ from: [name], to: [period] }]
fields:
  period: category
  has: tags
---
## Triceratops
period: Cretaceous
has: horns, frill
## Styracosaurus
period: Cretaceous
has: horns, frill, spikes
## Stegosaurus
period: Jurassic
has: plates, spikes
## Ceratosaurus
period: Jurassic
has: horns?
`,
);

describe("slices", () => {
  test("tags are groups too: most common first; a card needs every checked tag; unsure doesn't count", () => {
    expect(groupFields(DINOS)).toEqual(["period", "has"]);
    expect(groupsOf(DINOS, "has")).toEqual([["horns", 2], ["frill", 2], ["spikes", 2], ["plates", 1]].sort((a, b) => (b[1] as number) - (a[1] as number) || String(a[0]).localeCompare(String(b[0]))) as [string, number][]);
    expect(sliceCards(DINOS, { groups: { has: ["horns"] } })).toEqual([0, 1]);
    expect(sliceCards(DINOS, { groups: { has: ["horns", "spikes"] } })).toEqual([1]);
    expect(sliceCards(DINOS, { groups: { period: ["Jurassic"], has: ["spikes"] } })).toEqual([2]);
  });

  test("the stretch: n cards from a start; none: all the rest; a start past the end falls back to the last step", () => {
    expect(stretch(65, { groups: {} })).toEqual({ start: 0, end: 65 });
    expect(stretch(65, { groups: {}, n: 10 })).toEqual({ start: 0, end: 10 });
    expect(stretch(65, { groups: {}, n: 10, start: 10 })).toEqual({ start: 10, end: 20 });
    expect(stretch(65, { groups: {}, start: 60 })).toEqual({ start: 60, end: 65 });
    expect(stretch(65, { groups: {}, n: 10, start: 60 })).toEqual({ start: 60, end: 65 });
    expect(stretch(12, { groups: {}, n: 5, start: 40 })).toEqual({ start: 10, end: 12 });
    expect(stretch(10, { groups: {}, start: 40 })).toEqual({ start: 5, end: 10 });
  });

  test("cards from a start: sliced, counted as one option, described", () => {
    expect(sliceCards(FILMS, { groups: {}, n: 2, start: 5 })).toEqual([5]);
    expect(sliceCards(FILMS, { groups: {}, start: 5 })).toEqual([5]);
    expect(sliceOptions(FILMS, { groups: {}, n: 2, start: 5 })).toBe(1);
    expect(describeSlice(FILMS, { groups: {}, start: 5 })).toBe("Card 6");
    expect(describeSlice(FILMS, { groups: {}, sort: "id", n: 5, start: 5 })).toBe("Card 6 by name");
    expect(parseSlice({ groups: {}, n: 5, start: 5 })).toEqual({ groups: {}, n: 5, start: 5 });
    expect(parseSlice({ groups: {}, start: 0 })).toEqual({ groups: {} });
  });

  test("groups: category fields, values in deck order with counts", () => {
    expect(groupFields(FILMS)).toEqual(["era", "studio"]);
    expect(groupsOf(FILMS, "era")).toEqual([["Golden", 2], ["Renaissance", 3], ["Revival", 1]]);
  });

  test("cards of a slice", () => {
    expect(sliceCards(FILMS, ALL)).toEqual([0, 1, 2, 3, 4, 5]);
    expect(sliceCards(FILMS, { groups: {}, n: 2 })).toEqual([0, 1]);
    expect(sliceCards(FILMS, { groups: {}, n: 50 })).toEqual([0, 1, 2, 3, 4, 5]);
    // any checked value of a field, every field with checks
    expect(sliceCards(FILMS, { groups: { era: ["Golden", "Revival"] } })).toEqual([0, 1, 5]);
    expect(sliceCards(FILMS, { groups: { era: ["Renaissance"], studio: ["Pixar"] } })).toEqual([3]);
  });

  test("first N of the checked groups", () => {
    const s = { groups: { era: ["Renaissance", "Revival"] }, n: 2 };
    expect(groupedCount(FILMS, s)).toBe(4);
    expect(sliceCards(FILMS, s)).toEqual([2, 3]);
    expect(describeSlice(FILMS, s)).toBe("First 2 · Renaissance, Revival");
    expect(sliceOptions(FILMS, s)).toBe(3);
    // n at or over what the groups leave: all of them
    expect(sliceCards(FILMS, { ...s, n: 4 })).toEqual([2, 3, 4, 5]);
    expect(describeSlice(FILMS, { ...s, n: 4 })).toBe("Renaissance, Revival");
    expect(sliceOptions(FILMS, { ...s, n: 9 })).toBe(2);
    expect(sliceOptions(FILMS, ALL)).toBe(0);
    expect(sliceOptions(FILMS, { groups: {}, n: 3 })).toBe(1);
  });

  test("an order: by a field, before first N; counted and described", () => {
    const old = { groups: {}, sort: "year" };
    expect(sliceCards(FILMS, { ...old, n: 2 })).toEqual([0, 1]);
    const newest = sliceCards(FILMS, { groups: { era: ["Renaissance", "Revival"] }, sort: "id", n: 2 });
    expect(newest).toEqual([2, 5]); // Aladdin, Encanto: by title
    expect(describeSlice(FILMS, { ...old, n: 2 })).toBe("First 2 by year");
    expect(describeSlice(FILMS, old)).toBe("By year");
    expect(describeSlice(FILMS, { groups: { era: ["Golden"] }, sort: "year" })).toBe("By year · Golden");
    expect(describeSlice(FILMS, { groups: { era: ["Renaissance"] }, sort: "id", n: 1 })).toBe("First 1 by name · Renaissance");
    expect(sliceOptions(FILMS, old)).toBe(1);
    expect(sliceOptions(FILMS, { groups: {}, sort: "gone" })).toBe(0);
    expect(sortFields(FILMS)).toEqual(["id", "era", "studio", "year"]);
  });

  test("stored slices, including the older shape", () => {
    expect(parseSlice({ mode: "all" })).toEqual({ groups: {} });
    expect(parseSlice({ mode: "first", n: 10 })).toEqual({ groups: {}, n: 10 });
    expect(parseSlice({ mode: "groups", groups: { era: ["Golden"] } })).toEqual({ groups: { era: ["Golden"] } });
    expect(parseSlice(undefined)).toEqual({ groups: {} });
    expect(parseSlice({ groups: {}, sort: "year", n: 5 })).toEqual({ groups: {}, sort: "year", n: 5 });
  });

  test("a slice that selects nothing (groups gone, or none checked) is the whole deck", () => {
    expect(sliceCards(FILMS, { groups: {} })).toHaveLength(6);
    expect(sliceCards(FILMS, { groups: { era: ["Silver"] } })).toHaveLength(6);
    expect(sliceCards(FILMS, { groups: { era: ["Golden"], studio: ["Pixar"] } })).toHaveLength(6);
    expect(describeSlice(FILMS, { groups: { era: ["Silver"] } })).toBe("All 6 cards");
  });

  test("described in a few words", () => {
    expect(describeSlice(FILMS, ALL)).toBe("All 6 cards");
    expect(describeSlice(FILMS, { groups: {}, n: 5 })).toBe("First 5 cards");
    expect(describeSlice(FILMS, { groups: {}, n: 6 })).toBe("All 6 cards");
    expect(describeSlice(FILMS, { groups: { era: ["Golden"] }, n: 1 })).toBe("First 1 · Golden");
    expect(describeSlice(FILMS, { groups: { era: ["Golden", "Revival"] } })).toBe("Golden, Revival");
    expect(describeSlice(FILMS, { groups: { era: ["Golden", "Renaissance"], studio: ["Disney", "Pixar"] } })).toBe("Golden, Renaissance +2");
  });

  test("wrong choices come from the slice first, then from the rest of the deck", () => {
    const quiz = askOf(FILMS, FILMS.quizzes[0]!.from[0]!, FILMS.quizzes[0]!.to[0]!, "select");
    const golden = sliceCards(FILMS, { groups: { era: ["Golden"] } });
    for (let n = 0; n < 30; n++) {
      // 2 cards in the slice, 4 choices: the other slice card's year, then 2 from the rest
      for (const q of buildRound(FILMS, quiz, { cards: golden, pool: golden, nChoices: 4 })) {
        expect(q.choices).toHaveLength(4);
        expect(q.choices).toContain(q.answer === "1940" ? "1942" : "1940");
      }
      // enough in the slice: only slice values
      const renaissance = sliceCards(FILMS, { groups: { era: ["Renaissance"] } });
      for (const q of buildRound(FILMS, quiz, { cards: renaissance, pool: renaissance, nChoices: 3 }))
        expect(q.choices.sort()).toEqual(["1992", "1995", "1998"]);
    }
  });
});
