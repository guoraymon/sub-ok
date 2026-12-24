import { aggregateSubscriptions } from "./src/aggregator";
import { loadConfig, saveConfig, type Subscription } from "./src/config";
import indexHtml from "./web/index.html";

const port = Number(process.env.PORT ?? 3000);
const CACHE_TTL_MS = 10 * 60 * 1000;

interface CacheEntry {
  data: string;
  updatedAt: string;
  expiresAt: number;
}

let cache: CacheEntry | null = null;

async function refreshCache(): Promise<CacheEntry> {
  const config = await loadConfig();
  const encoded = await aggregateSubscriptions(config.subscriptions, config.filter);
  const now = Date.now();
  cache = {
    data: encoded,
    updatedAt: new Date(now).toISOString(),
    expiresAt: now + CACHE_TTL_MS,
  };
  return cache;
}

function parseSubscriptionBody(body: unknown): Subscription | null {
  if (!body || typeof body !== "object") return null;
  const { name, url } = body as Record<string, unknown>;
  if (typeof name !== "string" || typeof url !== "string") return null;
  const trimmedName = name.trim();
  const trimmedUrl = url.trim();
  if (!trimmedName || !trimmedUrl) return null;
  return { name: trimmedName, url: trimmedUrl };
}

function parseIndex(raw: string, length: number): number | null {
  if (!/^\d+$/.test(raw)) return null;
  const idx = Number(raw);
  return idx >= 0 && idx < length ? idx : null;
}

const server = Bun.serve({
  port,
  routes: {
    "/": indexHtml,
  },
  async fetch(req) {
    const url = new URL(req.url);

    if (req.method === "GET" && url.pathname === "/sub") {
      try {
        const forceRefresh = url.searchParams.get("refresh") === "1";
        const entry =
          !forceRefresh && cache && Date.now() < cache.expiresAt
            ? cache
            : await refreshCache();
        return new Response(entry.data, {
          headers: { "content-type": "text/plain; charset=utf-8" },
        });
      } catch (err) {
        console.error("[sub-ok] failed to build subscription:", err);
        return new Response("Internal Server Error", { status: 500 });
      }
    }

    if (url.pathname === "/api/subscriptions" && req.method === "GET") {
      try {
        const config = await loadConfig();
        return Response.json({
          subscriptions: config.subscriptions,
          filter: config.filter ?? "",
          lastUpdatedAt: cache?.updatedAt ?? null,
        });
      } catch (err) {
        console.error("[sub-ok] failed to load subscriptions:", err);
        return Response.json({ error: "Failed to load config" }, { status: 500 });
      }
    }

    if (url.pathname === "/api/subscriptions" && req.method === "POST") {
      try {
        const sub = parseSubscriptionBody(await req.json());
        if (!sub) {
          return Response.json({ error: "Invalid name or url" }, { status: 400 });
        }
        const config = await loadConfig();
        config.subscriptions.push(sub);
        await saveConfig(config);
        cache = null;
        return Response.json(
          {
            subscriptions: config.subscriptions,
            filter: config.filter ?? "",
            lastUpdatedAt: null,
          },
          { status: 201 },
        );
      } catch (err) {
        console.error("[sub-ok] failed to add subscription:", err);
        return Response.json({ error: "Failed to add subscription" }, { status: 500 });
      }
    }

    const itemMatch = url.pathname.match(/^\/api\/subscriptions\/([^/]+)$/);
    if (itemMatch && (req.method === "PUT" || req.method === "DELETE")) {
      try {
        const config = await loadConfig();
        const idx = parseIndex(itemMatch[1]!, config.subscriptions.length);
        if (idx === null) {
          return Response.json({ error: "Subscription not found" }, { status: 404 });
        }

        if (req.method === "PUT") {
          const sub = parseSubscriptionBody(await req.json());
          if (!sub) {
            return Response.json({ error: "Invalid name or url" }, { status: 400 });
          }
          config.subscriptions[idx] = sub;
        } else {
          config.subscriptions.splice(idx, 1);
        }

        await saveConfig(config);
        cache = null;
        return Response.json({
          subscriptions: config.subscriptions,
          filter: config.filter ?? "",
          lastUpdatedAt: null,
        });
      } catch (err) {
        console.error("[sub-ok] failed to update subscription:", err);
        return Response.json({ error: "Failed to update subscription" }, { status: 500 });
      }
    }

    if (url.pathname === "/api/refresh" && req.method === "POST") {
      try {
        const entry = await refreshCache();
        return Response.json({ lastUpdatedAt: entry.updatedAt });
      } catch (err) {
        console.error("[sub-ok] failed to refresh subscriptions:", err);
        return Response.json({ error: "Failed to refresh subscriptions" }, { status: 500 });
      }
    }

    return new Response("Not Found", { status: 404 });
  },
});

console.log(`sub-ok listening on http://localhost:${server.port}/sub`);
