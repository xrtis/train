// bun dev: serves the web app with hot reload. Decks come from GitHub, as in the built app.
import index from "../web/index.html";

const server = Bun.serve({
  port: Number(process.env.PORT ?? 3000),
  development: process.env.NODE_ENV !== "production",
  routes: { "/": index },
});

console.log(`brain quiz → ${server.url}`);
