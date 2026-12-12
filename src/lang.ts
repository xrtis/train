// Languages: a deck field named by a language code ("fr", "ko", "pt-BR") holds text in that language,
// shown by the language's own name ("Français", "한국어") and read aloud on request.

/** Two letters, maybe a region: "fr", "pt-BR" (not "sin" or "cos": three letters are field names). */
const CODE = /^[a-z]{2}(?:-[A-Z]{2})?$/;

let known: Intl.DisplayNames | undefined;
const names = new Map<string, string>();

/** The language code a field name is, if it is one the browser knows; else undefined. */
export function languageOf(field: string): string | undefined {
  if (!CODE.test(field)) return undefined;
  try {
    known ??= new Intl.DisplayNames(["en"], { type: "language", fallback: "none" });
    return known.of(field) ? field : undefined;
  } catch {
    return undefined;
  }
}

/** A language by its own name, capitalised: "fr" → "Français", "ko" → "한국어", "en" → "English". */
export function languageName(code: string): string {
  let name = names.get(code);
  if (!name) {
    try {
      name = new Intl.DisplayNames([code], { type: "language" }).of(code) ?? code;
    } catch {
      name = code;
    }
    name = name.charAt(0).toLocaleUpperCase(code) + name.slice(1);
    names.set(code, name);
  }
  return name;
}
