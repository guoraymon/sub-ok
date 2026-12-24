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

const DEFAULT_RULES_CACHE_PATH = "./.rules-cache.json";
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

async function fetchRuleset(entry: RulesetEntry, timeoutMs: number): Promise<string[]> {
  if (entry.source.startsWith("[]")) {
    const inline = entry.source.slice(2).trim();
    if (inline === "FINAL") {
      return [`MATCH,${entry.group}`];
    }
    const rule = attachGroupToRule(inline, entry.group);
    return rule ? [rule] : [];
  }

  const url = entry.source.replace(/^clash-(classic|domain|ipcidr):/, "");
  try {
    const res = await fetch(url, { signal: AbortSignal.timeout(timeoutMs) });
    if (!res.ok) {
      console.warn(`[sub-ok] failed to fetch ruleset ${url}: HTTP ${res.status}`);
      return [];
    }
    const text = await res.text();
    const rules: string[] = [];
    for (const line of text.split(/\r?\n/)) {
      const rule = attachGroupToRule(line, entry.group);
      if (rule) rules.push(rule);
    }
    return rules;
  } catch (err) {
    console.warn(`[sub-ok] error fetching ruleset ${url}:`, err);
    return [];
  }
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

export async function loadRulesCache(path = DEFAULT_RULES_CACHE_PATH): Promise<RulesCacheStore> {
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
  path = DEFAULT_RULES_CACHE_PATH,
): Promise<void> {
  await Bun.write(path, JSON.stringify(store));
}

export async function fetchRules(ruleUrl: string, timeoutMs = 15000): Promise<RulesCache> {
  const res = await fetch(ruleUrl, { signal: AbortSignal.timeout(timeoutMs) });
  if (!res.ok) {
    throw new Error(`Failed to fetch rule config: HTTP ${res.status}`);
  }
  const iniText = await res.text();
  const { groups, rulesets } = parseAclIni(iniText);
  const ruleLists = await Promise.all(rulesets.map((entry) => fetchRuleset(entry, timeoutMs)));

  const now = Date.now();
  return {
    url: ruleUrl,
    groups,
    rules: ruleLists.flat(),
    updatedAt: new Date(now).toISOString(),
    expiresAt: now + RULES_CACHE_TTL_MS,
  };
}
