import type { ClashProxy } from "./proxy";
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
}

export function buildProxyGroups(
  proxies: ClashProxy[],
  groupSpecs: ProxyGroupSpec[],
): ClashProxyGroup[] {
  const proxyNames = proxies.map((p) => p.name);
  return groupSpecs.map((spec) => {
    const members = Array.from(
      new Set([...spec.refs, ...matchProxyNames(proxyNames, spec.filters)]),
    );
    const group: ClashProxyGroup = {
      name: spec.name,
      type: spec.type,
      proxies: members.length > 0 ? members : ["DIRECT"],
    };
    if (spec.url) group.url = spec.url;
    if (spec.interval) group.interval = spec.interval;
    if (spec.tolerance) group.tolerance = spec.tolerance;
    return group;
  });
}

export function buildClashYaml(
  proxies: ClashProxy[],
  groupSpecs: ProxyGroupSpec[],
  rules: string[],
): string {
  const groups = buildProxyGroups(proxies, groupSpecs);
  const lines: string[] = [
    "mixed-port: 7890",
    "allow-lan: true",
    "mode: rule",
    "log-level: info",
    "",
    "proxies:",
  ];

  for (const proxy of proxies) {
    lines.push(`  - ${JSON.stringify(proxy)}`);
  }

  lines.push("", "proxy-groups:");
  for (const group of groups) {
    lines.push(`  - ${JSON.stringify(group)}`);
  }

  lines.push("", "rules:");
  for (const rule of rules) {
    lines.push(`  - ${JSON.stringify(rule)}`);
  }

  return `${lines.join("\n")}\n`;
}
