// GitHub sync against a fake GitHub API (no network), an in-memory IndexedDB and localStorage.
import "fake-indexeddb/auto";
import { beforeEach, describe, expect, test } from "bun:test";
import { cachedFiles, forget, getSource, sync, SyncError, type GitHubSource } from "./github.ts";

const store = new Map<string, string>();
globalThis.localStorage = {
  getItem: (k: string) => store.get(k) ?? null,
  setItem: (k: string, v: string) => void store.set(k, v),
  removeItem: (k: string) => void store.delete(k),
} as Storage;

// the fake repo: path → [sha, text]
let repo: Record<string, [string, string]> = {};
let requests: string[] = [];
let status = 200;
let isPublic = false;
let rateLimited = false;
globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
  const url = new URL(String(input));
  requests.push(url.pathname);
  const auth = new Headers(init?.headers).get("Authorization");
  if (auth && auth !== "Bearer tok") return new Response("{}", { status: 401 });
  if (rateLimited) return new Response("{}", { status: 403, headers: { "x-ratelimit-remaining": "0" } });
  if (!auth && !isPublic) return new Response("{}", { status: 404 }); // a private repo, as GitHub hides it
  if (status !== 200) return new Response(JSON.stringify({ message: "nope" }), { status });
  const path = url.pathname;
  if (path === "/repos/me/brain") return Response.json({ default_branch: "main" });
  if (path === "/repos/me/brain/git/trees/main") {
    const dirs = new Set(Object.keys(repo).flatMap((p) => p.split("/").slice(0, -1).map((_, i, a) => a.slice(0, i + 1).join("/"))));
    return Response.json({
      truncated: false,
      tree: [...[...dirs].map((d) => ({ path: d, type: "tree", sha: "t" })), ...Object.entries(repo).map(([p, [sha]]) => ({ path: p, type: "blob", sha }))],
    });
  }
  const blob = path.match(/^\/repos\/me\/brain\/git\/blobs\/(\w+)$/);
  const hit = blob && Object.values(repo).find(([sha]) => sha === blob[1]);
  if (hit) return new Response(hit[1]);
  return new Response("{}", { status: 404 });
}) as typeof fetch;

const src: GitHubSource = { repo: "me/brain", branch: "", folder: "decks", token: "tok" };

beforeEach(async () => {
  await forget();
  requests = [];
  status = 200;
  isPublic = false;
  rateLimited = false;
  repo = {
    "README.md": ["r0", "# repo"],
    "decks/README.md": ["r1", "# decks"],
    "decks/codes/morse.md": ["m1", "morse v1"],
    "decks/nato.md": ["n1", "nato v1"],
    "src/notes.md": ["x1", "not a deck"],
  };
});

describe("GitHub sync", () => {
  test("first sync: the .md files under the folder, README.md skipped, saved for offline", async () => {
    const { files, changed } = await sync(src);
    expect(files.map((f) => f.path).sort()).toEqual(["codes/morse.md", "nato.md"]);
    expect(changed).toBe(2);
    expect((await cachedFiles()).find((f) => f.path === "nato.md")?.text).toBe("nato v1");
    expect(getSource()?.repo).toBe("me/brain");
  });

  test("next sync downloads only what changed, and drops removed files", async () => {
    await sync(src);
    repo["decks/nato.md"] = ["n2", "nato v2"];
    delete repo["decks/codes/morse.md"];
    requests = [];
    const { files, changed } = await sync(src);
    expect(requests.filter((r) => r.includes("/blobs/"))).toEqual(["/repos/me/brain/git/blobs/n2"]);
    expect(changed).toBe(2);
    expect(files).toEqual([{ path: "nato.md", text: "nato v2" }]);
    expect(await cachedFiles()).toEqual([{ path: "nato.md", text: "nato v2" }]);
  });

  test("errors: bad token, unknown repo, missing folder; nothing saved", async () => {
    await expect(sync({ ...src, token: "wrong" })).rejects.toThrow(/rejected the token/);
    await expect(sync({ ...src, repo: "me/other" })).rejects.toThrow(/found no "me\/other"/);
    await expect(sync({ ...src, folder: "cards" })).rejects.toThrow(/No folder "cards"/);
    await expect(sync({ ...src, repo: "not a repo" })).rejects.toThrow(SyncError);
    status = 403;
    await expect(sync(src)).rejects.toThrow(/refused \(403\): nope/);
    expect(getSource()).toBeNull();
    expect(await cachedFiles()).toEqual([]);
  });

  test("no token: a public repo; a private one is not found; the hourly limit", async () => {
    await expect(sync({ ...src, token: "" })).rejects.toThrow(/private repo \(it needs a token\)/);
    isPublic = true;
    expect((await sync({ ...src, token: " " })).files).toHaveLength(2);
    rateLimited = true;
    await expect(sync({ ...src, token: "" })).rejects.toThrow(/60 an hour without a token.*add a token/);
    await expect(sync(src)).rejects.toThrow(/limit of requests is reached: try again later\.$/);
  });

  test("whole repo when the folder is empty; a branch skips the default-branch lookup", async () => {
    const { files } = await sync({ ...src, folder: "", branch: "main" });
    expect(files.map((f) => f.path).sort()).toEqual(["decks/codes/morse.md", "decks/nato.md", "src/notes.md"]);
    expect(requests).not.toContain("/repos/me/brain");
  });
});
