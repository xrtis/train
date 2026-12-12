import { describe, expect, test } from "bun:test";
import { HOME, parentOf, parseHash, toHash, type Route } from "./routes.ts";

const decks = new Set(["history/dynasties/carolingiens", "codes/morse", "top", "cinéma/disney"]);
const isDeck = (id: string) => decks.has(id);

describe("routes", () => {
  test("every screen round-trips through its URL", () => {
    const routes: Route[] = [
      HOME,
      { page: "home", folder: "history/dynasties" },
      { page: "deck", deck: "history/dynasties/carolingiens" },
      { page: "browse", deck: "codes/morse" },
      { page: "tree", deck: "top" },
      { page: "timeline", deck: "history/dynasties/carolingiens" },
      { page: "quiz", deck: "codes/morse", quiz: 2 },
      { page: "settings" },
      { page: "deck", deck: "cinéma/disney" },
    ];
    for (const r of routes) expect(parseHash(toHash(r), isDeck)).toEqual(r);
    expect(toHash({ page: "quiz", deck: "codes/morse", quiz: 2 })).toBe("#/codes/morse/quiz/2");
    expect(toHash({ page: "deck", deck: "cinéma/disney" })).toBe("#/cin%C3%A9ma/disney");
  });

  test("odd URLs: empty, unknown deck view, bad escapes", () => {
    expect(parseHash("", isDeck)).toEqual(HOME);
    expect(parseHash("#", isDeck)).toEqual(HOME);
    expect(parseHash("#/codes/morse/nope", isDeck)).toEqual({ page: "deck", deck: "codes/morse" });
    expect(parseHash("#/codes/morse/quiz/x", isDeck)).toEqual({ page: "deck", deck: "codes/morse" });
    expect(parseHash("#/%E0%A4%A", isDeck)).toEqual(HOME);
  });

  test("parents: view → deck → its folder → up to home", () => {
    expect(parentOf({ page: "quiz", deck: "codes/morse", quiz: 0 })).toEqual({ page: "deck", deck: "codes/morse" });
    expect(parentOf({ page: "deck", deck: "history/dynasties/carolingiens" })).toEqual({ page: "home", folder: "history/dynasties" });
    expect(parentOf({ page: "home", folder: "history/dynasties" })).toEqual({ page: "home", folder: "history" });
    expect(parentOf({ page: "home", folder: "history" })).toEqual(HOME);
    expect(parentOf({ page: "settings" })).toEqual(HOME);
  });
});
