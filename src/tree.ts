import type { Deck } from "./deck.ts";

export interface TreeNode {
  name: string;
  /** Index in deck.cards; undefined for an ancestor that only appears as a parent (e.g. "Pépin de Herstal"). */
  card?: number;
  children: TreeNode[];
}

/**
 * Family tree from a deck's `tree: <name field> <parent field>` header.
 * Roots are cards without a parent, or parents that are not cards themselves.
 * Children keep deck order (chronological in dynasty decks).
 */
export function buildTree(deck: Deck): TreeNode[] {
  if (!deck.tree) return [];
  const { node, parent } = deck.tree;
  const nodes = new Map<string, TreeNode>();
  const get = (name: string) => nodes.get(name) ?? nodes.set(name, { name, children: [] }).get(name)!;

  // register parents first so an outside ancestor comes where its line starts (roots keep deck order)
  deck.cards.forEach((c, i) => {
    if (c[parent]) get(c[parent]);
    get(c[node]!).card = i;
  });
  const roots: TreeNode[] = [];
  const hasParent = new Set<string>();
  for (const c of deck.cards) {
    const p = c[parent];
    if (p && p !== c[node]) {
      get(p).children.push(get(c[node]!));
      hasParent.add(c[node]!);
    }
  }
  for (const [name, n] of nodes) if (!hasParent.has(name)) roots.push(n);

  // Members of a parent loop (A father of B, B father of A) are unreachable from the roots:
  // list them at top level, without children, so rendering never recurses forever.
  const seen = new Set<TreeNode>();
  const visit = (n: TreeNode) => {
    seen.add(n);
    n.children.forEach(visit);
  };
  roots.forEach(visit);
  for (const n of nodes.values()) if (!seen.has(n)) roots.push({ ...n, children: [] });
  return roots;
}
