import { aggregateSubscriptions } from "./src/aggregator";
import { loadConfig } from "./src/config";

const port = Number(process.env.PORT ?? 3000);
const CACHE_TTL_MS = 10 * 60 * 1000;

let cache: { data: string; expiresAt: number } | null = null;

const server = Bun.serve({
  port,
  async fetch(req) {
    const url = new URL(req.url);
    if (req.method === "GET" && url.pathname === "/sub") {
      try {
        const forceRefresh = url.searchParams.get("refresh") === "1";
        if (!forceRefresh && cache && Date.now() < cache.expiresAt) {
          return new Response(cache.data, {
            headers: { "content-type": "text/plain; charset=utf-8" },
          });
        }

        const config = await loadConfig();
        const encoded = await aggregateSubscriptions(config.subscriptions, config.filter);
        cache = { data: encoded, expiresAt: Date.now() + CACHE_TTL_MS };

        return new Response(encoded, {
          headers: { "content-type": "text/plain; charset=utf-8" },
        });
      } catch (err) {
        console.error("[sub-ok] failed to build subscription:", err);
        return new Response("Internal Server Error", { status: 500 });
      }
    }
    return new Response("Not Found", { status: 404 });
  },
});

console.log(`sub-ok listening on http://localhost:${server.port}/sub`);
