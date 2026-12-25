import { atomicWriteFile } from "../cache";
import { getDataFilePath } from "../paths";
import { safeFetchText } from "../net";

export interface ProxyGroupSpec {
  name: string;
  type: string;
  refs: string[];
  filters: string[];
  url?: string;
  interval?: number;
  tolerance?: number;
}

export interface RulesCache {
  url: string;
  groups: ProxyGroupSpec[];
  rules: string[];
  updatedAt: string;
  expiresAt: number;
}

export type RulesCacheStore = Record<string, RulesCache>;

interface RulesetEntry {
  group: string;
  source: string;
}

const RULES_CACHE_TTL_MS = 24 * 60 * 60 * 1000;

function parseProxyGroup(raw: string): ProxyGroupSpec | null {
  const parts = raw.split("`").map((p) => p.trim());
  const [name, type, ...rest] = parts;
  if (!name || !type) return null;

  const spec: ProxyGroupSpec = {
    name,
    type,
    refs: [],
    filters: [],
  };

  for (const token of rest) {
    if (!token) continue;
    if (token.startsWith("[]")) {
      spec.refs.push(token.slice(2));
    } else if (/^https?:\/\//.test(token)) {
      spec.url = token;
    } else if (/^\d+(,\d*,\d*)?$/.test(token)) {
      const [intervalStr, , toleranceStr] = token.split(",");
      if (intervalStr) spec.interval = Number(intervalStr);
      if (toleranceStr) spec.tolerance = Number(toleranceStr);
    } else {
      spec.filters.push(token);
    }
  }

  return spec;
}

export function parseAclIni(content: string): {
  groups: ProxyGroupSpec[];
  rulesets: RulesetEntry[];
} {
  const groups: ProxyGroupSpec[] = [];
  const rulesets: RulesetEntry[] = [];

  for (const rawLine of content.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith(";") || line.startsWith("#")) continue;

    if (line.startsWith("custom_proxy_group=")) {
      const spec = parseProxyGroup(line.slice("custom_proxy_group=".length));
      if (spec) groups.push(spec);
    } else if (line.startsWith("ruleset=")) {
      const body = line.slice("ruleset=".length);
      const commaIdx = body.indexOf(",");
      if (commaIdx === -1) continue;
      const group = body.slice(0, commaIdx).trim();
      const source = body.slice(commaIdx + 1).trim();
      if (group && source) {
        rulesets.push({ group, source });
      }
    }
  }

  return { groups, rulesets };
}

export const SUPPORTED_CLASH_RULE_TYPES = new Set([
  "DOMAIN",
  "DOMAIN-SUFFIX",
  "DOMAIN-KEYWORD",
  "GEOIP",
  "IP-CIDR",
  "IP-CIDR6",
  "SRC-IP-CIDR",
  "SRC-PORT",
  "DST-PORT",
  "PROCESS-NAME",
  "PROCESS-PATH",
  "MATCH",
]);

function attachGroupToRule(ruleLine: string, group: string): string | null {
  const line = ruleLine.trim();
  if (!line || line.startsWith("#") || line.startsWith(";") || line.startsWith("//")) {
    return null;
  }
  const parts = line.split(",").map((p) => p.trim());
  if (parts.length < 2 || !SUPPORTED_CLASH_RULE_TYPES.has(parts[0]!)) return null;
  if (parts.at(-1) === "no-resolve") {
    return [...parts.slice(0, -1), group, "no-resolve"].join(",");
  }
  return [...parts, group].join(",");
}

type RulesetKind = "classic" | "domain" | "ipcidr";

function stripYamlListItem(line: string): string {
  let s = line.trim();
  if (s.startsWith("- ")) {
    s = s.slice(2).trim();
  }
  if (s.startsWith("'")) {
    const endQuote = s.indexOf("'", 1);
    if (endQuote > 0) return s.slice(1, endQuote).trim();
  } else if (s.startsWith('"')) {
    const endQuote = s.indexOf('"', 1);
    if (endQuote > 0) return s.slice(1, endQuote).trim();
  }
  const commentIdx = s.indexOf("#");
  if (commentIdx >= 0) {
    s = s.slice(0, commentIdx).trim();
  }
  return s;
}

export function parseRulesetLine(
  rawLine: string,
  group: string,
  kind: RulesetKind = "classic",
): string | null {
  const trimmed = rawLine.trim();
  if (
    !trimmed ||
    trimmed === "payload:" ||
    trimmed.startsWith("#") ||
    trimmed.startsWith(";") ||
    trimmed.startsWith("//")
  ) {
    return null;
  }

  const cleaned = stripYamlListItem(trimmed);
  if (!cleaned) return null;

  if (kind === "domain") {
    if (cleaned.includes(",")) {
      return attachGroupToRule(cleaned, group);
    }
    if (cleaned.startsWith("+.")) {
      const domain = cleaned.slice(2).trim();
      return domain ? `DOMAIN-SUFFIX,${domain},${group}` : null;
    }
    if (cleaned.startsWith("*.")) {
      const domain = cleaned.slice(2).trim();
      return domain ? `DOMAIN-SUFFIX,${domain},${group}` : null;
    }
    if (cleaned.startsWith(".")) {
      const domain = cleaned.slice(1).trim();
      return domain ? `DOMAIN-SUFFIX,${domain},${group}` : null;
    }
    return `DOMAIN,${cleaned},${group}`;
  }

  if (kind === "ipcidr") {
    if (cleaned.includes(",")) {
      return attachGroupToRule(cleaned, group);
    }
    const ruleType = cleaned.includes(":") ? "IP-CIDR6" : "IP-CIDR";
    return `${ruleType},${cleaned},${group},no-resolve`;
  }

  return attachGroupToRule(cleaned, group);
}

async function fetchRuleset(entry: RulesetEntry, timeoutMs: number): Promise<string[]> {
  if (entry.source.startsWith("[]")) {
    const inline = entry.source.slice(2).trim();
    if (inline === "FINAL") {
      return [`MATCH,${entry.group}`];
    }
    const rule = attachGroupToRule(inline, entry.group);
    return rule ? [rule] : [];
  }

  const prefixMatch = entry.source.match(/^clash-(classic|domain|ipcidr):/);
  const kind: RulesetKind = (prefixMatch?.[1] as RulesetKind | undefined) ?? "classic";
  const url = prefixMatch ? entry.source.slice(prefixMatch[0].length) : entry.source;

  const res = await safeFetchText(url, { timeoutMs });
  if (!res.ok) {
    throw new Error(`HTTP ${res.status} for ${url}`);
  }
  const rules: string[] = [];
  for (const line of res.text.split(/\r?\n/)) {
    const rule = parseRulesetLine(line, entry.group, kind);
    if (rule) rules.push(rule);
  }
  return rules;
}

function isValidRulesCache(val: unknown): val is RulesCache {
  if (!val || typeof val !== "object") return false;
  const raw = val as Partial<RulesCache>;
  return (
    typeof raw.url === "string" &&
    Array.isArray(raw.groups) &&
    Array.isArray(raw.rules) &&
    typeof raw.updatedAt === "string" &&
    typeof raw.expiresAt === "number"
  );
}

export async function loadRulesCache(
  path = getDataFilePath(".rules-cache.json"),
): Promise<RulesCacheStore> {
  const file = Bun.file(path);
  if (!(await file.exists())) return {};
  try {
    const raw = (await file.json()) as Record<string, unknown>;
    if (!raw || typeof raw !== "object") return {};
    // Backward compatibility with legacy single-object cache format
    if (isValidRulesCache(raw)) {
      return { [raw.url]: raw };
    }
    const store: RulesCacheStore = {};
    for (const [key, val] of Object.entries(raw)) {
      if (isValidRulesCache(val)) {
        store[key] = val;
      }
    }
    return store;
  } catch {
    return {};
  }
}

export async function saveRulesCache(
  store: RulesCacheStore,
  path = getDataFilePath(".rules-cache.json"),
): Promise<void> {
  await atomicWriteFile(path, JSON.stringify(store));
}

const RULESET_FETCH_CONCURRENCY = 6;

async function mapWithConcurrency<T, R>(
  items: T[],
  limit: number,
  fn: (item: T) => Promise<R>,
): Promise<R[]> {
  const results = new Array<R>(items.length);
  let nextIdx = 0;

  async function worker(): Promise<void> {
    while (nextIdx < items.length) {
      const idx = nextIdx++;
      results[idx] = await fn(items[idx]!);
    }
  }

  const workers = Array.from({ length: Math.min(limit, items.length) }, () => worker());
  await Promise.all(workers);
  return results;
}

export async function fetchRules(ruleUrl: string, timeoutMs = 15000): Promise<RulesCache> {
  const res = await safeFetchText(ruleUrl, { timeoutMs });
  if (!res.ok) {
    throw new Error(`Failed to fetch rule config: HTTP ${res.status}`);
  }
  const { groups, rulesets } = parseAclIni(res.text);
  const ruleLists = await mapWithConcurrency(
    rulesets,
    RULESET_FETCH_CONCURRENCY,
    (entry) => fetchRuleset(entry, timeoutMs),
  );

  const now = Date.now();
  return {
    url: ruleUrl,
    groups,
    rules: ruleLists.flat(),
    updatedAt: new Date(now).toISOString(),
    expiresAt: now + RULES_CACHE_TTL_MS,
  };
}
