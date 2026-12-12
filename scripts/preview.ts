// Serve the built app (dist/) like a static host would: http://localhost:4173.
// localhost counts as secure, so the service worker and "Install app" work here too.
import { join, normalize } from "node:path";

const dist = join(import.meta.dir, "../dist");
const server = Bun.serve({
  port: Number(process.env.PORT ?? 4173),
  async fetch(req) {
    const path = normalize(decodeURIComponent(new URL(req.url).pathname)).replace(/^(\.\.[/\\])+/, "");
    const file = Bun.file(join(dist, path.endsWith("/") ? `${path}index.html` : path));
    return (await file.exists()) ? new Response(file) : new Response("Not found", { status: 404 });
  },
});
console.log(`built app → ${server.url} (run "bun run build" first)`);
