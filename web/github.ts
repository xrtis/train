// Decks from a (private) GitHub repository, kept on the device so the app works offline.
//
// Read-only: a public repo needs nothing; a private one a fine-grained personal access token (one
// repo, Contents: read-only) that stays in this browser's storage. A sync lists the repo in one request (git tree) and only
// downloads the files whose content changed since the last sync (blob sha).
import type { DeckFile } from "../src/deck.ts";

export interface GitHubSource {
  /** "owner/name" */
  repo: string;
  /** "" = the repo's default branch */
  branch: string;
  /** Folder holding the decks, "" = the whole repo */
  folder: string;
  /** "" = none: a public repo (GitHub allows 60 requests an hour without one) */
  token: string;
}

export class SyncError extends Error {}

const SOURCE_KEY = "brain.github";
const SYNC_KEY = "brain.github.sync";

export function getSource(): GitHubSource | null {
  try {
    return JSON.parse(localStorage.getItem(SOURCE_KEY) ?? "null");
  } catch {
    return null;
  }
}

/** When the decks on this device were last synced (ms), or null. */
export function lastSync(): number | null {
  try {
    return JSON.parse(localStorage.getItem(SYNC_KEY) ?? "null")?.at ?? null;
  } catch {
    return null;
  }
}

const cleanFolder = (f: string) => f.trim().replace(/^\/+|\/+$/g, "");
/** Which repo and folder the cached files come from: changing either drops the cache. */
const cacheKey = (s: GitHubSource) => `${s.repo.trim().toLowerCase()}#${s.branch.trim()}#${cleanFolder(s.folder)}`;

// --- cache: one IndexedDB store of { path, sha, text } ------------------------------------------
interface CachedFile extends DeckFile {
  sha: string;
}

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open("brain", 1);
    req.onupgradeneeded = () => req.result.createObjectStore("files", { keyPath: "path" });
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

async function readCache(): Promise<CachedFile[]> {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const req = db.transaction("files").objectStore("files").getAll();
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

async function writeCache(files: CachedFile[]): Promise<void> {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction("files", "readwrite");
    const store = tx.objectStore("files");
    store.clear();
    for (const f of files) store.put(f);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

/** The deck files from the last sync (works offline). */
export async function cachedFiles(): Promise<DeckFile[]> {
  return (await readCache()).map(({ path, text }) => ({ path, text }));
}

/** Drop the token, the settings and the downloaded decks. */
export async function forget(): Promise<void> {
  localStorage.removeItem(SOURCE_KEY);
  localStorage.removeItem(SYNC_KEY);
  await writeCache([]);
}

// --- GitHub REST API ------------------------------------------------------------------------------
async function api(src: GitHubSource, path: string, accept = "application/vnd.github+json"): Promise<Response> {
  let res: Response;
  try {
    const token = src.token.trim();
    res = await fetch(`https://api.github.com${path}`, {
      headers: { Accept: accept, ...(token && { Authorization: `Bearer ${token}` }), "X-GitHub-Api-Version": "2022-11-28" },
      cache: "no-store",
    });
  } catch {
    throw new SyncError("Can't reach GitHub (offline?).");
  }
  if (res.ok) return res;
  if (res.status === 401) throw new SyncError("GitHub rejected the token: expired, revoked or mistyped?");
  if (res.status === 404) {
    const why = src.token.trim() ? "or the token can't see this repo" : "or a private repo (it needs a token)";
    throw new SyncError(`GitHub found no "${src.repo}"${src.branch ? ` branch "${src.branch}"` : ""}: wrong name, ${why}.`);
  }
  // without a token GitHub allows 60 requests an hour
  if ((res.status === 403 || res.status === 429) && res.headers.get("x-ratelimit-remaining") === "0")
    throw new SyncError(`GitHub's limit of requests is reached${src.token.trim() ? "" : " (60 an hour without a token)"}: try again later${src.token.trim() ? "" : ", or add a token"}.`);
  const detail = await res.json().then((j) => j?.message as string, () => "");
  throw new SyncError(`GitHub refused (${res.status})${detail ? `: ${detail}` : ""}.`);
}

/** Run `fn` over items, a few at a time. */
async function pool<T, R>(items: T[], size: number, fn: (item: T) => Promise<R>): Promise<R[]> {
  const out: R[] = [];
  let next = 0;
  const worker = async () => {
    while (next < items.length) {
      const i = next++;
      out[i] = await fn(items[i]!);
    }
  };
  await Promise.all(Array.from({ length: Math.min(size, items.length) }, worker));
  return out;
}

/**
 * Bring the device's copy of the decks up to date with the repo. Every .md file under the folder
 * is a deck, except README.md files. Saves the source and the files only if the whole sync worked.
 * Returns all deck files and how many were added, changed or removed.
 */
export async function sync(src: GitHubSource): Promise<{ files: DeckFile[]; changed: number }> {
  const repo = src.repo.trim();
  if (!/^[\w.-]+\/[\w.-]+$/.test(repo)) throw new SyncError(`"${repo}" is not "owner/name".`);
  const branch = src.branch.trim() || ((await (await api(src, `/repos/${repo}`)).json()).default_branch as string);
  const ref = branch.split("/").map(encodeURIComponent).join("/");
  const tree = (await (await api(src, `/repos/${repo}/git/trees/${ref}?recursive=1`)).json()) as {
    tree: { path: string; type: string; sha: string }[];
    truncated: boolean;
  };
  if (tree.truncated) throw new SyncError("The repo has too many files to list in one go; put the decks in a smaller repo.");

  const folder = cleanFolder(src.folder);
  const prefix = folder ? `${folder}/` : "";
  const wanted = tree.tree
    .filter((e) => e.type === "blob" && e.path.startsWith(prefix) && /\.md$/i.test(e.path) && !/(^|\/)readme\.md$/i.test(e.path))
    .map((e) => ({ path: e.path.slice(prefix.length), sha: e.sha }));
  if (folder && !tree.tree.some((e) => e.type === "tree" && e.path === folder)) {
    throw new SyncError(`No folder "${folder}" in ${repo} (${branch}).`);
  }

  const sameSource = JSON.parse(localStorage.getItem(SYNC_KEY) ?? "null")?.key === cacheKey(src);
  const cached = new Map(sameSource ? (await readCache()).map((f) => [f.path, f]) : []);
  const stale = wanted.filter((w) => cached.get(w.path)?.sha !== w.sha);
  const fetched = await pool(stale, 6, async (w) => ({
    ...w,
    text: await (await api(src, `/repos/${repo}/git/blobs/${w.sha}`, "application/vnd.github.raw+json")).text(),
  }));
  const byPath = new Map(fetched.map((f) => [f.path, f]));
  const files = wanted.map((w) => byPath.get(w.path) ?? cached.get(w.path)!);
  const removed = [...cached.keys()].filter((p) => !wanted.some((w) => w.path === p)).length;

  await writeCache(files);
  localStorage.setItem(SOURCE_KEY, JSON.stringify({ ...src, repo, folder }));
  localStorage.setItem(SYNC_KEY, JSON.stringify({ at: Date.now(), key: cacheKey(src) }));
  return { files: files.map(({ path, text }) => ({ path, text })), changed: stale.length + removed };
}
