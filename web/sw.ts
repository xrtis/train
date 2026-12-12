// Service worker of the hosted app (built by scripts/build.ts, not used by bun dev).
// - App files: precached at install, served from the cache (offline); a new build has a new
//   version, so its worker precaches the new files and drops the old cache.
// - Pictures from other sites (posters): kept once seen, so they show offline too.
// - Anything else (the GitHub API): straight to the network, never cached.

// Typed by hand: the DOM and WebWorker type libraries can't be loaded together.
type ExtendableEvent = Event & { waitUntil(p: Promise<unknown>): void };
type FetchEvent = ExtendableEvent & { request: Request; respondWith(r: Response | Promise<Response>): void };
const sw = self as unknown as {
  location: Location;
  skipWaiting(): Promise<void>;
  clients: { claim(): Promise<void> };
  addEventListener(type: "install" | "activate", fn: (e: ExtendableEvent) => void): void;
  addEventListener(type: "fetch", fn: (e: FetchEvent) => void): void;
};

declare const __VERSION__: string; // build hash
declare const __FILES__: string[]; // app files, relative to the worker

const APP = `brain-app-${__VERSION__}`;
const PICTURES = "brain-pictures";

sw.addEventListener("install", (e) => {
  e.waitUntil(
    caches
      .open(APP)
      .then((c) => c.addAll(__FILES__))
      .then(() => sw.skipWaiting()), // the next page load uses the new version
  );
});

sw.addEventListener("activate", (e) => {
  e.waitUntil(
    (async () => {
      for (const key of await caches.keys()) if (key.startsWith("brain-app-") && key !== APP) await caches.delete(key);
      await sw.clients.claim();
    })(),
  );
});

sw.addEventListener("fetch", (e) => {
  const req = e.request;
  if (req.method !== "GET") return;
  const url = new URL(req.url);
  if (url.origin === sw.location.origin) e.respondWith(appFile(req));
  else if (req.destination === "image") e.respondWith(picture(req));
});

async function appFile(req: Request): Promise<Response> {
  const cache = await caches.open(APP);
  const hit = (await cache.match(req, { ignoreSearch: true })) ?? (req.mode === "navigate" ? await cache.match("./") : undefined);
  return hit ?? fetch(req);
}

async function picture(req: Request): Promise<Response> {
  const cache = await caches.open(PICTURES);
  const hit = await cache.match(req.url);
  if (hit) return hit;
  // ask for a CORS response first (Wikimedia allows it): unlike an opaque one, it isn't padded
  // to megabytes in the storage quota; fall back to a plain request for sites that don't
  const res = await fetch(req.url, { mode: "cors" }).catch(() => fetch(req));
  if (res.ok || res.type === "opaque") await cache.put(req.url, res.clone()).catch(() => {});
  return res;
}
