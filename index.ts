import { aggregateSubscriptions } from "./src/aggregator";
import { loadConfig } from "./src/config";

const port = Number(process.env.PORT ?? 3000);

const server = Bun.serve({
  port,
  async fetch(req) {
    const url = new URL(req.url);
    if (req.method === "GET" && url.pathname === "/sub") {
      try {
        const config = await loadConfig();
        const encoded = await aggregateSubscriptions(config.subscriptions);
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
