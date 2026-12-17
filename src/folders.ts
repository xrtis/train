// Decks can live in sub-folders of decks/. A deck's id is its path without ".md"
// ("history/carolingiens"); its folder is the part before the last "/" ("" = top level).

export interface Folder {
  path: string; // "history/france"
  name: string; // "france"
  decks: number; // decks of cards inside, at any depth
  quizzes: number; // quiz files inside, at any depth
}

export const folderOf = (id: string) => id.slice(0, Math.max(0, id.lastIndexOf("/")));
export const folderName = (path: string) => path.slice(path.lastIndexOf("/") + 1);

/** Parent folders of a path, outermost first: "a/b/c" → ["a", "a/b"]. */
export const ancestors = (path: string) =>
  path ? path.split("/").slice(0, -1).map((_, i, parts) => parts.slice(0, i + 1).join("/")) : [];

/** What a folder shows: its direct sub-folders (by name) and its own decks (in given order). */
export function listFolder<D extends { id: string; kind?: "cards" | "quiz" }>(decks: D[], folder: string): { folders: Folder[]; decks: D[] } {
  const prefix = folder ? `${folder}/` : "";
  const folders = new Map<string, Folder>();
  const own: D[] = [];
  for (const deck of decks) {
    if (!deck.id.startsWith(prefix)) continue;
    const rest = deck.id.slice(prefix.length);
    const slash = rest.indexOf("/");
    if (slash < 0) {
      own.push(deck);
      continue;
    }
    const path = prefix + rest.slice(0, slash);
    const f = folders.get(path) ?? { path, name: folderName(path), decks: 0, quizzes: 0 };
    if (deck.kind === "quiz") f.quizzes++;
    else f.decks++;
    folders.set(path, f);
  }
  return { folders: [...folders.values()].sort((a, b) => a.name.localeCompare(b.name)), decks: own };
}
