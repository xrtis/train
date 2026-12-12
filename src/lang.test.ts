import { expect, test } from "bun:test";
import { fieldLang, fieldName, parseDeck } from "./deck.ts";
import { languageName, languageOf } from "./lang.ts";

test("a field named by a language code is in that language; other names aren't", () => {
  expect(["en", "fr", "ko", "ru", "eo", "pt-BR"].map(languageOf)).toEqual(["en", "fr", "ko", "ru", "eo", "pt-BR"]);
  // made-up codes, three letters (trigonometry's sin, cos, tan), other shapes
  for (const f of ["zz", "qq", "sin", "cos", "tan", "FR", "fr-br", "français", "n°", "name"]) expect([f, languageOf(f)]).toEqual([f, undefined]);
});

test("languages go by their own names, capitalised", () => {
  expect(["en", "fr", "es", "de", "ko", "ru", "eo"].map(languageName)).toEqual(["English", "Français", "Español", "Deutsch", "한국어", "Русский", "Esperanto"]);
});

test("a deck's language fields, the heading too, show by their language names", () => {
  const d = parseDeck("t", "---\nheading: en\nquestions: [{ from: [en, fr], to: [en, fr] }]\n---\n## Hello\nfr: Bonjour\ntheme: greetings");
  expect([fieldLang(d, "id"), fieldLang(d, "fr"), fieldLang(d, "theme")]).toEqual(["en", "fr", undefined]);
  expect([fieldName(d, "id"), fieldName(d, "fr"), fieldName(d, "theme")]).toEqual(["English", "Français", "theme"]);
});
