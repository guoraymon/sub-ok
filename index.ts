import { createHash, createHmac, timingSafeEqual } from "node:crypto";
import { fetchSubscription } from "./src/aggregator";
import { isLoopbackIp, validateExternalUrl } from "./src/net";
import { loadCache, saveCache, type CacheStore, type SubCacheItem } from "./src/cache";
import { parseProxies, parseProxyUri } from "./src/clash/proxy";
import {
  fetchRules,
  loadRulesCache,
  saveRulesCache,
  type RulesCache,
  type RulesCacheStore,
} from "./src/clash/rules";
import { buildClashYaml, buildProxyGroups } from "./src/clash/yaml";
import {
  loadConfig,
  saveConfig,
  updateConfig,
  type Config,
  type RuleConfig,
  type Subscription,
} from "./src/config";
import {
  cleanupOwnPidFile,
  parseDaemonCommand,
  printLogs,
  printStatus,
  printUsage,
  startDaemon,
  stopDaemon,
} from "./src/daemon";
import { loadDataDirEnv } from "./src/paths";
import indexHtml from "./web/index.html";

loadDataDirEnv();

const rawPort = process.env.PORT?.trim();
const port = rawPort ? Number(rawPort) : 3000;
if (!Number.isInteger(port) || port < 1 || port > 65535) {
  console.error(`[sub-ok] 无效的 PORT 环境变量: ${rawPort}`);
  process.exit(1);
}
const DEFAULT_SUB_TTL_MIN = 10;
const DEFAULT_RULE_TTL_HOURS = 24;
const AUTH_COOKIE_NAME = "sub_ok_auth";
const LOGIN_MAX_ATTEMPTS = 5;
const LOGIN_WINDOW_MS = 15 * 60 * 1000;
const MAX_LOGIN_ATTEMPT_ENTRIES = 1000;
const loginAttempts = new Map<string, { count: number; resetAt: number }>();

function getPassword(config: Config): string | undefined {
  return process.env.SUB_OK_PASSWORD?.trim() || config.password;
}

function deriveToken(password: string, purpose: string): string {
  return createHmac("sha256", password).update(purpose).digest("hex");
}

function deriveSubToken(password: string): string {
  return deriveToken(password, "sub-ok:sub-token:v1");
}

function deriveSessionToken(password: string): string {
  return deriveToken(password, "sub-ok:session:v1");
}

function safeEqual(a: string, b: string): boolean {
  const hashA = createHash("sha256").update(a).digest();
  const hashB = createHash("sha256").update(b).digest();
  return timingSafeEqual(hashA, hashB);
}

type RequestIpResolver = { requestIP: (req: Request) => { address: string } | null };

function isHttpsRequest(req: Request, url: URL, server?: RequestIpResolver): boolean {
  if (url.protocol === "https:") return true;
  const socketIp = server?.requestIP(req)?.address;
  if (!socketIp || !isLoopbackIp(socketIp)) return false;
  const forwardedProto = req.headers.get("x-forwarded-proto")?.split(",")[0]?.trim().toLowerCase();
  return forwardedProto === "https";
}

function buildAuthCookie(value: string, maxAge: number, secure: boolean): string {
  const parts = [
    `${AUTH_COOKIE_NAME}=${encodeURIComponent(value)}`,
    "HttpOnly",
    "Path=/",
    "SameSite=Lax",
    `Max-Age=${maxAge}`,
  ];
  if (secure) parts.push("Secure");
  return parts.join("; ");
}

function getClientIp(req: Request, server?: RequestIpResolver): string {
  const socketIp = server?.requestIP(req)?.address;
  if (socketIp && isLoopbackIp(socketIp)) {
    const forwarded = req.headers.get("x-forwarded-for")?.split(",")[0]?.trim();
    if (forwarded) return forwarded;
  }
  return socketIp ?? "unknown";
}

function pruneLoginAttempts(now: number): void {
  for (const [ip, entry] of loginAttempts) {
    if (now >= entry.resetAt) {
      loginAttempts.delete(ip);
    }
  }
  while (loginAttempts.size >= MAX_LOGIN_ATTEMPT_ENTRIES) {
    const oldestKey = loginAttempts.keys().next().value;
    if (!oldestKey) break;
    loginAttempts.delete(oldestKey);
  }
}

function checkLoginRateLimit(ip: string): { allowed: boolean; retryAfterSec?: number } {
  const now = Date.now();
  const entry = loginAttempts.get(ip);
  if (!entry || now >= entry.resetAt) {
    if (entry) loginAttempts.delete(ip);
    return { allowed: true };
  }
  if (entry.count >= LOGIN_MAX_ATTEMPTS) {
    return { allowed: false, retryAfterSec: Math.ceil((entry.resetAt - now) / 1000) };
  }
  return { allowed: true };
}

function recordLoginFailure(ip: string): void {
  const now = Date.now();
  pruneLoginAttempts(now);
  const entry = loginAttempts.get(ip);
  if (!entry || now >= entry.resetAt) {
    loginAttempts.set(ip, { count: 1, resetAt: now + LOGIN_WINDOW_MS });
  } else {
    entry.count += 1;
  }
}

function getCookie(req: Request, name: string): string | null {
  const header = req.headers.get("cookie");
  if (!header) return null;
  for (const part of header.split(";")) {
    const [k, ...rest] = part.trim().split("=");
    if (k === name) return decodeURIComponent(rest.join("="));
  }
  return null;
}

function isAuthorized(req: Request, url: URL, password: string | undefined, allowQueryToken = false): boolean {
  if (!password) return true;
  if (allowQueryToken) {
    const queryToken = url.searchParams.get("token");
    if (queryToken && safeEqual(queryToken, deriveSubToken(password))) return true;
  }
  const cookie = getCookie(req, AUTH_COOKIE_NAME);
  if (cookie && safeEqual(cookie, deriveSessionToken(password))) return true;
  return false;
}

async function readPasswordFromTty(promptText: string): Promise<string> {
  process.stdout.write(promptText);
  return new Promise((resolve, reject) => {
    const stdin = process.stdin;
    const wasRaw = stdin.isRaw;
    stdin.setRawMode(true);
    stdin.resume();

    let value = "";
    const onData = (chunk: Buffer) => {
      const str = chunk.toString("utf8").replace(/\x1b(?:\[[0-9;?]*[ -/]*[@-~]|O[A-Za-z])/g, "");
      for (const ch of str) {
        if (ch === "\u0003") {
          // Ctrl+C
          cleanup();
          process.stdout.write("\n");
          process.exit(130);
        } else if (ch === "\r" || ch === "\n") {
          cleanup();
          process.stdout.write("\n");
          resolve(value);
          return;
        } else if (ch === "\u007f" || ch === "\b") {
          if (value.length > 0) value = value.slice(0, -1);
        } else if (ch >= " ") {
          value += ch;
        }
      }
    };

    const onError = (err: Error) => {
      cleanup();
      reject(err);
    };

    const cleanup = () => {
      stdin.off("data", onData);
      stdin.off("error", onError);
      stdin.setRawMode(Boolean(wasRaw));
      stdin.pause();
    };

    stdin.on("data", onData);
    stdin.on("error", onError);
  });
}

async function ensureStartupPassword(): Promise<void> {
  const config = await loadConfig();
  if (getPassword(config)) return;

  if (!process.stdin.isTTY) {
    console.error(
      "[sub-ok] 未检测到访问密码。请通过环境变量 SUB_OK_PASSWORD 设置，或在交互式终端中启动以通过命令行设置密码。",
    );
    process.exit(1);
  }

  console.log("[sub-ok] 首次启动未设置访问密码，请通过命令行设置管理面板密码：");
  while (true) {
    const first = (await readPasswordFromTty("请输入访问密码: ")).trim();
    if (!first) {
      console.error("密码不能为空，请重新输入。");
      continue;
    }
    const second = (await readPasswordFromTty("请再次输入确认密码: ")).trim();
    if (first !== second) {
      console.error("两次输入的密码不一致，请重新输入。");
      continue;
    }
    config.password = first;
    await saveConfig(config);
    console.log("[sub-ok] 访问密码已保存到 config.json。");
    return;
  }
}

const cliCommand = parseDaemonCommand(process.argv.slice(2));
if (cliCommand.type === "help") {
  printUsage();
  process.exit(0);
}
if (cliCommand.type === "unknown") {
  console.error(`[sub-ok] unknown command: ${cliCommand.arg}`);
  printUsage();
  process.exit(1);
}
if (cliCommand.type === "start") {
  process.exit(await startDaemon({ ensurePassword: ensureStartupPassword }));
}
if (cliCommand.type === "stop") {
  process.exit(await stopDaemon());
}
if (cliCommand.type === "restart") {
  await stopDaemon();
  process.exit(await startDaemon({ ensurePassword: ensureStartupPassword }));
}
if (cliCommand.type === "status") {
  process.exit(printStatus());
}
if (cliCommand.type === "logs") {
  process.exit(printLogs(cliCommand.lines));
}

await ensureStartupPassword();

const cache: CacheStore = await loadCache();
const rulesCache: RulesCacheStore = await loadRulesCache();
const inflightSubs = new Map<string, Promise<SubCacheItem>>();
const inflightRules = new Map<string, Promise<RulesCache>>();

function isFresh(updatedAt: string, ttlMs: number): boolean {
  return Date.now() - Date.parse(updatedAt) < ttlMs;
}

function getSubTtlMs(sub: Subscription): number {
  return (sub.cacheTtlMin ?? DEFAULT_SUB_TTL_MIN) * 60 * 1000;
}

function getRuleTtlMs(rule: RuleConfig): number {
  return (rule.cacheTtlHours ?? DEFAULT_RULE_TTL_HOURS) * 60 * 60 * 1000;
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
    const latestConfig = await loadConfig();
    if (latestConfig.subscriptions.some((s) => s.url === sub.url)) {
      cache[sub.url] = item;
      await saveCache(cache);
    }
    return item;
  })().finally(() => {
    inflightSubs.delete(sub.url);
  });

  inflightSubs.set(sub.url, task);
  return task;
}

async function getOrRefreshRule(
  rule: RuleConfig,
  forceRefresh: boolean,
  fallbackToStale = true,
): Promise<RulesCache> {
  const ttlMs = getRuleTtlMs(rule);
  const cached = rulesCache[rule.url];
  if (!forceRefresh && cached && isFresh(cached.updatedAt, ttlMs)) {
    return cached;
  }

  let task = inflightRules.get(rule.url);
  if (!task) {
    task = fetchRules(rule.url)
      .then(async (fresh) => {
        fresh.expiresAt = Date.now() + ttlMs;
        const latestConfig = await loadConfig();
        if (latestConfig.rules.some((r) => r.url === rule.url)) {
          rulesCache[rule.url] = fresh;
          await saveRulesCache(rulesCache);
        }
        return fresh;
      })
      .finally(() => {
        inflightRules.delete(rule.url);
      });
    inflightRules.set(rule.url, task);
  }

  try {
    return await task;
  } catch (err) {
    if (fallbackToStale && cached) {
      console.warn(`[sub-ok] failed to refresh rule "${rule.name}", using stale cache:`, err);
      return cached;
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

function pruneRulesCache(rules: RuleConfig[]): void {
  const urls = new Set(rules.map((r) => r.url));
  for (const key of Object.keys(rulesCache)) {
    if (!urls.has(key)) delete rulesCache[key];
  }
}

function buildListResponse(config: Config) {
  const subscriptions = config.subscriptions.map((sub) => {
    const cached = cache[sub.url];
    const validCount = (cached?.nodes ?? []).filter((u) => parseProxyUri(u) !== null).length;
    return {
      ...sub,
      cacheTtlMin: sub.cacheTtlMin ?? DEFAULT_SUB_TTL_MIN,
      updatedAt: cached?.updatedAt ?? null,
      nodeCount: validCount,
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
  const password = getPassword(config);
  return {
    subscriptions,
    filter: config.filter ?? "",
    lastUpdatedAt: updatedTimes.at(-1) ?? null,
    allNodeNames: allProxies.map((p) => p.name),
    subToken: password ? deriveSubToken(password) : "",
  };
}

function buildRulesResponse(config: Config) {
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
  let filteredProxies = allProxies;
  if (config.filter) {
    try {
      const regex = new RegExp(config.filter);
      filteredProxies = allProxies.filter((p) => regex.test(p.name));
    } catch {
      // ignore invalid regex
    }
  }

  return {
    activeRuleUrl: config.activeRuleUrl ?? "",
    customRules: config.customRules ?? [],
    rules: config.rules.map((rule) => {
      const cached = rulesCache[rule.url];
      const effectiveGroups = cached
        ? buildProxyGroups(filteredProxies, cached.groups).map((g) => g.name)
        : [];
      return {
        ...rule,
        cacheTtlHours: rule.cacheTtlHours ?? DEFAULT_RULE_TTL_HOURS,
        updatedAt: cached?.updatedAt ?? null,
        groupCount: cached?.groups.length ?? 0,
        ruleCount: cached?.rules.length ?? 0,
        groupNames: effectiveGroups,
      };
    }),
  };
}

function parseSubscriptionBody(body: unknown): Subscription | null {
  if (!body || typeof body !== "object") return null;
  const { name, url, cacheTtlMin } = body as Record<string, unknown>;
  if (typeof name !== "string" || typeof url !== "string") return null;
  const trimmedName = name.trim();
  const trimmedUrl = url.trim();
  if (!trimmedName || !trimmedUrl || !validateExternalUrl(trimmedUrl)) return null;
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

function parseRuleBody(body: unknown): RuleConfig | null {
  if (!body || typeof body !== "object") return null;
  const { name, url, cacheTtlHours } = body as Record<string, unknown>;
  if (typeof name !== "string" || typeof url !== "string") return null;
  const trimmedName = name.trim();
  const trimmedUrl = url.trim();
  if (!trimmedName || !trimmedUrl || !validateExternalUrl(trimmedUrl)) return null;
  const parsedTtl =
    cacheTtlHours === undefined || cacheTtlHours === "" || cacheTtlHours === null
      ? undefined
      : Number(cacheTtlHours);
  if (parsedTtl !== undefined && (!Number.isFinite(parsedTtl) || parsedTtl <= 0)) {
    return null;
  }
  return {
    name: trimmedName,
    url: trimmedUrl,
    ...(parsedTtl ? { cacheTtlHours: parsedTtl } : {}),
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
  try {
    const regex = new RegExp(config.filter);
    return proxies.filter((p) => regex.test(p.name));
  } catch (err) {
    console.warn(`[sub-ok] invalid filter regex "${config.filter}", skipping filter:`, err);
    return proxies;
  }
}

const server = Bun.serve({
  port,
  routes: {
    "/": indexHtml,
  },
  async fetch(req, srv) {
    const url = new URL(req.url);

    if (url.pathname.startsWith("/api/") && req.method !== "GET" && req.method !== "HEAD") {
      const fetchSite = req.headers.get("sec-fetch-site");
      if (fetchSite && fetchSite !== "same-origin" && fetchSite !== "none") {
        return Response.json({ error: "Forbidden" }, { status: 403 });
      }
    }

    if (url.pathname === "/api/auth/status" && req.method === "GET") {
      try {
        const config = await loadConfig();
        const password = getPassword(config);
        return Response.json({
          required: Boolean(password),
          authenticated: isAuthorized(req, url, password),
        });
      } catch (err) {
        console.error("[sub-ok] failed to check auth status:", err);
        return Response.json({ error: "Failed to load config" }, { status: 500 });
      }
    }

    if (url.pathname === "/api/auth/login" && req.method === "POST") {
      try {
        const config = await loadConfig();
        const password = getPassword(config);
        if (!password) {
          return Response.json({ ok: true });
        }
        const clientIp = getClientIp(req, srv);
        const rate = checkLoginRateLimit(clientIp);
        if (!rate.allowed) {
          return Response.json(
            { error: "尝试次数过多，请稍后再试" },
            {
              status: 429,
              headers: { "retry-after": String(rate.retryAfterSec ?? 60) },
            },
          );
        }
        const body = (await req.json()) as Record<string, unknown>;
        if (typeof body?.password !== "string" || !safeEqual(body.password, password)) {
          recordLoginFailure(clientIp);
          return Response.json({ error: "密码错误" }, { status: 401 });
        }
        loginAttempts.delete(clientIp);
        const sessionToken = deriveSessionToken(password);
        return Response.json(
          { ok: true },
          {
            headers: {
              "set-cookie": buildAuthCookie(sessionToken, 2592000, isHttpsRequest(req, url, srv)),
            },
          },
        );
      } catch {
        return Response.json({ error: "Invalid request" }, { status: 400 });
      }
    }

    if (url.pathname === "/api/auth/logout" && req.method === "POST") {
      return Response.json(
        { ok: true },
        {
          headers: {
            "set-cookie": buildAuthCookie("", 0, isHttpsRequest(req, url, srv)),
          },
        },
      );
    }

    if (req.method === "GET" && url.pathname === "/sub") {
      try {
        const forceRefresh = url.searchParams.get("refresh") === "1";
        const config = await loadConfig();
        if (!isAuthorized(req, url, getPassword(config), true)) {
          return new Response("Unauthorized", { status: 401 });
        }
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
        const activeRule = config.rules.find((r) => r.url === config.activeRuleUrl);
        const rules = activeRule ? await getOrRefreshRule(activeRule, forceRefresh) : null;
        const activeCustomRules = (config.customRules ?? []).filter(
          (line) => !line.trim().startsWith("#"),
        );
        const mergedRules = [...activeCustomRules, ...(rules?.rules ?? [])];
        const yaml = buildClashYaml(proxies, rules?.groups ?? [], mergedRules);
        return new Response(yaml, {
          headers: { "content-type": "text/yaml; charset=utf-8" },
        });
      } catch (err) {
        console.error("[sub-ok] failed to build subscription:", err);
        return new Response("Internal Server Error", { status: 500 });
      }
    }

    if (url.pathname.startsWith("/api/")) {
      try {
        const config = await loadConfig();
        if (!isAuthorized(req, url, getPassword(config))) {
          return Response.json({ error: "Unauthorized" }, { status: 401 });
        }
      } catch (err) {
        console.error("[sub-ok] failed to verify auth:", err);
        return Response.json({ error: "Failed to load config" }, { status: 500 });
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
          return Response.json(
            { error: "订阅参数无效：请填写名称和合法的公网 HTTP(S) 订阅地址" },
            { status: 400 },
          );
        }
        return await updateConfig((config) => {
          if (config.subscriptions.some((s) => s.url === sub.url)) {
            return {
              save: false,
              result: Response.json({ error: "该订阅地址已存在" }, { status: 400 }),
            };
          }
          config.subscriptions.push(sub);
          return { result: Response.json(buildListResponse(config), { status: 201 }) };
        });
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
        const latestConfig = await loadConfig();
        return Response.json({
          ...buildListResponse(latestConfig),
          rules: buildRulesResponse(latestConfig),
        });
      } catch (err) {
        console.error("[sub-ok] failed to refresh subscription:", err);
        return Response.json({ error: "Failed to refresh subscription" }, { status: 500 });
      }
    }

    const itemMatch = url.pathname.match(/^\/api\/subscriptions\/([^/]+)$/);
    if (itemMatch && (req.method === "PUT" || req.method === "DELETE")) {
      try {
        let nextSub: Subscription | null = null;
        if (req.method === "PUT") {
          nextSub = parseSubscriptionBody(await req.json());
          if (!nextSub) {
            return Response.json(
              { error: "订阅参数无效：请填写名称和合法的公网 HTTP(S) 订阅地址" },
              { status: 400 },
            );
          }
        }

        const outcome = await updateConfig((config) => {
          const idx = parseIndex(itemMatch[1]!, config.subscriptions.length);
          if (idx === null) {
            return {
              save: false,
              result: {
                changed: false,
                response: Response.json({ error: "Subscription not found" }, { status: 404 }),
              },
            };
          }

          if (req.method === "PUT" && nextSub) {
            if (config.subscriptions.some((s, i) => i !== idx && s.url === nextSub.url)) {
              return {
                save: false,
                result: {
                  changed: false,
                  response: Response.json({ error: "该订阅地址已存在" }, { status: 400 }),
                },
              };
            }
            config.subscriptions[idx] = nextSub;
          } else {
            config.subscriptions.splice(idx, 1);
          }

          return {
            result: {
              changed: true,
              response: Response.json({
                ...buildListResponse(config),
                rules: buildRulesResponse(config),
              }),
            },
          };
        });

        if (outcome.changed) {
          const latestConfig = await loadConfig();
          pruneCache(latestConfig.subscriptions);
          await saveCache(cache);
        }
        return outcome.response;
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
        const latestConfig = await loadConfig();
        return Response.json({
          ...buildListResponse(latestConfig),
          rules: buildRulesResponse(latestConfig),
        });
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
        return await updateConfig((config) => {
          config.filter = trimmed || undefined;
          return {
            result: Response.json({
              filter: config.filter ?? "",
              rules: buildRulesResponse(config),
            }),
          };
        });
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

    if (url.pathname === "/api/rules" && req.method === "POST") {
      try {
        const rule = parseRuleBody(await req.json());
        if (!rule) {
          return Response.json(
            { error: "规则参数无效：请填写名称和合法的公网 HTTP(S) 规则地址" },
            { status: 400 },
          );
        }
        return await updateConfig((config) => {
          if (config.rules.some((r) => r.url === rule.url)) {
            return {
              save: false,
              result: Response.json({ error: "该规则地址已存在" }, { status: 400 }),
            };
          }
          config.rules.push(rule);
          if (!config.activeRuleUrl) {
            config.activeRuleUrl = rule.url;
          }
          return { result: Response.json(buildRulesResponse(config), { status: 201 }) };
        });
      } catch (err) {
        console.error("[sub-ok] failed to add rule:", err);
        return Response.json({ error: "Failed to add rule" }, { status: 500 });
      }
    }

    if (url.pathname === "/api/rules/custom" && req.method === "PUT") {
      try {
        const body = (await req.json()) as Record<string, unknown>;
        if (!Array.isArray(body?.customRules)) {
          return Response.json({ error: "Invalid customRules" }, { status: 400 });
        }
        const cleaned = body.customRules
          .filter((line): line is string => typeof line === "string")
          .map((line) => line.trim())
          .filter((line) => line.length > 0);
        return await updateConfig((config) => {
          config.customRules = cleaned.length > 0 ? cleaned : undefined;
          return { result: Response.json(buildRulesResponse(config)) };
        });
      } catch (err) {
        console.error("[sub-ok] failed to save custom rules:", err);
        return Response.json({ error: "Failed to save custom rules" }, { status: 500 });
      }
    }

    if (url.pathname === "/api/rules/active" && req.method === "PUT") {
      try {
        const body = (await req.json()) as Record<string, unknown>;
        if (typeof body?.activeRuleUrl !== "string") {
          return Response.json({ error: "Invalid activeRuleUrl" }, { status: 400 });
        }
        const targetUrl = body.activeRuleUrl.trim();
        return await updateConfig((config) => {
          if (targetUrl && !config.rules.some((r) => r.url === targetUrl)) {
            return {
              save: false,
              result: Response.json({ error: "Rule not found" }, { status: 404 }),
            };
          }
          config.activeRuleUrl = targetUrl || undefined;
          return { result: Response.json(buildRulesResponse(config)) };
        });
      } catch (err) {
        console.error("[sub-ok] failed to set active rule:", err);
        return Response.json({ error: "Failed to set active rule" }, { status: 500 });
      }
    }

    const refreshRuleMatch = url.pathname.match(/^\/api\/rules\/([^/]+)\/refresh$/);
    if (refreshRuleMatch && req.method === "POST") {
      try {
        const config = await loadConfig();
        const idx = parseIndex(refreshRuleMatch[1]!, config.rules.length);
        if (idx === null) {
          return Response.json({ error: "Rule not found" }, { status: 404 });
        }
        await getOrRefreshRule(config.rules[idx]!, true, false);
        const latestConfig = await loadConfig();
        return Response.json(buildRulesResponse(latestConfig));
      } catch (err) {
        console.error("[sub-ok] failed to refresh rule:", err);
        const message = err instanceof Error && err.message ? err.message : "Failed to refresh rule";
        return Response.json({ error: message }, { status: 500 });
      }
    }

    const ruleItemMatch = url.pathname.match(/^\/api\/rules\/([^/]+)$/);
    if (ruleItemMatch && (req.method === "PUT" || req.method === "DELETE")) {
      try {
        let nextRule: RuleConfig | null = null;
        if (req.method === "PUT") {
          nextRule = parseRuleBody(await req.json());
          if (!nextRule) {
            return Response.json(
              { error: "规则参数无效：请填写名称和合法的公网 HTTP(S) 规则地址" },
              { status: 400 },
            );
          }
        }

        const outcome = await updateConfig((config) => {
          const idx = parseIndex(ruleItemMatch[1]!, config.rules.length);
          if (idx === null) {
            return {
              save: false,
              result: {
                changed: false,
                response: Response.json({ error: "Rule not found" }, { status: 404 }),
              },
            };
          }

          const prevUrl = config.rules[idx]!.url;
          if (req.method === "PUT" && nextRule) {
            if (config.rules.some((r, i) => i !== idx && r.url === nextRule.url)) {
              return {
                save: false,
                result: {
                  changed: false,
                  response: Response.json({ error: "该规则地址已存在" }, { status: 400 }),
                },
              };
            }
            config.rules[idx] = nextRule;
            if (config.activeRuleUrl === prevUrl) {
              config.activeRuleUrl = nextRule.url;
            }
          } else {
            config.rules.splice(idx, 1);
            if (config.activeRuleUrl === prevUrl) {
              config.activeRuleUrl = config.rules[0]?.url;
            }
          }

          return {
            result: {
              changed: true,
              response: Response.json(buildRulesResponse(config)),
            },
          };
        });

        if (outcome.changed) {
          const latestConfig = await loadConfig();
          pruneRulesCache(latestConfig.rules);
          await saveRulesCache(rulesCache);
        }
        return outcome.response;
      } catch (err) {
        console.error("[sub-ok] failed to update rule:", err);
        return Response.json({ error: "Failed to update rule" }, { status: 500 });
      }
    }

    return new Response("Not Found", { status: 404 });
  },
});

console.log(`sub-ok listening on http://localhost:${server.port}/sub`);

const handleShutdown = () => {
  cleanupOwnPidFile();
  server.stop();
  process.exit(0);
};
process.on("SIGTERM", handleShutdown);
process.on("SIGINT", handleShutdown);
