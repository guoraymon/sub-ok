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

export function buildClashYaml(
  proxies: ClashProxy[],
  groupSpecs: ProxyGroupSpec[],
  rules: string[],
): string {
  const proxyNames = proxies.map((p) => p.name);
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
  for (const spec of groupSpecs) {
    const members = Array.from(
      new Set([...spec.refs, ...matchProxyNames(proxyNames, spec.filters)]),
    );
    const groupObj: Record<string, unknown> = {
      name: spec.name,
      type: spec.type,
      proxies: members.length > 0 ? members : ["DIRECT"],
    };
    if (spec.url) groupObj.url = spec.url;
    if (spec.interval) groupObj.interval = spec.interval;
    if (spec.tolerance) groupObj.tolerance = spec.tolerance;
    lines.push(`  - ${JSON.stringify(groupObj)}`);
  }

  lines.push("", "rules:");
  for (const rule of rules) {
    lines.push(`  - ${JSON.stringify(rule)}`);
  }

  return `${lines.join("\n")}\n`;
}
