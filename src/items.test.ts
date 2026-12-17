import { describe, expect, test } from "bun:test";
import { parseDeck, parseDecks } from "./deck.ts";
import { buildItemRound, isCorrect, isPicked } from "./quiz.ts";

const QUIZ = `---
title: Trivia
type: quiz
mode: [select, input]
---

## What is the capital of Australia?
- [ ] Sydney
- [x] Canberra
- [ ] Melbourne

> Built as a compromise
> between the two.

## Which of these are prime?
- [x] 2
- [ ] 9
- [X] 13

## Smallest first?
1. [ ] Ant
2. [x] Mouse
3. [ ] Horse
`;

/** Parse a quiz file whose body is `body`. */
const quiz = (body: string, header = "") => parseDeck("q", `---\ntitle: Q\ntype: quiz\n${header}---\n${body}`);

describe("quiz files (type: quiz)", () => {
  test("questions, right choices, order, explanation, modes", () => {
    const d = parseDeck("q", QUIZ);
    expect(d.kind).toBe("quiz");
    expect(d.modes).toEqual(["select", "input"]);
    expect(d.cards).toEqual([]);
    expect(d.items).toEqual([
      {
        question: "What is the capital of Australia?",
        choices: [
          { text: "Sydney", right: false },
          { text: "Canberra", right: true },
          { text: "Melbourne", right: false },
        ],
        ordered: false,
        explain: "Built as a compromise between the two.",
      },
      {
        question: "Which of these are prime?",
        choices: [
          { text: "2", right: true },
          { text: "9", right: false },
          { text: "13", right: true },
        ],
        ordered: false,
      },
      {
        question: "Smallest first?",
        choices: [
          { text: "Ant", right: false },
          { text: "Mouse", right: true },
          { text: "Horse", right: false },
        ],
        ordered: true,
      },
    ]);
  });

  test("mode: select by default; one word or a list", () => {
    expect(quiz("## A?\n- [x] a\n- [ ] b").modes).toEqual(["select"]);
    expect(quiz("## A?\n- [x] a\n- [ ] b", "mode: input\n").modes).toEqual(["input"]);
    expect(() => quiz("## A?\n- [x] a\n- [ ] b", "mode: guess\n")).toThrow(/mode must be select or input/);
  });

  test("decks of cards are kind cards; type other than quiz, or mode on a deck, are errors", () => {
    expect(parseDeck("t", "---\ntitle: T\nquestions: [{ from: [name], to: [b] }]\n---\n## 1\nb: x").kind).toBe("cards");
    expect(parseDeck("t", "---\ntitle: T\ntype: deck\nquestions: [{ from: [name], to: [b] }]\n---\n## 1\nb: x").kind).toBe("cards");
    expect(() => parseDeck("t", "---\ntitle: T\ntype: cards\n---\n")).toThrow(/type must be deck \(the default\) or quiz/);
    expect(() => parseDeck("t", "---\ntitle: T\nmode: input\nquestions: [{ from: [name], to: [b] }]\n---\n## 1\nb: x")).toThrow(/mode is for quiz files/);
    expect(() => quiz("## A?\n- [x] a\n- [ ] b", "questions: [{ from: [name], to: [b] }]\n")).toThrow(/"questions" is for decks of cards/);
  });

  test("errors: no right choice, no wrong one, mixed list styles, stray lines, duplicates", () => {
    expect(() => quiz("## A?\n- [ ] a\n- [ ] b")).toThrow(/no right choice/);
    expect(() => quiz("## A?\n- [x] a\n- [x] b")).toThrow(/needs a wrong choice/);
    expect(() => quiz("## A?\n- [x] a\n1. [ ] b")).toThrow(/mixes/);
    expect(() => quiz("## A?\n- [x] a\nb: c")).toThrow(/line 7: expected a choice/);
    expect(() => quiz("- [x] a")).toThrow(/expected a "## " question/);
    expect(() => quiz("## A?\n- [x] a\n- [ ] a")).toThrow(/twice/);
    expect(() => quiz("")).toThrow(/at least one/);
    expect(() => quiz("## A?\n- [x] <svg xmlns='http://www.w3.org/2000/svg'></svg>\n- [ ] b", "mode: [select, input]\n")).toThrow(/can't be typed/);
    expect(quiz("## A?\n- [x] <svg xmlns='http://www.w3.org/2000/svg'></svg>\n- [ ] b").items).toHaveLength(1);
  });

  test("a broken quiz file is reported like a deck", () => {
    const set = parseDecks([{ path: "a/q.md", text: "---\ntitle: Q\ntype: quiz\n---\n## A?\n- [ ] a\n- [ ] b" }]);
    expect(set.decks).toEqual([]);
    expect(set.errors[0]).toMatch(/^a\/q line 5 "A\?": no right choice/);
  });
});

describe("buildItemRound", () => {
  const d = parseDeck("q", QUIZ);

  test("picked: every question once, choices shuffled unless numbered, several right = answers", () => {
    const round = buildItemRound(d, "select");
    expect(round.map((q) => q.card).sort()).toEqual([0, 1, 2]);
    for (const q of round) {
      expect(q.ask).toEqual({ kind: "item", typed: false });
      expect([...q.choices].sort()).toEqual(d.items[q.card]!.choices.map((c) => c.text).sort());
    }
    expect(round.find((q) => q.card === 2)!.choices).toEqual(["Ant", "Mouse", "Horse"]);
    const capital = round.find((q) => q.card === 0)!;
    expect([capital.answer, capital.answers, capital.explain]).toEqual(["Canberra", undefined, "Built as a compromise between the two."]);
    const prime = round.find((q) => q.card === 1)!;
    expect(prime.answers).toEqual(["2", "13"]);
    expect(isPicked(prime, ["13", "2"])).toBe(true);
    expect(isPicked(prime, ["2"])).toBe(false);
    expect(isPicked(prime, ["2", "13", "9"])).toBe(false);
    expect(isPicked(capital, ["Canberra"])).toBe(true);
  });

  test("typed: no choices; several right = one to find, the others shown", () => {
    for (const [n, missing] of [[0, "2"], [0.99, "13"]] as const) {
      const prime = buildItemRound(d, "input", { items: [1], rand: () => n })[0]!;
      expect(prime.choices).toEqual([]);
      expect(prime.ask).toEqual({ kind: "item", typed: true });
      expect(prime.answer).toBe(missing);
      expect(prime.shown).toEqual(["2", "13"].filter((a) => a !== missing));
      expect(isCorrect(prime, ` ${missing} `)).toBe(true);
    }
    const capital = buildItemRound(d, "input", { items: [0] })[0]!;
    expect([capital.answer, capital.shown]).toEqual(["Canberra", undefined]);
    expect(isCorrect(capital, "canberra")).toBe(true);
  });

  test("size and given questions (the missed ones)", () => {
    expect(buildItemRound(d, "select", { size: 2 })).toHaveLength(2);
    expect(buildItemRound(d, "select", { items: [2, 0] }).map((q) => q.card).sort()).toEqual([0, 2]);
  });
});
