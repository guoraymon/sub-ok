import { fetchSubscription, filterNodes } from "./src/aggregator";
import { loadCache, saveCache, type CacheStore, type SubCacheItem } from "./src/cache";
import { parseProxies } from "./src/clash/proxy";
import { loadRulesCache, refreshRules, type RulesCache } from "./src/clash/rules";
import { buildClashYaml } from "./src/clash/yaml";
import { loadConfig, saveConfig, type Config, type Subscription } from "./src/config";
import indexHtml from "./web/index.html";

const port = Number(process.env.PORT ?? 3000);
const DEFAULT_SUB_TTL_MIN = 10;
const DEFAULT_RULE_TTL_HOURS = 24;

const cache: CacheStore = await loadCache();
let rulesCache: RulesCache | null = await loadRulesCache();
const inflightSubs = new Map<string, Promise<SubCacheItem>>();
let inflightRules: Promise<RulesCache> | null = null;

function isFresh(updatedAt: string, ttlMs: number): boolean {
  return Date.now() - Date.parse(updatedAt) < ttlMs;
}

function refreshOne(sub: Subscription, ttlMs: number): Promise<SubCacheItem> {
  const existing = inflightSubs.get(sub.url);
  if (existing) return existing;

  const task = (async () => {
    const result = await fetchSubscription(sub);
    const now = Date.now();
    const prev = cache[sub.url];
    const item: SubCacheItem = {
      nodes: result.error ? (prev?.nodes ?? []) : result.nodes,
      updatedAt: new Date(now).toISOString(),
      expiresAt: now + ttlMs,
      ...(result.error ? { error: result.error } : {}),
    };
    cache[sub.url] = item;
    await saveCache(cache);
    return item;
  })().finally(() => {
    inflightSubs.delete(sub.url);
  });

  inflightSubs.set(sub.url, task);
  return task;
}

async function getOrRefreshRules(
  ruleUrl: string,
  ttlMs: number,
  forceRefresh: boolean,
  fallbackToStale = true,
): Promise<RulesCache> {
  if (
    !forceRefresh &&
    rulesCache &&
    rulesCache.url === ruleUrl &&
    isFresh(rulesCache.updatedAt, ttlMs)
  ) {
    return rulesCache;
  }

  if (!inflightRules) {
    inflightRules = refreshRules(ruleUrl)
      .then((fresh) => {
        rulesCache = fresh;
        return fresh;
      })
      .finally(() => {
        inflightRules = null;
      });
  }

  try {
    return await inflightRules;
  } catch (err) {
    if (fallbackToStale && rulesCache && rulesCache.url === ruleUrl) {
      console.warn("[sub-ok] failed to refresh rules, using stale cache:", err);
      return rulesCache;
    }
    throw err;
  }
}

function pruneCache(subs: Subscription[]): void {
  const urls = new Set(subs.map((s) => s.url));
  for (const key of Object.keys(cache)) {
    if (!urls.has(key)) delete cache[key];
  }
}

function getSubTtlMs(sub: Subscription): number {
  return (sub.cacheTtlMin ?? DEFAULT_SUB_TTL_MIN) * 60 * 1000;
}

function buildListResponse(config: Config) {
  const subscriptions = config.subscriptions.map((sub) => {
    const cached = cache[sub.url];
    return {
      ...sub,
      cacheTtlMin: sub.cacheTtlMin ?? DEFAULT_SUB_TTL_MIN,
      updatedAt: cached?.updatedAt ?? null,
      nodeCount: cached?.nodes.length ?? 0,
      error: cached?.error ?? null,
    };
  });
  const updatedTimes = subscriptions
    .map((s) => s.updatedAt)
    .filter((t): t is string => t !== null)
    .sort();
  const seen = new Set<string>();
  const allProxies = parseProxies(
    config.subscriptions.map((sub) => ({
      prefix: sub.name,
      uris: (cache[sub.url]?.nodes ?? []).filter((u) => {
        if (seen.has(u)) return false;
        seen.add(u);
        return true;
      }),
    })),
  );
  return {
    subscriptions,
    filter: config.filter ?? "",
    lastUpdatedAt: updatedTimes.at(-1) ?? null,
    allNodeNames: allProxies.map((p) => p.name),
  };
}

function buildRulesResponse(config: Config) {
  const matched = rulesCache && rulesCache.url === config.ruleUrl ? rulesCache : null;
  return {
    ruleUrl: config.ruleUrl ?? "",
    ruleCacheTtlHours: config.ruleCacheTtlHours ?? DEFAULT_RULE_TTL_HOURS,
    updatedAt: matched?.updatedAt ?? null,
    groupCount: matched?.groups.length ?? 0,
    ruleCount: matched?.rules.length ?? 0,
  };
}

function parseSubscriptionBody(body: unknown): Subscription | null {
  if (!body || typeof body !== "object") return null;
  const { name, url, cacheTtlMin } = body as Record<string, unknown>;
  if (typeof name !== "string" || typeof url !== "string") return null;
  const trimmedName = name.trim();
  const trimmedUrl = url.trim();
  if (!trimmedName || !trimmedUrl) return null;
  const parsedTtl =
    cacheTtlMin === undefined || cacheTtlMin === "" || cacheTtlMin === null
      ? undefined
      : Number(cacheTtlMin);
  if (parsedTtl !== undefined && (!Number.isFinite(parsedTtl) || parsedTtl <= 0)) {
    return null;
  }
  return {
    name: trimmedName,
    url: trimmedUrl,
    ...(parsedTtl ? { cacheTtlMin: parsedTtl } : {}),
  };
}

function parseIndex(raw: string, length: number): number | null {
  if (!/^\d+$/.test(raw)) return null;
  const idx = Number(raw);
  return idx >= 0 && idx < length ? idx : null;
}

function buildProxiesFromLists(config: Config, lists: string[][]) {
  const seen = new Set<string>();
  const grouped = config.subscriptions.map((sub, idx) => ({
    prefix: sub.name,
    uris: (lists[idx] ?? []).filter((u) => {
      if (seen.has(u)) return false;
      seen.add(u);
      return true;
    }),
  }));
  const proxies = parseProxies(grouped);
  if (!config.filter) return proxies;
  const regex = new RegExp(config.filter);
  return proxies.filter((p) => regex.test(p.name));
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
        const config = await loadConfig();
        const ruleTtlMs = (config.ruleCacheTtlHours ?? DEFAULT_RULE_TTL_HOURS) * 60 * 60 * 1000;
        const lists = await Promise.all(
          config.subscriptions.map(async (sub) => {
            const subTtlMs = getSubTtlMs(sub);
            const cached = cache[sub.url];
            if (!forceRefresh && cached && isFresh(cached.updatedAt, subTtlMs)) {
              return cached.nodes;
            }
            const item = await refreshOne(sub, subTtlMs);
            return item.nodes;
          }),
        );

        const proxies = buildProxiesFromLists(config, lists);
        const rules = config.ruleUrl
          ? await getOrRefreshRules(config.ruleUrl, ruleTtlMs, forceRefresh)
          : null;
        const yaml = buildClashYaml(proxies, rules?.groups ?? [], rules?.rules ?? []);
        return new Response(yaml, {
          headers: { "content-type": "text/yaml; charset=utf-8" },
        });
      } catch (err) {
        console.error("[sub-ok] failed to build subscription:", err);
        return new Response("Internal Server Error", { status: 500 });
      }
    }

    if (url.pathname === "/api/subscriptions" && req.method === "GET") {
      try {
        const config = await loadConfig();
        return Response.json(buildListResponse(config));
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
        return Response.json(buildListResponse(config), { status: 201 });
      } catch (err) {
        console.error("[sub-ok] failed to add subscription:", err);
        return Response.json({ error: "Failed to add subscription" }, { status: 500 });
      }
    }

    const refreshOneMatch = url.pathname.match(/^\/api\/subscriptions\/([^/]+)\/refresh$/);
    if (refreshOneMatch && req.method === "POST") {
      try {
        const config = await loadConfig();
        const idx = parseIndex(refreshOneMatch[1]!, config.subscriptions.length);
        if (idx === null) {
          return Response.json({ error: "Subscription not found" }, { status: 404 });
        }
        const targetSub = config.subscriptions[idx]!;
        await refreshOne(targetSub, getSubTtlMs(targetSub));
        return Response.json(buildListResponse(config));
      } catch (err) {
        console.error("[sub-ok] failed to refresh subscription:", err);
        return Response.json({ error: "Failed to refresh subscription" }, { status: 500 });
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
        pruneCache(config.subscriptions);
        await saveCache(cache);
        return Response.json(buildListResponse(config));
      } catch (err) {
        console.error("[sub-ok] failed to update subscription:", err);
        return Response.json({ error: "Failed to update subscription" }, { status: 500 });
      }
    }

    if (url.pathname === "/api/refresh" && req.method === "POST") {
      try {
        const config = await loadConfig();
        await Promise.all(
          config.subscriptions.map((sub) => refreshOne(sub, getSubTtlMs(sub))),
        );
        return Response.json(buildListResponse(config));
      } catch (err) {
        console.error("[sub-ok] failed to refresh subscriptions:", err);
        return Response.json({ error: "Failed to refresh subscriptions" }, { status: 500 });
      }
    }

    if (url.pathname === "/api/filter" && req.method === "PUT") {
      try {
        const body = (await req.json()) as Record<string, unknown>;
        if (typeof body?.filter !== "string") {
          return Response.json({ error: "Invalid filter" }, { status: 400 });
        }
        const trimmed = body.filter.trim();
        if (trimmed) {
          try {
            new RegExp(trimmed);
          } catch {
            return Response.json({ error: "正则表达式语法错误" }, { status: 400 });
          }
        }
        const config = await loadConfig();
        config.filter = trimmed || undefined;
        await saveConfig(config);
        return Response.json({ filter: config.filter ?? "" });
      } catch (err) {
        console.error("[sub-ok] failed to save filter:", err);
        return Response.json({ error: "Failed to save filter" }, { status: 500 });
      }
    }

    if (url.pathname === "/api/rules" && req.method === "GET") {
      try {
        const config = await loadConfig();
        return Response.json(buildRulesResponse(config));
      } catch (err) {
        console.error("[sub-ok] failed to load rules:", err);
        return Response.json({ error: "Failed to load rules" }, { status: 500 });
      }
    }

    if (url.pathname === "/api/rules" && req.method === "PUT") {
      try {
        const body = (await req.json()) as Record<string, unknown>;
        if (typeof body?.ruleUrl !== "string") {
          return Response.json({ error: "Invalid ruleUrl" }, { status: 400 });
        }
        const rawTtl = body.ruleCacheTtlHours;
        const parsedTtl =
          rawTtl === undefined || rawTtl === "" || rawTtl === null ? undefined : Number(rawTtl);
        if (parsedTtl !== undefined && (!Number.isFinite(parsedTtl) || parsedTtl <= 0)) {
          return Response.json({ error: "规则缓存时间必须为正数" }, { status: 400 });
        }
        const config = await loadConfig();
        config.ruleUrl = body.ruleUrl.trim() || undefined;
        config.ruleCacheTtlHours = parsedTtl;
        await saveConfig(config);
        return Response.json(buildRulesResponse(config));
      } catch (err) {
        console.error("[sub-ok] failed to save ruleUrl:", err);
        return Response.json({ error: "Failed to save ruleUrl" }, { status: 500 });
      }
    }

    if (url.pathname === "/api/rules/refresh" && req.method === "POST") {
      try {
        const config = await loadConfig();
        if (!config.ruleUrl) {
          return Response.json({ error: "ruleUrl is not configured" }, { status: 400 });
        }
        const ruleTtlMs = (config.ruleCacheTtlHours ?? DEFAULT_RULE_TTL_HOURS) * 60 * 60 * 1000;
        await getOrRefreshRules(config.ruleUrl, ruleTtlMs, true, false);
        return Response.json(buildRulesResponse(config));
      } catch (err) {
        console.error("[sub-ok] failed to refresh rules:", err);
        return Response.json({ error: "Failed to refresh rules" }, { status: 500 });
      }
    }

    return new Response("Not Found", { status: 404 });
  },
});

console.log(`sub-ok listening on http://localhost:${server.port}/sub`);
