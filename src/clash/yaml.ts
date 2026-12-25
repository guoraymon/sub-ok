import type { ClashProxy } from "./proxy";
import {
  BUILTIN_RULE_TARGETS,
  NO_RESOLVE_RULE_TYPES,
  SUPPORTED_CLASH_RULE_TYPES,
} from "./constants";
import type { ProxyGroupSpec } from "./rules";

function matchProxyNames(proxyNames: string[], filters: string[]): string[] {
  const matched: string[] = [];
  for (const pattern of filters) {
    if (pattern === ".*") {
      matched.push(...proxyNames);
      continue;
    }
    try {
      const regex = new RegExp(pattern);
      for (const name of proxyNames) {
        if (regex.test(name)) matched.push(name);
      }
    } catch {
      // skip invalid regex pattern from remote ini
    }
  }
  return matched;
}

export interface ClashProxyGroup {
  name: string;
  type: string;
  proxies: string[];
  url?: string;
  interval?: number;
  tolerance?: number;
  strategy?: string;
}

export function buildProxyGroups(
  proxies: ClashProxy[],
  groupSpecs: ProxyGroupSpec[],
): ClashProxyGroup[] {
  const proxyNames = proxies.map((p) => p.name);
  const removedGroups = new Set<string>();

  const preliminary = groupSpecs.map((spec) => {
    const matched = matchProxyNames(proxyNames, spec.filters);
    if (spec.refs.length === 0 && matched.length === 0) {
      removedGroups.add(spec.name);
    }
    return { spec, matched };
  });

  const groups: ClashProxyGroup[] = [];
  for (const { spec, matched } of preliminary) {
    if (removedGroups.has(spec.name)) continue;

    const refs = spec.refs.filter((r) => !removedGroups.has(r));
    const members = Array.from(new Set([...refs, ...matched]));
    const group: ClashProxyGroup = {
      name: spec.name,
      type: spec.type,
      proxies: members.length > 0 ? members : ["DIRECT"],
    };
    if (spec.url) group.url = spec.url;
    if (spec.interval) group.interval = spec.interval;
    if (spec.tolerance) group.tolerance = spec.tolerance;
    if (spec.strategy) group.strategy = spec.strategy;
    groups.push(group);
  }

  return groups;
}

export function buildClashYaml(
  proxies: ClashProxy[],
  groupSpecs: ProxyGroupSpec[],
  rules: string[],
): string {
  const groups = buildProxyGroups(proxies, groupSpecs);
  const validTargets = new Set([
    ...BUILTIN_RULE_TARGETS,
    ...groups.map((g) => g.name),
    ...proxies.map((p) => p.name),
  ]);

  const validRules: string[] = [];
  for (const rawRule of rules) {
    const trimmed = rawRule.trim();
    if (!trimmed || trimmed.startsWith("#")) continue;
    const parts = trimmed.split(",").map((p) => p.trim());
    const type = parts[0];
    if (!type || !SUPPORTED_CLASH_RULE_TYPES.has(type)) continue;
    if (type === "MATCH") {
      if (parts.length !== 2 || !parts[1] || !validTargets.has(parts[1])) continue;
      validRules.push(parts.join(","));
      continue;
    }
    const hasNoResolve = parts.at(-1) === "no-resolve";
    if (hasNoResolve && !NO_RESOLVE_RULE_TYPES.has(type)) continue;
    const expectedLen = hasNoResolve ? 4 : 3;
    if (parts.length !== expectedLen || !parts[1] || !parts[2]) continue;
    if (!validTargets.has(parts[2])) continue;
    validRules.push(parts.join(","));
  }

  const lines: string[] = [
    "mixed-port: 7890",
    "allow-lan: true",
    "mode: rule",
    "log-level: info",
    "",
  ];

  if (proxies.length === 0) {
    lines.push("proxies: []");
  } else {
    lines.push("proxies:");
    for (const proxy of proxies) {
      lines.push(`  - ${JSON.stringify(proxy)}`);
    }
  }

  lines.push("");
  if (groups.length === 0) {
    lines.push("proxy-groups: []");
  } else {
    lines.push("proxy-groups:");
    for (const group of groups) {
      lines.push(`  - ${JSON.stringify(group)}`);
    }
  }

  lines.push("");
  if (validRules.length === 0) {
    lines.push("rules: []");
  } else {
    lines.push("rules:");
    for (const rule of validRules) {
      lines.push(`  - ${JSON.stringify(rule)}`);
    }
  }

  return `${lines.join("\n")}\n`;
}
